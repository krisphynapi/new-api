package perf_metrics_setting

import "github.com/QuantumNous/new-api/setting/config"

type PerfMetricsSetting struct {
	Enabled            bool   `json:"enabled"`
	FlushInterval      int    `json:"flush_interval"`
	BucketTime         string `json:"bucket_time"`
	RetentionDays      int    `json:"retention_days"`
	// ExcludeImageModels 模型监控等文本模型统计中排除图像类模型（如 gpt-image / agnes-image / dalle / flux / sdxl 等）。
	// 图像生成任务有自己的页面统计，不应混入文本模型的成功率/延迟/吞吐。默认开启。
	ExcludeImageModels bool `json:"exclude_image_models"`
}

var perfMetricsSetting = PerfMetricsSetting{
	Enabled:            true,
	FlushInterval:      5,
	BucketTime:         "hour",
	RetentionDays:      0,
	ExcludeImageModels: true,
}

func init() {
	config.GlobalConfig.Register("perf_metrics_setting", &perfMetricsSetting)
}

func GetSetting() PerfMetricsSetting {
	return perfMetricsSetting
}

func GetBucketSeconds() int64 {
	switch perfMetricsSetting.BucketTime {
	case "minute":
		return 60
	case "5min":
		return 300
	case "hour":
		return 3600
	default:
		return 3600
	}
}

func GetFlushIntervalMinutes() int {
	if perfMetricsSetting.FlushInterval < 1 {
		return 1
	}
	return perfMetricsSetting.FlushInterval
}
