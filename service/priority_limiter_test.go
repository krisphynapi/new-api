package service

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
)

func setPriorityQueueOption(t *testing.T, cfg setting.PriorityQueueSetting) {
	t.Helper()
	raw, err := json.Marshal(cfg)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = map[string]string{}
	}
	common.OptionMap[setting.PriorityQueueOptionKey] = string(raw)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		delete(common.OptionMap, setting.PriorityQueueOptionKey)
		common.OptionMapRWMutex.Unlock()
	})
}

func TestPriorityLimiterDisabledIsPassThrough(t *testing.T) {
	setPriorityQueueOption(t, setting.PriorityQueueSetting{
		Enabled:            false,
		DefaultConcurrency: 1,
	})
	limiter := NewPriorityLimiter()
	ctx := context.Background()
	// 关闭时即使并发 1 也能无限获取，且不需要 release 也不会卡住。
	for i := 0; i < 5; i++ {
		release, _, err := limiter.Acquire(ctx, "default")
		if err != nil {
			t.Fatalf("acquire %d: %v", i, err)
		}
		release()
	}
}

func TestPriorityLimiterGroupConcurrency(t *testing.T) {
	setPriorityQueueOption(t, setting.PriorityQueueSetting{
		Enabled: true,
		Groups: map[string]setting.PriorityGroupRule{
			"free": {Concurrency: 2},
		},
	})
	limiter := NewPriorityLimiter()
	ctx := context.Background()

	r1, _, err := limiter.Acquire(ctx, "free")
	if err != nil {
		t.Fatalf("first acquire: %v", err)
	}
	if _, _, err := limiter.Acquire(ctx, "free"); err != nil {
		t.Fatalf("second acquire: %v", err)
	}
	// 第三个超出额度且不排队 → 立刻拒绝。
	_, _, err = limiter.Acquire(ctx, "free")
	if !errors.Is(err, ErrPriorityQueueBusy) {
		t.Fatalf("expected busy, got %v", err)
	}
	if got := limiter.Snapshot().InFlight; got != 2 {
		t.Fatalf("in flight = %d, want 2", got)
	}

	// 释放一个槽位后又能拿到。
	r1()
	release, _, err := limiter.Acquire(ctx, "free")
	if err != nil {
		t.Fatalf("acquire after release: %v", err)
	}
	release()
	if got := limiter.Snapshot().RejectedTotal; got != 1 {
		t.Fatalf("rejected = %d, want 1", got)
	}
}

func TestPriorityLimiterGlobalCapServesHighestPriorityFirst(t *testing.T) {
	setPriorityQueueOption(t, setting.PriorityQueueSetting{
		Enabled:           true,
		GlobalConcurrency: 1,
		Groups: map[string]setting.PriorityGroupRule{
			// 付费分组：额度大 + 高优先级 + 允许排队。
			"vip": {Concurrency: 10, Priority: 100, QueueTimeoutMs: 2000},
			// 免费分组：低优先级 + 允许排队。
			"free": {Concurrency: 10, Priority: 0, QueueTimeoutMs: 2000},
		},
	})
	limiter := NewPriorityLimiter()
	ctx := context.Background()

	hold, _, err := limiter.Acquire(ctx, "free")
	if err != nil {
		t.Fatalf("hold acquire: %v", err)
	}

	type result struct {
		group string
		wait  int64
	}
	results := make(chan result, 2)
	var wg sync.WaitGroup

	// 低优先级先进队列。
	wg.Add(1)
	go func() {
		defer wg.Done()
		release, wait, err := limiter.Acquire(ctx, "free")
		if err != nil {
			results <- result{group: "free-error"}
			return
		}
		defer release()
		results <- result{group: "free", wait: wait}
	}()
	time.Sleep(30 * time.Millisecond)

	// 高优先级后进队列，但应先被放行。
	wg.Add(1)
	go func() {
		defer wg.Done()
		release, wait, err := limiter.Acquire(ctx, "vip")
		if err != nil {
			results <- result{group: "vip-error"}
			return
		}
		defer release()
		results <- result{group: "vip", wait: wait}
	}()
	time.Sleep(50 * time.Millisecond)

	if got := limiter.Snapshot().Waiting; got != 2 {
		t.Fatalf("waiting = %d, want 2", got)
	}

	hold()
	first := <-results
	if first.group != "vip" {
		t.Fatalf("first granted = %s, want vip", first.group)
	}
	if first.wait <= 0 {
		t.Fatalf("vip wait = %d, want > 0", first.wait)
	}

	// 等 vip 结束后 free 才拿到。
	time.Sleep(30 * time.Millisecond)
	second := <-results
	if second.group != "free" {
		t.Fatalf("second granted = %s, want free", second.group)
	}
	wg.Wait()
}

