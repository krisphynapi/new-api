package service

import (
	"context"
	"errors"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/setting"
)

// ErrPriorityQueueBusy 额度已满且不排队 / 排队超时。
var ErrPriorityQueueBusy = errors.New("priority queue: concurrency limit reached")

// priorityPassFixed 通行证用户的固定最高优先级（spec 227）。
// 通行证不按「数值」区分高低，只要有效就永远排在最前，任何情况都优先。
const priorityPassFixed = 1 << 20

// PriorityWaiter 排队中的请求。
type PriorityWaiter struct {
	group    string
	priority int
	isPass   bool
	seq      uint64
	granted  bool
	ch       chan struct{}
}

// PriorityStats 运行状态快照（供管理页展示）。
type PriorityStats struct {
	InFlight       int            `json:"in_flight"`
	InFlightPass   int            `json:"in_flight_pass"`
	Waiting        int            `json:"waiting"`
	GlobalCap      int            `json:"global_cap"`
	GrantedTotal   int64          `json:"granted_total"`
	RejectedTotal  int64          `json:"rejected_total"`
	TimedOutTotal  int64          `json:"timed_out_total"`
	MaxWaitMs      int64          `json:"max_wait_ms"`
	PerGroup       map[string]int `json:"per_group"`
	PerGroupPass   map[string]int `json:"per_group_pass"`
	WaitingByGroup map[string]int `json:"waiting_by_group"`
}

// PriorityLimiter 并发闸 + 优先级等待队列（spec 191）。
//
// 规则：
//   - 全局在途上限 GlobalConcurrency（>0 生效）；
//   - 分组在途上限 rule.Concurrency（>0 生效）；
//   - 额度满时按 priority 从高到低、同级先来先服务地发放空出的槽位；
//   - 排队超过 rule.QueueTimeoutMs（或请求 context 取消）则返回 ErrPriorityQueueBusy。
//
// 说明：这里只做「在途并发」控制，不做限速（限速由 ModelRequestRateLimit 负责），
// 也不做渠道级隔离（选路由分组/渠道优先级负责）。
type PriorityLimiter struct {
	mu             sync.Mutex
	inFlightTotal  int
	inFlightPass   int
	inFlightGroup  map[string]int
	inFlightPassBy map[string]int
	waitingGroup   map[string]int
	waiters        []*PriorityWaiter
	seq            uint64

	grantedTotal  atomic.Int64
	rejectedTotal atomic.Int64
	timedOutTotal atomic.Int64
	maxWaitMs     atomic.Int64
}

// NewPriorityLimiter 创建限流器。
func NewPriorityLimiter() *PriorityLimiter {
	return &PriorityLimiter{
		inFlightGroup:  make(map[string]int),
		inFlightPassBy: make(map[string]int),
		waitingGroup:   make(map[string]int),
	}
}

// PriorityLimiterInstance 全局实例（中间件与管理接口共用）。
var PriorityLimiterInstance = NewPriorityLimiter()

// Acquire 申请一个在途槽位。返回 release 与排队耗时（毫秒）。
func (l *PriorityLimiter) Acquire(ctx context.Context, group string) (func(), int64, error) {
	return l.AcquireWithPriority(ctx, group, 0)
}

