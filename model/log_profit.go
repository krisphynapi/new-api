package model

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

// ProfitBucket 是利润统计的原子聚合行：渠道 × 分组 × 模型。
// channel_id 取自消费日志，即重试结束后的实际落地渠道，不是首个尝试的渠道。
type ProfitBucket struct {
	ChannelId        int    `json:"channel_id"`
	Group            string `json:"group" gorm:"column:grp"`
	ModelName        string `json:"model_name"`
	Requests         int64  `json:"requests"`
	PromptTokens     int64  `json:"prompt_tokens"`
	CompletionTokens int64  `json:"completion_tokens"`
	Quota            int64  `json:"quota"`
}

// AggregateProfitBuckets 按「最终落地渠道 + 计费分组 + 模型」聚合消费日志。
// 只统计 LogTypeConsume，重试链路里被记录的是真正完成请求的那个渠道。
func AggregateProfitBuckets(startTimestamp, endTimestamp int64) ([]ProfitBucket, error) {
	buckets := make([]ProfitBucket, 0)
	query := LOG_DB.Table("logs").
		Select("channel_id, "+logGroupCol+" AS grp, model_name, COUNT(*) AS requests, COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, COALESCE(SUM(completion_tokens), 0) AS completion_tokens, COALESCE(SUM(quota), 0) AS quota").
		Where("type = ?", LogTypeConsume)
	if startTimestamp > 0 {
		query = query.Where("created_at >= ?", startTimestamp)
	}
	if endTimestamp > 0 {
		query = query.Where("created_at <= ?", endTimestamp)
	}
	err := query.
		Group("channel_id, " + logGroupCol + ", model_name").
		Scan(&buckets).Error
	if err != nil {
		return nil, err
	}
	return buckets, nil
}

// ChannelProfitMeta 渠道的展示信息与上游成本倍率。
// 成本倍率来自渠道 Setting JSON 的 upstream_cost_ratio，只参与利润核算，不改计费。
// CostConfigured 区分「显式填写 0（上游免费）」与「从未填写」：两者成本都是 0，
// 但前者能直接算利润，后者需要管理员补配置。
type ChannelProfitMeta struct {
	Id             int
	Name           string
	UpstreamCost   float64
	CostConfigured bool
}

func GetChannelProfitMeta() (map[int]ChannelProfitMeta, error) {
	type row struct {
		Id      int
		Name    string
		Setting *string
	}
	rows := make([]row, 0)
	if err := DB.Table("channels").Select("id, name, setting").Find(&rows).Error; err != nil {
		return nil, err
	}
	metas := make(map[int]ChannelProfitMeta, len(rows))
	for _, item := range rows {
		meta := ChannelProfitMeta{Id: item.Id, Name: item.Name}
		if item.Setting != nil && *item.Setting != "" {
			var settings dto.ChannelSettings
			if err := common.Unmarshal([]byte(*item.Setting), &settings); err == nil {
				if settings.UpstreamCostRatio != nil {
					meta.UpstreamCost = *settings.UpstreamCostRatio
					meta.CostConfigured = true
				}
			}
		}
		metas[item.Id] = meta
	}
	return metas, nil
}