func TestPriorityLimiterQueueTimeout(t *testing.T) {
	setPriorityQueueOption(t, setting.PriorityQueueSetting{
		Enabled: true,
		Groups: map[string]setting.PriorityGroupRule{
			"free": {Concurrency: 1, QueueTimeoutMs: 40},
		},
	})
	limiter := NewPriorityLimiter()
	ctx := context.Background()

	hold, _, err := limiter.Acquire(ctx, "free")
	if err != nil {
		t.Fatalf("hold acquire: %v", err)
	}
	defer hold()

	start := time.Now()
	_, _, err = limiter.Acquire(ctx, "free")
	elapsed := time.Since(start)
	if !errors.Is(err, ErrPriorityQueueBusy) {
		t.Fatalf("expected busy, got %v", err)
	}
	if elapsed < 30*time.Millisecond {
		t.Fatalf("returned too early: %v", elapsed)
	}
	snapshot := limiter.Snapshot()
	if snapshot.TimedOutTotal != 1 {
		t.Fatalf("timed out = %d, want 1", snapshot.TimedOutTotal)
	}
	if snapshot.Waiting != 0 {
		t.Fatalf("waiting = %d, want 0", snapshot.Waiting)
	}
}

func TestPriorityLimiterContextCancel(t *testing.T) {
	setPriorityQueueOption(t, setting.PriorityQueueSetting{
		Enabled: true,
		Groups: map[string]setting.PriorityGroupRule{
			"free": {Concurrency: 1, QueueTimeoutMs: 5000},
		},
	})
	limiter := NewPriorityLimiter()
	hold, _, err := limiter.Acquire(context.Background(), "free")
	if err != nil {
		t.Fatalf("hold acquire: %v", err)
	}
	defer hold()

	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(20 * time.Millisecond)
		cancel()
	}()
	_, _, err = limiter.Acquire(ctx, "free")
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context canceled, got %v", err)
	}
	if got := limiter.Snapshot().Waiting; got != 0 {
		t.Fatalf("waiting after cancel = %d, want 0", got)
	}
}

func TestPriorityLimiterReleaseIsIdempotent(t *testing.T) {
	setPriorityQueueOption(t, setting.PriorityQueueSetting{
		Enabled: true,
		Groups: map[string]setting.PriorityGroupRule{
			"free": {Concurrency: 1},
		},
	})
	limiter := NewPriorityLimiter()
	release, _, err := limiter.Acquire(context.Background(), "free")
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	release()
	release() // 重复释放不能把计数减成负数
	if got := limiter.Snapshot().InFlight; got != 0 {
		t.Fatalf("in flight = %d, want 0", got)
	}
}

func TestPriorityQueueSettingValidation(t *testing.T) {
	if _, err := setting.CheckPriorityQueueJSON("{"); err == nil {
		t.Fatal("expected error for invalid JSON")
	}
	normalized, err := setting.CheckPriorityQueueJSON(`{"enabled":true,"groups":{" vip ":{"concurrency":-1}}}`)
	if err == nil {
		t.Fatalf("expected negative concurrency error, got %q", normalized)
	}
	normalized, err = setting.CheckPriorityQueueJSON(`{"enabled":true,"global_concurrency":5,"groups":{" vip ":{"concurrency":3,"priority":99999}}}`)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	cfg := setting.ParsePriorityQueueSetting(normalized)
	if !cfg.Enabled || cfg.GlobalConcurrency != 5 {
		t.Fatalf("unexpected config: %+v", cfg)
	}
	rule, ok := cfg.Groups["vip"]
	if !ok {
		t.Fatalf("trimmed group missing: %+v", cfg.Groups)
	}
	if rule.Priority != 1000 {
		t.Fatalf("priority = %d, want clamped 1000", rule.Priority)
	}
}

