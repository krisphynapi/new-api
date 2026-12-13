package controller

import (
	"fmt"
	"net/http"
	"sort"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

// spec 341：利润核算（v2，按日志实际扣费口径）。
//
//	卖价 = 日志实际扣费额度 quota（含缓存折扣、分组倍率等一切真实计价因素）
//	挂牌价 = 卖价 ÷ 分组倍率（把分组加价剥掉，得到模型标准价）
//	成本 = 挂牌价 × 渠道上游成本倍率（channel setting 的 upstream_cost_ratio）
//	利润 = 卖价 − 成本
//
// 第一版按 tokens×模型倍率 推算挂牌价，遇到高缓存命中（实测 99% cache）会把
// 卖价高估数倍，和日志页「用量」对不上。现在全部以 logs.quota 为准。
//
// 渠道归属取 logs.channel_id —— 重试链路里日志记录的是真正完成请求的渠道。
// 同一渠道可能服务多个分组，各分组倍率不同，因此除渠道/分组两个维度外，
// 额外给出「渠道 × 分组」交叉维度，利润按真实组合分别计算。

type commerceProfitRow struct {
	Key       string  `json:"key"`
	Label     string  `json:"label"`
	ChannelId int     `json:"channel_id,omitempty"`
	Group     string  `json:"group,omitempty"`
	Requests  int64   `json:"requests"`
	Tokens    int64   `json:"tokens"`
	Base      float64 `json:"base"`
	Revenue   float64 `json:"revenue"`
	Cost      float64 `json:"cost"`
	Profit    float64 `json:"profit"`
	Margin    float64 `json:"margin"`
	SellRatio float64 `json:"sell_ratio"`
	CostRatio float64 `json:"cost_ratio"`
	// CostConfigured 为 false 表示该渠道从未填写上游成本倍率，当前成本按 0
	// 计算（收益即全部收入），需要管理员补配置。显式填写 0（上游免费）为 true。
	CostConfigured bool `json:"cost_configured"`
}

type profitAccumulator struct {
	requests int64
	tokens   int64
	base     float64
	revenue  float64
	cost     float64
}

func (acc *profitAccumulator) add(requests, tokens int64, base, revenue, cost float64) {
	acc.requests += requests
	acc.tokens += tokens
	acc.base += base
	acc.revenue += revenue
	acc.cost += cost
}

func (acc *profitAccumulator) toRow(key, label string) commerceProfitRow {
	profit := acc.revenue - acc.cost
	row := commerceProfitRow{
		Key:      key,
		Label:    label,
		Requests: acc.requests,
		Tokens:   acc.tokens,
		Base:     acc.base,
		Revenue:  acc.revenue,
		Cost:     acc.cost,
		Profit:   profit,
	}
	if acc.base > 0 {
		row.SellRatio = acc.revenue / acc.base
		row.CostRatio = acc.cost / acc.base
	}
	if acc.revenue > 0 {
		row.Margin = profit / acc.revenue
	}
	return row
}

type profitCrossBucket struct {
	channelId int
	group     string
	acc       profitAccumulator
}

func roundMoney(value float64) float64 {
	return float64(int64(value*10000+0.5)) / 10000
}

func roundRatio(value float64) float64 {
	return float64(int64(value*10000+0.5)) / 10000
}

func normalizeProfitRows(rows []commerceProfitRow) []commerceProfitRow {
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Profit == rows[j].Profit {
			return rows[i].Label < rows[j].Label
		}
		return rows[i].Profit > rows[j].Profit
	})
	for i := range rows {
		rows[i].Base = roundMoney(rows[i].Base)
		rows[i].Revenue = roundMoney(rows[i].Revenue)
		rows[i].Cost = roundMoney(rows[i].Cost)
		rows[i].Profit = roundMoney(rows[i].Profit)
		rows[i].Margin = roundRatio(rows[i].Margin)
		rows[i].SellRatio = roundRatio(rows[i].SellRatio)
		rows[i].CostRatio = roundRatio(rows[i].CostRatio)
	}
	return rows
}

