package perfmetrics

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// DefaultRecentSampleProbe 返回默认的最近样本/探针条数。
func DefaultRecentSampleProbe() int { return defaultSampleProbe }

const (
	// maxRecentSamples 是每个分组最多保留的逐请求样本数。
	// 前端档位 = 基础探针根数 × 1 / 3 / 10；基础根数上限 240，对应最大 2400。
	maxRecentSamples     = 3000
	defaultSampleProbe   = 120
	maxSampleProbe       = 2400
	recentSampleRedisTTL = 7 * 24 * time.Hour
)

// recentSample 是存入最近样本环的逐请求快照。字段名压缩以控制 Redis 内存。
type recentSample struct {
	ID           int64  `json:"i,omitempty"`
	Model        string `json:"m"`
	Success      bool   `json:"s"`
	LatencyMs    int64  `json:"l,omitempty"`
	TtftMs       int64  `json:"t,omitempty"`
	HasTtft      bool   `json:"h,omitempty"`
	OutputTokens int64  `json:"o,omitempty"`
	GenerationMs int64  `json:"g,omitempty"`
	Ts           int64  `json:"ts"`
}

type recentMemoryStore struct {
	mu     sync.Mutex
	groups map[string][]recentSample
}

var recentMemory = recentMemoryStore{groups: map[string][]recentSample{}}

var recentSampleID atomic.Int64

// nextRecentID 生成进程内严格递增、且以纳秒时间为基准的样本 ID；
// 重启后仍大于旧 ID，便于前端用游标做增量拉取。
func nextRecentID() int64 {
	for {
		now := time.Now().UnixNano()
		prev := recentSampleID.Load()
		if now <= prev {
			now = prev + 1
		}
		if recentSampleID.CompareAndSwap(prev, now) {
			return now
		}
	}
}

func makeRecentSample(sample Sample, ts int64) recentSample {
	return recentSample{
		ID:           nextRecentID(),
		Model:        sample.Model,
		Success:      sample.Success,
		LatencyMs:    sample.LatencyMs,
		TtftMs:       sample.TtftMs,
		HasTtft:      sample.HasTtft,
		OutputTokens: sample.OutputTokens,
		GenerationMs: sample.GenerationMs,
		Ts:           ts,
	}
}

// appendRecentSampleMemory 是 Redis 不可用时的降级存储；Redis 可用时也会保留一份，
// 避免单进程刚写完 Redis、读端偶发读空。
func appendRecentSampleMemory(group string, sample recentSample) {
	if group == "" {
		return
	}
	recentMemory.mu.Lock()
	defer recentMemory.mu.Unlock()
	samples := append(recentMemory.groups[group], sample)
	if len(samples) > maxRecentSamples {
		samples = append([]recentSample(nil), samples[len(samples)-maxRecentSamples:]...)
	}
	recentMemory.groups[group] = samples
}

func recentMemorySnapshot(groups []string, limit int) map[string][]recentSample {
	recentMemory.mu.Lock()
	defer recentMemory.mu.Unlock()

	out := make(map[string][]recentSample)
	collect := func(group string, samples []recentSample) {
		if len(samples) == 0 || limit <= 0 {
			return
		}
		if len(samples) > limit {
			samples = samples[len(samples)-limit:]
		}
		out[group] = append([]recentSample(nil), samples...)
	}
	if groups == nil {
		for group, samples := range recentMemory.groups {
			collect(group, samples)
		}
		return out
	}
	for _, group := range groups {
		collect(group, recentMemory.groups[group])
	}
	return out
}

func recentRedisKey(group string) string {
	return fmt.Sprintf("perf:recent:%s", group)
}

func decodeRecentSamples(raw []string, limit int) []recentSample {
	if len(raw) == 0 {
		return nil
	}
	// LPUSH 后列表是「最新在前」，统计和探针都需要从旧到新。
	start := 0
	if len(raw) > limit {
		start = len(raw) - limit
	}
	samples := make([]recentSample, 0, len(raw)-start)
	for i := len(raw) - 1; i >= start; i-- {
		var sample recentSample
		if err := json.Unmarshal([]byte(raw[i]), &sample); err != nil {
			continue
		}
		if sample.Model == "" {
			continue
		}
		samples = append(samples, sample)
	}
	return samples
}

func loadRecentSamples(groups []string, limit int) map[string][]recentSample {
	if limit <= 0 {
		return map[string][]recentSample{}
	}

	targetGroups := groups
	if targetGroups == nil {
		recentMemory.mu.Lock()
		targetGroups = make([]string, 0, len(recentMemory.groups))
		for group := range recentMemory.groups {
			targetGroups = append(targetGroups, group)
		}
		recentMemory.mu.Unlock()
		sort.Strings(targetGroups)
	}

	out := make(map[string][]recentSample, len(targetGroups))
	if common.RedisEnabled && common.RDB != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		for _, group := range targetGroups {
			if group == "" {
				continue
			}
			raw, err := common.RDB.LRange(ctx, recentRedisKey(group), 0, int64(limit-1)).Result()
			if err != nil || len(raw) == 0 {
				continue
			}
			samples := decodeRecentSamples(raw, limit)
			if len(samples) > 0 {
				out[group] = samples
			}
		}
	}

	// Redis 关闭、报错或该分组列表为空时用本进程内存兜底。
	memory := recentMemorySnapshot(targetGroups, limit)
	for group, samples := range memory {
		if _, ok := out[group]; !ok {
			out[group] = samples
		}
	}
	return out
}