// spec 221：优先通行证让同一分组里的付费用户插队到免费用户之前。
func TestPriorityLimiterUserPassPriorityJumpsQueue(t *testing.T) {
	setPriorityQueueOption(t, setting.PriorityQueueSetting{
		Enabled:           true,
		GlobalConcurrency: 1,
		Groups: map[string]setting.PriorityGroupRule{
			// 同一个分组，组优先级都是 0，差别只来自通行证。
			"shared": {Concurrency: 10, Priority: 0, QueueTimeoutMs: 2000},
		},
	})
	limiter := NewPriorityLimiter()
	ctx := context.Background()

	hold, _, err := limiter.Acquire(ctx, "shared")
	if err != nil {
		t.Fatalf("hold acquire: %v", err)
	}

	granted := make(chan string, 2)
	var wg sync.WaitGroup

	// 免费用户先进队列。
	wg.Add(1)
	go func() {
		defer wg.Done()
		release, _, acquireErr := limiter.AcquireWithPriority(ctx, "shared", 0)
		if acquireErr == nil {
			granted <- "free"
			release()
		}
	}()
	time.Sleep(30 * time.Millisecond)

	// 持通行证的用户后进队列，但优先级高，应先拿到槽位。
	wg.Add(1)
	go func() {
		defer wg.Done()
		release, _, acquireErr := limiter.AcquireWithPriority(ctx, "shared", 100)
		if acquireErr == nil {
			granted <- "pass"
			release()
		}
	}()
	time.Sleep(30 * time.Millisecond)

	hold()
	wg.Wait()
	close(granted)

	order := make([]string, 0, 2)
	for who := range granted {
		order = append(order, who)
	}
	if len(order) != 2 {
		t.Fatalf("expected both waiters granted, got %v", order)
	}
	if order[0] != "pass" {
		t.Fatalf("priority pass holder must be served first, got order %v", order)
	}
}

// spec 227：通行证与免费用户共用一个池子，但通行证永远排在队首、优先拿到空出的槽位。
func TestPriorityLimiterPassWinsSharedSlot(t *testing.T) {
	setPriorityQueueOption(t, setting.PriorityQueueSetting{
		Enabled:           true,
		GlobalConcurrency: 1,
		Groups: map[string]setting.PriorityGroupRule{
			"shared": {Concurrency: 1, Priority: 0, QueueTimeoutMs: 3000},
		},
	})
	limiter := NewPriorityLimiter()
	ctx := context.Background()

	hold, _, err := limiter.AcquireWithPriority(ctx, "shared", 0)
	if err != nil {
		t.Fatalf("hold acquire: %v", err)
	}

	granted := make(chan string, 2)
	var wg sync.WaitGroup

	// 免费用户先进队列。
	wg.Add(1)
	go func() {
		defer wg.Done()
		release, _, acquireErr := limiter.AcquireWithPriority(ctx, "shared", 0)
		if acquireErr == nil {
			granted <- "free"
			release()
		}
	}()
	time.Sleep(30 * time.Millisecond)

	// 通行证用户后进队列（优先级固定最高），应抢先拿到槽位。
	wg.Add(1)
	go func() {
		defer wg.Done()
		release, _, acquireErr := limiter.AcquireWithPriority(ctx, "shared", 1)
		if acquireErr == nil {
			granted <- "pass"
			release()
		}
	}()
	time.Sleep(30 * time.Millisecond)

	hold()
	wg.Wait()
	close(granted)

	order := make([]string, 0, 2)
	for who := range granted {
		order = append(order, who)
	}
	if len(order) != 2 {
		t.Fatalf("both waiters must be admitted in a shared pool, got %v", order)
	}
	if order[0] != "pass" {
		t.Fatalf("pass holder must win the shared slot first, got %v", order)
	}
}
