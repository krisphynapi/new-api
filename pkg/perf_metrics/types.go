package perfmetrics

import "sync/atomic"

type Store interface {
	Record(sample Sample)
	Query(params QueryParams) (QueryResult, error)
}

type Sample struct {
	Model        string
	Group        string
	LatencyMs    int64
	TtftMs       int64
	HasTtft      bool
	Success      bool
	OutputTokens int64
	GenerationMs int64
}

type QueryParams struct {
	Model string
	Group string
	Hours int
	// AllowedGroups restricts both the per-group results and the model summary;
	// nil allows every group.
	AllowedGroups []string
}

// Summary is the request-weighted aggregate over every bucket in the window.
type Summary struct {
	AvgLatencyMs int64   `json:"avg_latency_ms"`
	SuccessRate  float64 `json:"success_rate"`
	AvgTps       float64 `json:"avg_tps"`
}

type BucketPoint struct {
	Ts           int64   `json:"ts"`
	AvgTtftMs    int64   `json:"avg_ttft_ms"`
	AvgLatencyMs int64   `json:"avg_latency_ms"`
	SuccessRate  float64 `json:"success_rate"`
	AvgTps       float64 `json:"avg_tps"`
}

type GroupResult struct {
	Group        string        `json:"group"`
	AvgTtftMs    int64         `json:"avg_ttft_ms"`
	AvgLatencyMs int64         `json:"avg_latency_ms"`
	SuccessRate  float64       `json:"success_rate"`
	AvgTps       float64       `json:"avg_tps"`
	Series       []BucketPoint `json:"series"`
}

type QueryResult struct {
	ModelName    string        `json:"model_name"`
	SeriesSchema string        `json:"series_schema"`
	Summary      *Summary      `json:"summary"`
	Series       []BucketPoint `json:"series"`
	WindowStart  int64         `json:"window_start"`
	WindowEnd    int64         `json:"window_end"`
	Groups       []GroupResult `json:"groups"`
}

type SuccessRatePoint struct {
	Ts          int64   `json:"ts"`
	SuccessRate float64 `json:"success_rate"`
	// ID 是最近样本的唯一递增标识（仅最近 N 条模式），用于前端增量合并时去重。
	ID int64 `json:"id,omitempty"`
	// Recent sample probes (最近 N 条) carry per-probe detail so the UI can
	// show the underlying request count, successes and latency on click.
	// Hourly series leave these zero.
	RequestCount int64 `json:"request_count,omitempty"`
	SuccessCount int64 `json:"success_count,omitempty"`
	AvgLatencyMs int64 `json:"avg_latency_ms,omitempty"`
}

type ModelSummary struct {
	ModelName string `json:"model_name"`
	// Groups 该模型在统计窗口内真实产生过请求的分组（spec 178）。
	// 模型监控按分组渲染时用它保证「分组下有哪些模型」与实际调用一致。
	Groups []string `json:"groups,omitempty"`
	// Type 模型类型：chat / image / audio（用于模型监控按类型区分）。
	Type                string             `json:"type,omitempty"`
	AvgTtftMs           int64              `json:"avg_ttft_ms,omitempty"`
	AvgLatencyMs        int64              `json:"avg_latency_ms"`
	SuccessRate         float64            `json:"success_rate"`
	AvgTps              float64            `json:"avg_tps"`
	RecentSuccessSeries []SuccessRatePoint `json:"recent_success_series,omitempty"`
	RequestCount        int64              `json:"request_count"`
	// NoTraffic marks a model that has no requests in the window but is still
	// served by an enabled channel, so the monitor can list it with unknown
	// status instead of hiding it.
	NoTraffic bool `json:"no_traffic,omitempty"`
}

// GroupModelSummary 是 (分组, 模型) 维度的窗口内切片。
// 分组卡片必须用它渲染：模型级合计混着别的分组的流量，直接复用会把
// 「管房」这种只跑了 9 次的分组显示成 1.2 万次（spec 181）。
type GroupModelSummary struct {
	ModelName           string             `json:"model_name"`
	RequestCount        int64              `json:"request_count"`
	SuccessRate         float64            `json:"success_rate"`
	AvgLatencyMs        int64              `json:"avg_latency_ms"`
	AvgTtftMs           int64              `json:"avg_ttft_ms"`
	AvgTps              float64            `json:"avg_tps"`
	RecentSuccessSeries []SuccessRatePoint `json:"recent_success_series,omitempty"`
}

