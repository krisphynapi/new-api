package perfmetrics

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestQueryRecentSummaryUsesLatestSamplesPerGroup(t *testing.T) {
	resetRecentSamplesForTest()
	t.Cleanup(resetRecentSamplesForTest)

	base := time.Unix(1_700_000_000, 0).Unix()
	// 分组 a 有 5 条，查询最近 3 条时只应统计最后 3 条（m1 成功、m2 失败、m1 成功）。
	appendRecentSampleMemory("a", recentSample{Model: "m1", Success: false, LatencyMs: 900, Ts: base + 1})
	appendRecentSampleMemory("a", recentSample{Model: "m1", Success: false, LatencyMs: 800, Ts: base + 2})
	appendRecentSampleMemory("a", recentSample{Model: "m1", Success: true, LatencyMs: 100, HasTtft: true, TtftMs: 20, OutputTokens: 100, GenerationMs: 1000, Ts: base + 3})
	appendRecentSampleMemory("a", recentSample{Model: "m2", Success: false, LatencyMs: 500, Ts: base + 4})
	appendRecentSampleMemory("a", recentSample{Model: "m1", Success: true, LatencyMs: 300, HasTtft: true, TtftMs: 40, OutputTokens: 200, GenerationMs: 1000, Ts: base + 5})
	// 分组 b 只有 2 条，不受分组 a 的截断影响。
	appendRecentSampleMemory("b", recentSample{Model: "m3", Success: true, LatencyMs: 200, Ts: base + 1})
	appendRecentSampleMemory("b", recentSample{Model: "m3", Success: true, LatencyMs: 200, Ts: base + 2})

	result, err := QueryRecentSummary(3, 2, []string{"a", "b"})
	require.NoError(t, err)
	assert.Equal(t, 3, result.SampleLimit)
	assert.Equal(t, 2, result.ProbeCount)
	require.Len(t, result.Groups, 2)
	require.NotNil(t, result.Summary)

	groupA := result.Groups[0]
	assert.Equal(t, "a", groupA.Group)
	assert.Equal(t, int64(3), groupA.RequestCount)
	assert.Equal(t, 66.67, groupA.SuccessRate)
	assert.Equal(t, int64(300), groupA.AvgLatencyMs) // (100+500+300)/3
	assert.Equal(t, int64(30), groupA.AvgTtftMs)     // (20+40)/2
	assert.Equal(t, 150.0, groupA.AvgTps)            // 300 tokens / 2s
	assert.Equal(t, 2, groupA.ModelCount)
	// 3 条样本切成 2 根探针：[成功] + [失败, 成功] = 100%, 50%。
	assert.Equal(t, []SuccessRatePoint{
		{Ts: base + 3, SuccessRate: 100, RequestCount: 1, SuccessCount: 1, AvgLatencyMs: 100},
		{Ts: base + 5, SuccessRate: 50, RequestCount: 2, SuccessCount: 1, AvgLatencyMs: 400},
	}, groupA.Spark)

	groupB := result.Groups[1]
	assert.Equal(t, "b", groupB.Group)
	assert.Equal(t, int64(2), groupB.RequestCount)
	assert.Equal(t, 100.0, groupB.SuccessRate)
	// 2 条样本只够 2 根真实探针，不再补造点。
	assert.Equal(t, []SuccessRatePoint{
		{Ts: base + 1, SuccessRate: 100, RequestCount: 1, SuccessCount: 1, AvgLatencyMs: 200},
		{Ts: base + 2, SuccessRate: 100, RequestCount: 1, SuccessCount: 1, AvgLatencyMs: 200},
	}, groupB.Spark)

	// 全局汇总是两个分组所有已取样本的合计：4 成功 / 5，平均延迟 260ms。
	assert.Equal(t, 80.0, result.Summary.SuccessRate)
	assert.Equal(t, int64(260), result.Summary.AvgLatencyMs)
}

func TestQueryRecentSummaryRejectsNoSamplesGracefully(t *testing.T) {
	resetRecentSamplesForTest()
	t.Cleanup(resetRecentSamplesForTest)

	result, err := QueryRecentSummary(120, 120, []string{"missing"})
	require.NoError(t, err)
	assert.Nil(t, result.Summary)
	assert.Empty(t, result.Groups)
	assert.Empty(t, result.Models)
	assert.Len(t, result.Groups, 0)
}