func AdminGetCommerceProfit(c *gin.Context) {
	startTimestamp, _ := strconv.ParseInt(c.Query("start_timestamp"), 10, 64)
	endTimestamp, _ := strconv.ParseInt(c.Query("end_timestamp"), 10, 64)

	buckets, err := model.AggregateProfitBuckets(startTimestamp, endTimestamp)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "查询用量日志失败"})
		return
	}

	channelMeta, err := model.GetChannelProfitMeta()
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "查询渠道信息失败"})
		return
	}

	quotaPerUnit := common.QuotaPerUnit
	if quotaPerUnit <= 0 {
		quotaPerUnit = 500000
	}

	byChannel := make(map[int]*profitAccumulator)
	byGroup := make(map[string]*profitAccumulator)
	byCross := make(map[string]*profitCrossBucket)
	total := &profitAccumulator{}
	missingModels := make(map[string]struct{})

	for _, bucket := range buckets {
		if bucket.Quota <= 0 {
			continue
		}
		if _, exists, _ := ratio_setting.GetModelRatio(bucket.ModelName); !exists {
			missingModels[bucket.ModelName] = struct{}{}
		}

		groupLabel := bucket.Group
		if groupLabel == "" {
			groupLabel = "default"
		}

		// 卖价 = 日志实际扣费；挂牌价 = 卖价 ÷ 分组倍率。
		revenue := float64(bucket.Quota) / quotaPerUnit
		groupRatio := ratio_setting.GetGroupRatio(bucket.Group)
		if groupRatio <= 0 {
			groupRatio = 1
		}
		base := revenue / groupRatio

		// 未填写成本倍率的渠道没有真实成本可比，按 0 计；显式 0（上游免费）
		// 同样是 0，但它是已配置状态，两者在成本上相同、在「要不要去配置」上不同。
		costRatio := 0.0
		if meta, ok := channelMeta[bucket.ChannelId]; ok && meta.CostConfigured {
			costRatio = meta.UpstreamCost
		}
		cost := base * costRatio

		requests := bucket.Requests
		tokens := bucket.PromptTokens + bucket.CompletionTokens

		total.add(requests, tokens, base, revenue, cost)

		acc := byChannel[bucket.ChannelId]
		if acc == nil {
			acc = &profitAccumulator{}
			byChannel[bucket.ChannelId] = acc
		}
		acc.add(requests, tokens, base, revenue, cost)

		acc = byGroup[groupLabel]
		if acc == nil {
			acc = &profitAccumulator{}
			byGroup[groupLabel] = acc
		}
		acc.add(requests, tokens, base, revenue, cost)

		crossKey := fmt.Sprintf("%d|%s", bucket.ChannelId, groupLabel)
		entry := byCross[crossKey]
		if entry == nil {
			entry = &profitCrossBucket{channelId: bucket.ChannelId, group: groupLabel}
			byCross[crossKey] = entry
		}
		entry.acc.add(requests, tokens, base, revenue, cost)
	}

	channelLabel := func(channelId int) string {
		label := "#" + strconv.Itoa(channelId)
		if meta, ok := channelMeta[channelId]; ok {
			if meta.Name != "" {
				label = "#" + strconv.Itoa(channelId) + " " + meta.Name
			}
		} else {
			label = "#" + strconv.Itoa(channelId) + " (已删除)"
		}
		return label
	}

	channelRows := make([]commerceProfitRow, 0, len(byChannel))
	unconfiguredRows := make([]commerceProfitRow, 0)
	unconfiguredAcc := &profitAccumulator{}
	for channelId, acc := range byChannel {
		row := acc.toRow(strconv.Itoa(channelId), channelLabel(channelId))
		row.ChannelId = channelId
		meta, ok := channelMeta[channelId]
		row.CostConfigured = ok && meta.CostConfigured
		channelRows = append(channelRows, row)
		if !row.CostConfigured {
			unconfiguredRows = append(unconfiguredRows, row)
			unconfiguredAcc.add(acc.requests, acc.tokens, acc.base, acc.revenue, acc.cost)
		}
	}
	channelRows = normalizeProfitRows(channelRows)
	unconfiguredRows = normalizeProfitRows(unconfiguredRows)
	unconfiguredTotals := unconfiguredAcc.toRow("unconfigured", "")
	unconfiguredTotals.Base = roundMoney(unconfiguredTotals.Base)
	unconfiguredTotals.Revenue = roundMoney(unconfiguredTotals.Revenue)
	unconfiguredTotals.Cost = roundMoney(unconfiguredTotals.Cost)
	unconfiguredTotals.Profit = roundMoney(unconfiguredTotals.Profit)
	unconfiguredTotals.Margin = roundRatio(unconfiguredTotals.Margin)
	unconfiguredTotals.SellRatio = roundRatio(unconfiguredTotals.SellRatio)
	unconfiguredTotals.CostRatio = roundRatio(unconfiguredTotals.CostRatio)

	groupRows := make([]commerceProfitRow, 0, len(byGroup))
	for group, acc := range byGroup {
		row := acc.toRow(group, group)
		row.Group = group
		groupRows = append(groupRows, row)
	}
	groupRows = normalizeProfitRows(groupRows)

	crossRows := make([]commerceProfitRow, 0, len(byCross))
	for key, entry := range byCross {
		row := entry.acc.toRow(key, channelLabel(entry.channelId)+" · "+entry.group)
		row.ChannelId = entry.channelId
		row.Group = entry.group
		crossRows = append(crossRows, row)
	}
	crossRows = normalizeProfitRows(crossRows)

	missing := make([]string, 0, len(missingModels))
	for name := range missingModels {
		missing = append(missing, name)
	}
	sort.Strings(missing)

	totals := total.toRow("total", "total")
	totals.Base = roundMoney(totals.Base)
	totals.Revenue = roundMoney(totals.Revenue)
	totals.Cost = roundMoney(totals.Cost)
	totals.Profit = roundMoney(totals.Profit)
	totals.Margin = roundRatio(totals.Margin)
	totals.SellRatio = roundRatio(totals.SellRatio)
	totals.CostRatio = roundRatio(totals.CostRatio)

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"start":            startTimestamp,
			"end":              endTimestamp,
			"quota_per_unit":   quotaPerUnit,
			"totals":           totals,
			"by_channel":       channelRows,
			"by_group":         groupRows,
			"by_channel_group": crossRows,
			"pricing_missing":  missing,
			"unconfigured": gin.H{
				"totals":     unconfiguredTotals,
				"by_channel": unconfiguredRows,
			},
		},
	})
}