// SummaryGroup 是分组口径的聚合结果：请求量、成功率、延迟、吞吐都只统计
// 该分组内真实发生的调用，spark 也是分组自己的小时级成功率时序。
type SummaryGroup struct {
	Group        string              `json:"group"`
	ModelCount   int                 `json:"model_count"`
	RequestCount int64               `json:"request_count"`
	SuccessRate  float64             `json:"success_rate"`
	AvgLatencyMs int64               `json:"avg_latency_ms"`
	AvgTtftMs    int64               `json:"avg_ttft_ms"`
	AvgTps       float64             `json:"avg_tps"`
	Spark        []SuccessRatePoint  `json:"spark,omitempty"`
	Models       []GroupModelSummary `json:"models"`
}

type SummaryAllResult struct {
	Summary     *Summary `json:"summary"`
	WindowStart int64    `json:"window_start"`
	WindowEnd   int64    `json:"window_end"`
	// SampleLimit / ProbeCount 仅在按「最近 N 条请求」统计时下发。
	SampleLimit int `json:"sample_limit,omitempty"`
	ProbeCount  int `json:"probe_count,omitempty"`
	// RecentCursor 是本次已加载样本中的最大样本 ID，供前端接续增量轮询。
	RecentCursor int64          `json:"recent_cursor,omitempty"`
	Models       []ModelSummary `json:"models"`
	// Groups 分组口径汇总（spec 181）。模型监控的分组卡片与组内模型卡片
	// 必须以它为唯一数据源，模型级 Models 只用于模型明细/排行榜。
	Groups []SummaryGroup `json:"groups,omitempty"`
	// RecentSuccessSeries contains up to 24 nonempty hours from the last 7 days,
	// including requested models with no traffic in the summary window.
	RecentSuccessSeries map[string][]SuccessRatePoint `json:"recent_success_series,omitempty"`
}

type bucketKey struct {
	model    string
	group    string
	bucketTs int64
}

type counters struct {
	requestCount   int64
	successCount   int64
	totalLatencyMs int64
	ttftSumMs      int64
	ttftCount      int64
	outputTokens   int64
	generationMs   int64
}

type atomicBucket struct {
	requestCount   atomic.Int64
	successCount   atomic.Int64
	totalLatencyMs atomic.Int64
	ttftSumMs      atomic.Int64
	ttftCount      atomic.Int64
	outputTokens   atomic.Int64
	generationMs   atomic.Int64
}

func (b *atomicBucket) add(sample Sample) {
	b.requestCount.Add(1)
	if sample.Success {
		b.successCount.Add(1)
	}
	if sample.LatencyMs > 0 {
		b.totalLatencyMs.Add(sample.LatencyMs)
	}
	if sample.HasTtft && sample.TtftMs >= 0 {
		b.ttftSumMs.Add(sample.TtftMs)
		b.ttftCount.Add(1)
	}
	if sample.OutputTokens > 0 && sample.GenerationMs > 0 {
		b.outputTokens.Add(sample.OutputTokens)
		b.generationMs.Add(sample.GenerationMs)
	}
}

func (b *atomicBucket) snapshot() counters {
	return counters{
		requestCount:   b.requestCount.Load(),
		successCount:   b.successCount.Load(),
		totalLatencyMs: b.totalLatencyMs.Load(),
		ttftSumMs:      b.ttftSumMs.Load(),
		ttftCount:      b.ttftCount.Load(),
		outputTokens:   b.outputTokens.Load(),
		generationMs:   b.generationMs.Load(),
	}
}

func (b *atomicBucket) drain() counters {
	return counters{
		requestCount:   b.requestCount.Swap(0),
		successCount:   b.successCount.Swap(0),
		totalLatencyMs: b.totalLatencyMs.Swap(0),
		ttftSumMs:      b.ttftSumMs.Swap(0),
		ttftCount:      b.ttftCount.Swap(0),
		outputTokens:   b.outputTokens.Swap(0),
		generationMs:   b.generationMs.Swap(0),
	}
}

func (b *atomicBucket) addCounters(c counters) {
	if c.requestCount != 0 {
		b.requestCount.Add(c.requestCount)
	}
	if c.successCount != 0 {
		b.successCount.Add(c.successCount)
	}
	if c.totalLatencyMs != 0 {
		b.totalLatencyMs.Add(c.totalLatencyMs)
	}
	if c.ttftSumMs != 0 {
		b.ttftSumMs.Add(c.ttftSumMs)
	}
	if c.ttftCount != 0 {
		b.ttftCount.Add(c.ttftCount)
	}
	if c.outputTokens != 0 {
		b.outputTokens.Add(c.outputTokens)
	}
	if c.generationMs != 0 {
		b.generationMs.Add(c.generationMs)
	}
}