// AcquireWithPriority 在分组规则之上叠加用户维度的优先级（优先通行证，spec 221/224）。
//
// 通行证用户（userPriority>0）走**预留容量**：只受 rule.PassConcurrency 约束，
// 不受分组并发与全站并发限制。这样免费流量把额度占满时，通行证用户依然能进，
// 真正做到「任何情况下优先」。
func (l *PriorityLimiter) AcquireWithPriority(ctx context.Context, group string, userPriority int) (func(), int64, error) {
	cfg := setting.GetPriorityQueueSetting()
	if !cfg.LimitsEnabled() {
		return func() {}, 0, nil
	}
	rule := cfg.ResolvePriorityRule(group)
	globalCap := cfg.GlobalConcurrency
	isPass := userPriority > 0

	start := time.Now()
	l.mu.Lock()
	if l.canTakeLocked(group, rule, globalCap, isPass) {
		l.takeLocked(group, isPass)
		l.mu.Unlock()
		l.grantedTotal.Add(1)
		return l.releaseFuncWithPass(group, isPass), 0, nil
	}

	// 不排队：直接拒绝，让客户端立刻感知拥塞（429 + Retry-After）。
	if rule.QueueTimeoutMs <= 0 {
		l.mu.Unlock()
		l.rejectedTotal.Add(1)
		return nil, 0, ErrPriorityQueueBusy
	}

	effectivePriority := rule.Priority
	if userPriority > 0 {
		// 通行证用户固定最高优先级，不受配置数值影响（spec 227）。
		effectivePriority = priorityPassFixed
	}
	l.seq++
	waiter := &PriorityWaiter{
		group:    group,
		priority: effectivePriority,
		isPass:   isPass,
		seq:      l.seq,
		ch:       make(chan struct{}),
	}
	l.insertWaiterLocked(waiter)
	l.waitingGroup[group]++
	l.mu.Unlock()

	timer := time.NewTimer(time.Duration(rule.QueueTimeoutMs) * time.Millisecond)
	defer timer.Stop()

	select {
	case <-waiter.ch:
		waited := time.Since(start).Milliseconds()
		l.recordWait(waited)
		return l.releaseFuncWithPass(group, isPass), waited, nil
	case <-timer.C:
		if l.cancelWaiter(waiter) {
			l.timedOutTotal.Add(1)
			return nil, 0, ErrPriorityQueueBusy
		}
		// 竞态：槽位刚好在超时的同一刻发放，仍按成功处理。
		waitMs := time.Since(start).Milliseconds()
		l.recordWait(waitMs)
		return l.releaseFuncWithPass(group, isPass), waitMs, nil
	case <-ctx.Done():
		if l.cancelWaiter(waiter) {
			l.rejectedTotal.Add(1)
			return nil, 0, ctx.Err()
		}
		waitMs := time.Since(start).Milliseconds()
		l.recordWait(waitMs)
		return l.releaseFuncWithPass(group, isPass), waitMs, nil
	}
}

func (l *PriorityLimiter) recordWait(ms int64) {
	for {
		cur := l.maxWaitMs.Load()
		if ms <= cur || l.maxWaitMs.CompareAndSwap(cur, ms) {
			return
		}
	}
}

func (l *PriorityLimiter) releaseFunc(group string) func() {
	return l.releaseFuncWithPass(group, false)
}

func (l *PriorityLimiter) releaseFuncWithPass(group string, isPass bool) func() {
	var once sync.Once
	return func() {
		once.Do(func() { l.releaseWithPass(group, isPass) })
	}
}

// Release 归还在途槽位，并把空出的槽位交给排队中最该拿到的请求。
func (l *PriorityLimiter) Release(group string) {
	l.releaseWithPass(group, false)
}

func (l *PriorityLimiter) releaseWithPass(group string, isPass bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.inFlightTotal > 0 {
		l.inFlightTotal--
	}
	if l.inFlightGroup[group] > 0 {
		l.inFlightGroup[group]--
		if l.inFlightGroup[group] == 0 {
			delete(l.inFlightGroup, group)
		}
	}
	if isPass {
		if l.inFlightPass > 0 {
			l.inFlightPass--
		}
		if l.inFlightPassBy[group] > 0 {
			l.inFlightPassBy[group]--
			if l.inFlightPassBy[group] == 0 {
				delete(l.inFlightPassBy, group)
			}
		}
	}
	l.grantWaitersLocked()
}

// canTakeLocked 判断能否直接拿到槽位（spec 227）。
//
// 通行证与免费用户共用同一个并发池（分组并发 + 全站并发），
// 差别只在于：池子满时通行证用户排在队首、且空出的槽位优先给他。
// 因此不会出现「免费用户被预留额度饿死」的情况。
func (l *PriorityLimiter) canTakeLocked(group string, rule setting.PriorityGroupRule, globalCap int, _ bool) bool {
	if globalCap > 0 && l.inFlightTotal >= globalCap {
		return false
	}
	if rule.Concurrency > 0 && l.inFlightGroup[group] >= rule.Concurrency {
		return false
	}
	return true
}

