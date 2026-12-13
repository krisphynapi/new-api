package model

import (
	"fmt"
	"math/rand"
	"sort"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// ============================================================================
// 负载均衡策略 (Channel Load Balancing)
// ============================================================================
//
// 在原生 new-api 的「优先级分层 + 加权随机」基础上，引入可配置的同优先级层内
// 策略：
//
//   - weighted-random  : 原生行为，按 Weight 做加权随机（默认，向后兼容）
//   - least-connections: 选当前活跃请求数最少的渠道，并列时按权重随机
//   - random           : 同优先级层内完全随机（忽略权重）
//   - round-robin      : 轮询，按候选列表签名记忆游标
//   - smart            : 按渠道健康分（成功率/首字延迟/负载）选路，
//                        无视优先级与权重；失败自动降权冷却。
//
// 活跃计数是进程内 sync.Map[channelId -> *atomic.Int64]，请求开始 +1、
// 结束（含流式 EOF / 客户端断开 / 超时 / panic）-1。当前部署为单机，
// 进程内计数即真实并发数；多机部署需改造为 Redis INCR/DECR。
// ============================================================================

// LoadBalanceStrategy 负载均衡策略类型。
type LoadBalanceStrategy string

const (
	StrategyWeightedRandom   LoadBalanceStrategy = "weighted-random"
	StrategyLeastConnections LoadBalanceStrategy = "least-connections"
	StrategyRandom           LoadBalanceStrategy = "random"
	StrategyRoundRobin       LoadBalanceStrategy = "round-robin"
	StrategySmart            LoadBalanceStrategy = "smart"
)

// CurrentLoadBalanceStrategy 当前生效的全局负载均衡策略。
// 默认 weighted-random 保持完全向后兼容；分组级覆盖见 StrategyForGroup。
var CurrentLoadBalanceStrategy = StrategyWeightedRandom

// IsValidLoadBalanceStrategy 报告策略名是否受支持。
func IsValidLoadBalanceStrategy(s string) bool {
	switch LoadBalanceStrategy(s) {
	case StrategyWeightedRandom, StrategyLeastConnections, StrategyRandom, StrategyRoundRobin, StrategySmart:
		return true
	}
	return false
}

// SetLoadBalanceStrategy 热更新全局策略。传入未知值时回退加权随机。
func SetLoadBalanceStrategy(s string) {
	old := CurrentLoadBalanceStrategy
	switch LoadBalanceStrategy(s) {
	case StrategyWeightedRandom, StrategyLeastConnections, StrategyRandom, StrategyRoundRobin, StrategySmart:
		CurrentLoadBalanceStrategy = LoadBalanceStrategy(s)
	default:
		CurrentLoadBalanceStrategy = StrategyWeightedRandom
	}
	if old != CurrentLoadBalanceStrategy {
		common.SysLog(fmt.Sprintf("[LB] channel load balance strategy switched: %s -> %s", old, CurrentLoadBalanceStrategy))
	}
}

// StrategyForGroup 解析某分组实际生效的策略：
// 先查 loadbalance_setting.by_group 覆盖表，未配置或值非法时回退全局策略。
func StrategyForGroup(group string) LoadBalanceStrategy {
	if group != "" {
		if s, ok := operation_setting.GetLoadBalanceSetting().ByGroup[group]; ok && IsValidLoadBalanceStrategy(s) {
			return LoadBalanceStrategy(s)
		}
	}
	return CurrentLoadBalanceStrategy
}

// channelActiveCount 每个渠道当前的活跃请求计数（并发数）。
var channelActiveCount sync.Map // map[int]*atomic.Int64

// rrState 轮询策略的游标状态。
var rrState sync.Map // map[string]*rrCursor

type rrCursor struct {
	mu    sync.Mutex
	index int
}

// IncrChannelActive 增加渠道活跃计数，返回增加后的值。
func IncrChannelActive(channelID int) int64 {
	v, _ := channelActiveCount.LoadOrStore(channelID, new(atomic.Int64))
	return v.(*atomic.Int64).Add(1)
}

// DecrChannelActive 减少渠道活跃计数（不会低于 0），返回减少后的值。
func DecrChannelActive(channelID int) int64 {
	v, ok := channelActiveCount.Load(channelID)
	if !ok {
		return 0
	}
	cnt := v.(*atomic.Int64).Add(-1)
	if cnt < 0 {
		v.(*atomic.Int64).Store(0)
		return 0
	}
	return cnt
}

// GetChannelActiveCount 返回某渠道当前活跃请求数（供调试/监控）。
func GetChannelActiveCount(channelID int) int64 {
	if v, ok := channelActiveCount.Load(channelID); ok {
		return v.(*atomic.Int64).Load()
	}
	return 0
}

// GetChannelActiveSnapshot 返回所有渠道活跃计数的快照（供调试/监控）。
func GetChannelActiveSnapshot() map[int]int64 {
	m := make(map[int]int64)
	channelActiveCount.Range(func(k, v any) bool {
		m[k.(int)] = v.(*atomic.Int64).Load()
		return true
	})
	return m
}

// SelectChannelByStrategy 根据分组生效的策略从候选渠道（已限定到某个优先级层）中选一个。
// channels 与 sumWeight 由调用方（GetRandomSatisfiedChannelEx）预先计算好。
func SelectChannelByStrategy(group string, targetChannels []*Channel, sumWeight, smoothingFactor, smoothingAdjustment int) *Channel {
	if len(targetChannels) == 0 {
		return nil
	}
	if len(targetChannels) == 1 {
		return targetChannels[0]
	}

	switch StrategyForGroup(group) {
	case StrategyLeastConnections:
		return selectLeastConnections(targetChannels, sumWeight, smoothingFactor, smoothingAdjustment)
	case StrategyRandom:
		return selectRandom(targetChannels)
	case StrategyRoundRobin:
		return selectRoundRobin(targetChannels)
	case StrategySmart:
		// 智能路由在 GetRandomSatisfiedChannelEx 的 smart 分支提前返回（需跳过优先级分层），
		// 正常不会走到这里；兜底退化为加权随机。
		return selectWeightedRandom(targetChannels, sumWeight, smoothingFactor, smoothingAdjustment)
	case StrategyWeightedRandom:
		fallthrough
	default:
		return selectWeightedRandom(targetChannels, sumWeight, smoothingFactor, smoothingAdjustment)
	}
}

// selectWeightedRandom 原生加权随机算法（从 channel_cache.go 原样迁移）。
func selectWeightedRandom(targetChannels []*Channel, sumWeight, smoothingFactor, smoothingAdjustment int) *Channel {
	totalWeight := sumWeight * smoothingFactor
	if totalWeight <= 0 {
		return selectRandom(targetChannels)
	}
	randomWeight := rand.Intn(totalWeight)
	for _, channel := range targetChannels {
		randomWeight -= channel.GetWeight()*smoothingFactor + smoothingAdjustment
		if randomWeight < 0 {
			return channel
		}
	}
	return targetChannels[len(targetChannels)-1]
}

// selectLeastConnections 最少连接数：选 activeCount 最小的；并列时按权重随机 tie-break。
func selectLeastConnections(targetChannels []*Channel, sumWeight, smoothingFactor, smoothingAdjustment int) *Channel {
	minCount := int64(-1)
	for _, ch := range targetChannels {
		cnt := activeCountFor(ch.Id)
		if minCount < 0 || cnt < minCount {
			minCount = cnt
		}
	}
	var tied []*Channel
	for _, ch := range targetChannels {
		if activeCountFor(ch.Id) == minCount {
			tied = append(tied, ch)
		}
	}
	if len(tied) == 1 {
		lbLogSample(targetChannels, tied[0], minCount)
		return tied[0]
	}
	tiedSumWeight := 0
	for _, ch := range tied {
		tiedSumWeight += ch.GetWeight()
	}
	tSmoothingFactor := 1
	tSmoothingAdjustment := 0
	if tiedSumWeight == 0 {
		tiedSumWeight = len(tied) * 100
		tSmoothingAdjustment = 100
	} else if tiedSumWeight/len(tied) < 10 {
		tSmoothingFactor = 100
	}
	selected := selectWeightedRandom(tied, tiedSumWeight, tSmoothingFactor, tSmoothingAdjustment)
	lbLogSample(targetChannels, selected, minCount)
	return selected
}

// lbLogSample 每 50 次采样记录 1 次 least-conn 决策，避免日志爆炸。
var lbLogCounter atomic.Int64

func lbLogSample(allCandidates []*Channel, selected *Channel, selectedCount int64) {
	n := lbLogCounter.Add(1)
	if n%50 != 1 {
		return
	}
	summary := ""
	for _, ch := range allCandidates {
		summary += fmt.Sprintf("#%d=%d ", ch.Id, activeCountFor(ch.Id))
	}
	common.SysLog(fmt.Sprintf("[LB] least-conn pick #%d (active=%d) | candidates: %s", selected.Id, selectedCount, summary))
}

// selectRandom 纯随机（忽略权重）。
func selectRandom(targetChannels []*Channel) *Channel {
	if len(targetChannels) == 1 {
		return targetChannels[0]
	}
	return targetChannels[rand.Intn(len(targetChannels))]
}

// selectRoundRobin 轮询。游标按候选列表签名记忆。
func selectRoundRobin(targetChannels []*Channel) *Channel {
	if len(targetChannels) == 1 {
		return targetChannels[0]
	}
	key := roundRobinKeyForChannels(targetChannels)
	cur, _ := rrState.LoadOrStore(key, &rrCursor{})
	c := cur.(*rrCursor)
	c.mu.Lock()
	idx := c.index % len(targetChannels)
	c.index = (c.index + 1) % len(targetChannels)
	c.mu.Unlock()
	return targetChannels[idx]
}

// roundRobinKeyForChannels 用候选列表的 id 集合生成稳定签名作为游标 key。
func roundRobinKeyForChannels(targetChannels []*Channel) string {
	if len(targetChannels) == 0 {
		return ""
	}
	ids := make([]int, len(targetChannels))
	for i, ch := range targetChannels {
		ids[i] = ch.Id
	}
	sort.Ints(ids)
	sig := ""
	for _, id := range ids {
		sig += "-" + strconv.Itoa(id)
	}
	return sig
}

// activeCountFor 内部辅助：返回渠道活跃计数。
func activeCountFor(channelID int) int64 {
	if v, ok := channelActiveCount.Load(channelID); ok {
		return v.(*atomic.Int64).Load()
	}
	return 0
}

// ---------------------------------------------------------------------------
// 智能路由（smart 策略）
// ---------------------------------------------------------------------------

// smartChannelScore 单渠道综合得分（0~1）：
//   - health：置信健康度（样本不足向 0.5 收缩）
//   - speed ：延迟分，候选集内相对（最快渠道 = 1.0），无延迟数据给中性 0.5
//   - load  ：1/(1+k*活跃数)，实时反馈防单渠道被打爆
//   - price ：价格分，候选集内相对（最便宜渠道 = 1.0），未填成本给中性 0.5
//
// 冷却中的渠道总分乘 0.1：不排除（可能是唯一候选），但基本不会被选中。
func smartChannelScore(channel *Channel, snapshot ChannelHealthSnapshot, bestLatencyMs float64, cheapestCost float64) float64 {
	setting := operation_setting.GetLoadBalanceSetting()
	health := channelHealthConfidence(snapshot, setting.SmartMinSamples)
	latencyMs := channelEffectiveLatencyMs(snapshot, channel.ResponseTime)
	speed := 0.5
	if latencyMs > 0 && bestLatencyMs > 0 {
		speed = bestLatencyMs / latencyMs
		if speed > 1 {
			speed = 1
		}
	}
	// 价格分：成本越低越接近 1；未填成本或基准缺失时中性 0.5，
	// 显式填写 0（上游免费）是最便宜的一端，直接给满分。
	price := 0.5
	if ratio := channel.GetSetting().UpstreamCostRatio; ratio != nil {
		if *ratio <= 0 {
			price = 1
		} else if cheapestCost > 0 {
			price = cheapestCost / *ratio
			if price > 1 {
				price = 1
			}
		}
	}
	score := 0.40*health + 0.30*speed + 0.10*channelLoadFactor(GetChannelActiveCount(channel.Id)) + 0.20*price
	if snapshot.CoolingDown {
		score *= 0.1
	}
	return score
}

// selectSmart 智能路由选择：
//  1. 以探索率 ε 全量随机（冷启动采样）；
//  2. 否则按综合得分取前 TopN 组成第一梯队，在梯队内按 score² 加权随机——
//     软选择而非赢者通吃，单一渠道最多吃到梯队内的一部分流量。
func selectSmart(targetChannels []*Channel) *Channel {
	if len(targetChannels) == 1 {
		return targetChannels[0]
	}
	setting := operation_setting.GetLoadBalanceSetting()
	if setting.SmartExplorePercent > 0 && rand.Intn(100) < setting.SmartExplorePercent {
		return selectRandom(targetChannels)
	}

	now := time.Now()
	bestLatencyMs := 0.0
	cheapestCost := 0.0
	snapshots := make(map[int]ChannelHealthSnapshot, len(targetChannels))
	for _, ch := range targetChannels {
		snapshot := GetChannelHealthSnapshot(ch.Id, now)
		snapshots[ch.Id] = snapshot
		// 价格基准：候选里最低的正成本（未填成本与免费渠道不参与基准）
		if ratio := ch.GetSetting().UpstreamCostRatio; ratio != nil && *ratio > 0 {
			if cheapestCost == 0 || *ratio < cheapestCost {
				cheapestCost = *ratio
			}
		}
		// 冷却中的渠道不参与“最快”基准，避免它把其他渠道的速度分全部拉低
		if snapshot.CoolingDown {
			continue
		}
		if latencyMs := channelEffectiveLatencyMs(snapshot, ch.ResponseTime); latencyMs > 0 {
			if bestLatencyMs == 0 || latencyMs < bestLatencyMs {
				bestLatencyMs = latencyMs
			}
		}
	}

	type scoredChannel struct {
		channel *Channel
		score   float64
	}
	scored := make([]scoredChannel, 0, len(targetChannels))
	for _, ch := range targetChannels {
		scored = append(scored, scoredChannel{channel: ch, score: smartChannelScore(ch, snapshots[ch.Id], bestLatencyMs, cheapestCost)})
	}
	sort.Slice(scored, func(i, j int) bool { return scored[i].score > scored[j].score })

	topN := min(setting.SmartTopN, len(scored))
	tier := scored[:topN]
	total := 0.0
	weights := make([]float64, topN)
	for i, sc := range tier {
		weights[i] = sc.score * sc.score
		total += weights[i]
	}
	if total <= 0 {
		return selectRandom(targetChannels)
	}
	pick := rand.Float64() * total
	for i, w := range weights {
		pick -= w
		if pick <= 0 {
			return tier[i].channel
		}
	}
	return tier[topN-1].channel
}