func sampleCounters(sample recentSample) counters {
	value := counters{requestCount: 1}
	if sample.Success {
		value.successCount = 1
	}
	if sample.LatencyMs > 0 {
		value.totalLatencyMs = sample.LatencyMs
	}
	if sample.HasTtft && sample.TtftMs >= 0 {
		value.ttftSumMs = sample.TtftMs
		value.ttftCount = 1
	}
	if sample.OutputTokens > 0 && sample.GenerationMs > 0 {
		value.outputTokens = sample.OutputTokens
		value.generationMs = sample.GenerationMs
	}
	return value
}

func summarizeCounters(total counters) (sr float64, avgLatency int64, avgTtft int64, tps float64) {
	if total.requestCount <= 0 {
		return 0, 0, 0, 0
	}
	sr = math.Round(successRate(total)*100) / 100
	avgLatency = avg(total.totalLatencyMs, total.requestCount)
	avgTtft = avg(total.ttftSumMs, total.ttftCount)
	tps = math.Round(avgTps(total)*100) / 100
	return sr, avgLatency, avgTtft, tps
}

// sampleProbeSeries 把最近 N 条请求切成最多 probeCount 根探针：
//   - 样本数 <= 探针数：一根柱子对应一条请求（不足的柱子由前端画灰）；
//   - 样本数 > 探针数：按时间顺序均分成 probeCount 段，每根柱子代表一段的成功率。
func sampleProbeSeries(samples []recentSample, probeCount int) []SuccessRatePoint {
	n := len(samples)
	if n == 0 || probeCount <= 0 {
		return nil
	}
	if n <= probeCount {
		points := make([]SuccessRatePoint, 0, n)
		for _, sample := range samples {
			rate, successes := 0.0, int64(0)
			if sample.Success {
				rate, successes = 100, 1
			}
			points = append(points, SuccessRatePoint{
				Ts:           sample.Ts,
				ID:           sample.ID,
				SuccessRate:  rate,
				RequestCount: 1,
				SuccessCount: successes,
				AvgLatencyMs: sample.LatencyMs,
			})
		}
		return points
	}

	base := n / probeCount
	rem := n % probeCount
	points := make([]SuccessRatePoint, 0, probeCount)
	index := 0
	for i := 0; i < probeCount; i++ {
		size := base
		if i >= probeCount-rem {
			size++
		}
		if index+size > n {
			size = n - index
		}
		successes := 0
		latencySum := int64(0)
		for _, sample := range samples[index : index+size] {
			if sample.Success {
				successes++
			}
			latencySum += sample.LatencyMs
		}
		last := samples[index+size-1]
		lastTs := last.Ts
		rate := math.Round(float64(successes)/float64(size)*10000) / 100
		points = append(points, SuccessRatePoint{
			Ts:           lastTs,
			ID:           last.ID,
			SuccessRate:  rate,
			RequestCount: int64(size),
			SuccessCount: int64(successes),
			AvgLatencyMs: latencySum / int64(size),
		})
		index += size
	}
	return points
}