func TestRecordAppendsRecentMemorySample(t *testing.T) {
	resetRecentSamplesForTest()
	hotBuckets.Clear()
	t.Cleanup(func() {
		resetRecentSamplesForTest()
		hotBuckets.Clear()
	})

	Record(Sample{Model: "sample-model", Group: "recent-test", LatencyMs: 123, Success: true})
	result, err := QueryRecentSummary(10, 10, []string{"recent-test"})
	require.NoError(t, err)
	require.Len(t, result.Groups, 1)
	assert.Equal(t, int64(1), result.Groups[0].RequestCount)
	assert.Equal(t, 100.0, result.Groups[0].SuccessRate)
	assert.Equal(t, int64(123), result.Groups[0].AvgLatencyMs)
}

func TestQueryRecentSummaryClampsLimits(t *testing.T) {
	resetRecentSamplesForTest()
	t.Cleanup(resetRecentSamplesForTest)

	result, err := QueryRecentSummary(999_999, 999_999, []string{"empty"})
	require.NoError(t, err)
	assert.Equal(t, maxRecentSamples, result.SampleLimit)
	assert.Equal(t, maxSampleProbe, result.ProbeCount)
	assert.Equal(t, 2400, maxSampleProbe)
}

func TestQueryRecentUpdatesReturnsSamplesAfterCursor(t *testing.T) {
	resetRecentSamplesForTest()
	t.Cleanup(resetRecentSamplesForTest)

	base := time.Unix(1_700_000_000, 0).Unix()
	appendRecentSampleMemory("a", recentSample{ID: 10, Model: "m1", Success: true, LatencyMs: 100, Ts: base + 1})
	appendRecentSampleMemory("a", recentSample{ID: 20, Model: "m1", Success: false, LatencyMs: 300, Ts: base + 2})
	appendRecentSampleMemory("b", recentSample{ID: 15, Model: "m2", Success: true, LatencyMs: 200, Ts: base + 3})

	summary, err := QueryRecentSummary(10, 10, []string{"a", "b"})
	require.NoError(t, err)
	assert.Equal(t, int64(20), summary.RecentCursor)
	// 每根探针都带样本 ID，供前端增量去重与排序。
	require.Len(t, summary.Groups, 2)
	assert.Equal(t, int64(10), summary.Groups[0].Spark[0].ID)
	assert.Equal(t, int64(20), summary.Groups[0].Spark[1].ID)

	// since <= 0 只返回当前游标作为基线，不倾倒历史样本。
	baseline, err := QueryRecentUpdates(0, 10, []string{"a", "b"})
	require.NoError(t, err)
	assert.Equal(t, int64(20), baseline.Cursor)
	assert.Empty(t, baseline.Groups)

	appendRecentSampleMemory("a", recentSample{ID: 30, Model: "m1", Success: true, LatencyMs: 50, Ts: base + 4})
	appendRecentSampleMemory("b", recentSample{ID: 35, Model: "m2", Success: false, LatencyMs: 500, Ts: base + 5})

	updates, err := QueryRecentUpdates(20, 10, []string{"a", "b"})
	require.NoError(t, err)
	assert.Equal(t, int64(35), updates.Cursor)
	require.Len(t, updates.Groups["a"], 1)
	assert.Equal(t, int64(30), updates.Groups["a"][0].ID)
	assert.Equal(t, 100.0, updates.Groups["a"][0].SuccessRate)
	assert.Equal(t, int64(1), updates.Groups["a"][0].RequestCount)
	require.Len(t, updates.Groups["b"], 1)
	assert.Equal(t, int64(35), updates.Groups["b"][0].ID)
	assert.Equal(t, 0.0, updates.Groups["b"][0].SuccessRate)

	// 没有新样本时返回空集合且游标不倒退。
	empty, err := QueryRecentUpdates(35, 10, []string{"a", "b"})
	require.NoError(t, err)
	assert.Equal(t, int64(35), empty.Cursor)
	assert.Empty(t, empty.Groups)
}