func (l *PriorityLimiter) takeLocked(group string, isPass bool) {
	l.inFlightTotal++
	l.inFlightGroup[group]++
	if isPass {
		l.inFlightPass++
		l.inFlightPassBy[group]++
	}
}

func (l *PriorityLimiter) insertWaiterLocked(waiter *PriorityWaiter) {
	l.waiters = append(l.waiters, waiter)
	// 优先级高的排前面，同级按到达顺序（seq）先来先服务。
	sort.SliceStable(l.waiters, func(i, j int) bool {
		if l.waiters[i].priority != l.waiters[j].priority {
			return l.waiters[i].priority > l.waiters[j].priority
		}
		return l.waiters[i].seq < l.waiters[j].seq
	})
}

// grantWaitersLocked 在还有额度时按优先级发放槽位。
func (l *PriorityLimiter) grantWaitersLocked() {
	if len(l.waiters) == 0 {
		return
	}
	cfg := setting.GetPriorityQueueSetting()
	globalCap := cfg.GlobalConcurrency
	for len(l.waiters) > 0 {
		granted := false
		for i, waiter := range l.waiters {
			rule := cfg.ResolvePriorityRule(waiter.group)
			// 队列按优先级排序，通行证用户排在最前；他们的准入只看预留容量。
			if !l.canTakeLocked(waiter.group, rule, globalCap, waiter.isPass) {
				continue
			}
			// 发放：占用槽位并唤醒等待者。
			l.waiters = append(l.waiters[:i], l.waiters[i+1:]...)
			l.takeLocked(waiter.group, waiter.isPass)
			waiter.granted = true
			if l.waitingGroup[waiter.group] > 0 {
				l.waitingGroup[waiter.group]--
				if l.waitingGroup[waiter.group] == 0 {
					delete(l.waitingGroup, waiter.group)
				}
			}
			l.grantedTotal.Add(1)
			close(waiter.ch)
			granted = true
			break
		}
		if !granted {
			return
		}
	}
}

// cancelWaiter 从队列中移除等待者；已被发放则返回 false。
func (l *PriorityLimiter) cancelWaiter(waiter *PriorityWaiter) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if waiter.granted {
		return false
	}
	for i, w := range l.waiters {
		if w == waiter {
			l.waiters = append(l.waiters[:i], l.waiters[i+1:]...)
			if l.waitingGroup[waiter.group] > 0 {
				l.waitingGroup[waiter.group]--
				if l.waitingGroup[waiter.group] == 0 {
					delete(l.waitingGroup, waiter.group)
				}
			}
			return true
		}
	}
	return false
}

// Snapshot 返回运行状态。
func (l *PriorityLimiter) Snapshot() PriorityStats {
	cfg := setting.GetPriorityQueueSetting()
	l.mu.Lock()
	perGroup := make(map[string]int, len(l.inFlightGroup))
	for group, count := range l.inFlightGroup {
		perGroup[group] = count
	}
	waitingByGroup := make(map[string]int, len(l.waitingGroup))
	for group, count := range l.waitingGroup {
		waitingByGroup[group] = count
	}
	perGroupPass := make(map[string]int, len(l.inFlightPassBy))
	for group, count := range l.inFlightPassBy {
		perGroupPass[group] = count
	}
	stats := PriorityStats{
		InFlight:       l.inFlightTotal,
		InFlightPass:   l.inFlightPass,
		Waiting:        len(l.waiters),
		GlobalCap:      cfg.GlobalConcurrency,
		PerGroup:       perGroup,
		PerGroupPass:   perGroupPass,
		WaitingByGroup: waitingByGroup,
	}
	l.mu.Unlock()
	stats.GrantedTotal = l.grantedTotal.Load()
	stats.RejectedTotal = l.rejectedTotal.Load()
	stats.TimedOutTotal = l.timedOutTotal.Load()
	stats.MaxWaitMs = l.maxWaitMs.Load()
	return stats
}