// QueryRecentSummary 按「每个分组最近 samples 条请求」生成模型状态页数据。
// 与基于时间桶的 QuerySummaryAll 完全独立：不按小时窗口截断，也不读取历史桶。
func QueryRecentSummary(samples int, probeCount int, groups []string) (SummaryAllResult, error) {
	if samples <= 0 {
		samples = defaultSampleProbe
	}
	if samples > maxRecentSamples {
		samples = maxRecentSamples
	}
	if probeCount <= 0 {
		probeCount = defaultSampleProbe
	}
	if probeCount > maxSampleProbe {
		probeCount = maxSampleProbe
	}
	if probeCount < 2 {
		probeCount = 2
	}

	perGroup := loadRecentSamples(groups, samples)
	groupNames := make([]string, 0, len(perGroup))
	var recentCursor int64
	for group, groupSamples := range perGroup {
		groupNames = append(groupNames, group)
		for _, sample := range groupSamples {
			if sample.ID > recentCursor {
				recentCursor = sample.ID
			}
		}
	}
	sort.Strings(groupNames)

	result := SummaryAllResult{
		SampleLimit:  samples,
		ProbeCount:   probeCount,
		RecentCursor: recentCursor,
		Models:       make([]ModelSummary, 0),
		Groups:       make([]SummaryGroup, 0, len(perGroup)),
	}

	all := counters{}
	modelTotals := map[string]counters{}

	for _, group := range groupNames {
		groupSamples := perGroup[group]
		if len(groupSamples) == 0 {
			continue
		}
		var total counters
		modelValues := map[string]counters{}
		for _, sample := range groupSamples {
			value := sampleCounters(sample)
			addCounters(&total, value)
			addCountersInto(modelValues, sample.Model, value)
			addCountersInto(modelTotals, sample.Model, value)
		}
		if total.requestCount == 0 {
			continue
		}
		addCounters(&all, total)

		members := make([]GroupModelSummary, 0, len(modelValues))
		for modelName, value := range modelValues {
			sr, latency, ttft, tps := summarizeCounters(value)
			members = append(members, GroupModelSummary{
				ModelName:    modelName,
				RequestCount: value.requestCount,
				SuccessRate:  sr,
				AvgLatencyMs: latency,
				AvgTtftMs:    ttft,
				AvgTps:       tps,
			})
		}
		sort.Slice(members, func(i, j int) bool {
			if members[i].RequestCount == members[j].RequestCount {
				return members[i].ModelName < members[j].ModelName
			}
			return members[i].RequestCount > members[j].RequestCount
		})

		sr, latency, ttft, tps := summarizeCounters(total)
		result.Groups = append(result.Groups, SummaryGroup{
			Group:        group,
			ModelCount:   len(members),
			RequestCount: total.requestCount,
			SuccessRate:  sr,
			AvgLatencyMs: latency,
			AvgTtftMs:    ttft,
			AvgTps:       tps,
			Spark:        sampleProbeSeries(groupSamples, probeCount),
			Models:       members,
		})
	}

	models := make([]ModelSummary, 0, len(modelTotals))
	for modelName, total := range modelTotals {
		if total.requestCount == 0 {
			continue
		}
		sr, latency, ttft, tps := summarizeCounters(total)
		models = append(models, ModelSummary{
			ModelName:    modelName,
			Type:         classifyModelType(modelName),
			AvgTtftMs:    ttft,
			AvgLatencyMs: latency,
			SuccessRate:  sr,
			AvgTps:       tps,
			RequestCount: total.requestCount,
		})
	}
	sort.Slice(models, func(i, j int) bool {
		if models[i].RequestCount == models[j].RequestCount {
			return models[i].ModelName < models[j].ModelName
		}
		return models[i].RequestCount > models[j].RequestCount
	})
	result.Models = models
	result.Summary = summarize(all)
	return result, nil
}

// RecentUpdatesResult 是模型状态页增量轮询的返回体：只包含指定游标之后的新样本。
type RecentUpdatesResult struct {
	// Cursor 是所有已加载样本中的最大 ID，下一次请求原样带回。
	Cursor int64 `json:"cursor"`
	// Groups 分组名 → 新样本（按时间从旧到新，一条请求一个点）。
	Groups map[string][]SuccessRatePoint `json:"groups,omitempty"`
}

// QueryRecentUpdates 返回游标之后新写入的最近样本，供页面让探针实时左移。
// since <= 0 时只返回当前最新游标作为基线，不返回历史点（初始全量由 summary 拉取）。
func QueryRecentUpdates(since int64, samples int, groups []string) (RecentUpdatesResult, error) {
	if samples <= 0 {
		samples = defaultSampleProbe
	}
	if samples > maxRecentSamples {
		samples = maxRecentSamples
	}
	perGroup := loadRecentSamples(groups, samples)
	cursor := since
	groupNames := make([]string, 0, len(perGroup))
	for group, groupSamples := range perGroup {
		groupNames = append(groupNames, group)
		for _, sample := range groupSamples {
			if sample.ID > cursor {
				cursor = sample.ID
			}
		}
	}
	sort.Strings(groupNames)

	result := RecentUpdatesResult{
		Cursor: cursor,
		Groups: make(map[string][]SuccessRatePoint),
	}
	if since <= 0 {
		return result, nil
	}
	for _, group := range groupNames {
		groupSamples := perGroup[group]
		updates := make([]SuccessRatePoint, 0, len(groupSamples))
		for _, sample := range groupSamples {
			if sample.ID <= since {
				continue
			}
			rate, successes := 0.0, int64(0)
			if sample.Success {
				rate, successes = 100, 1
			}
			updates = append(updates, SuccessRatePoint{
				Ts:           sample.Ts,
				ID:           sample.ID,
				SuccessRate:  rate,
				RequestCount: 1,
				SuccessCount: successes,
				AvgLatencyMs: sample.LatencyMs,
			})
		}
		if len(updates) > samples {
			updates = updates[len(updates)-samples:]
		}
		if len(updates) > 0 {
			result.Groups[group] = updates
		}
	}
	return result, nil
}

func addCountersInto(totals map[string]counters, modelName string, value counters) {
	if value.requestCount == 0 {
		return
	}
	current := totals[modelName]
	addCounters(&current, value)
	totals[modelName] = current
}

// resetRecentSamplesForTest 仅供单测清理内存环。
func resetRecentSamplesForTest() {
	recentMemory.mu.Lock()
	defer recentMemory.mu.Unlock()
	recentMemory.groups = map[string][]recentSample{}
}
