package controller

import (
	"net/http"
	"sort"
	"strconv"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

// spec 341：利润核算。
//
//  卖价   = 该条日志实际计费分组的倍率（group ratio）
//  成本   = 该条日志最终落地渠道在渠道设置里填的上游成本倍率（upstream_cost_ratio）
//  定价   = 模型基础倍率 × tokens（不含分组倍率、不含渠道加价），即原始挂牌价
//  利润   = 定价 × (卖价 − 成本)
//
// 渠道归属取 logs.channel_id —— 重试链路里日志记录的是真正完成请求的渠道，
// 因此串行重试不会把利润记到首个被尝试的渠道上。
// 一次请求里同一渠道可能服务多个分组、多个模型，所以按渠道汇总时
// sell_ratio = 收入 / 定价、cost_ratio = 成本 / 定价，天然是加权值。

type commerceProfitRow struct {
	Key       string  `json:"key"`
	Label     string  `json:"label"`
	Requests  int64   `json:"requests"`
	Tokens    int64   `json:"tokens"`
	Base      float64 `json:"base"`
	Revenue   float64 `json:"revenue"`
	Cost      float64 `json:"cost"`
	Profit    float64 `json:"profit"`
	Margin    float64 `json:"margin"`
	SellRatio float64 `json:"sell_ratio"`
	CostRatio float64 `json:"cost_ratio"`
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

	byChannel := make(map[int]*profitAccumulator)
	byGroup := make(map[string]*profitAccumulator)
	total := &profitAccumulator{}
	missingModels := make(map[string]struct{})

	for _, bucket := range buckets {
		modelRatio, exists, _ := ratio_setting.GetModelRatio(bucket.ModelName)
		completionRatio := ratio_setting.GetCompletionRatio(bucket.ModelName)
		if !exists {
			missingModels[bucket.ModelName] = struct{}{}
		}

		// 原始挂牌价：tokens × 模型倍率，1M tokens 对应的美元金额。
		base := (float64(bucket.PromptTokens) + float64(bucket.CompletionTokens)*completionRatio) * modelRatio / 1_000_000
		if base < 0 {
			base = 0
		}

		groupRatio := ratio_setting.GetGroupRatio(bucket.Group)
		costRatio := 0.0
		if meta, ok := channelMeta[bucket.ChannelId]; ok {
			costRatio = meta.UpstreamCost
		}

		revenue := base * groupRatio
		cost := base * costRatio
		total.add(bucket.Requests, bucket.PromptTokens+bucket.CompletionTokens, base, revenue, cost)

		acc := byChannel[bucket.ChannelId]
		if acc == nil {
			acc = &profitAccumulator{}
			byChannel[bucket.ChannelId] = acc
		}
		acc.add(bucket.Requests, bucket.PromptTokens+bucket.CompletionTokens, base, revenue, cost)

		acc = byGroup[bucket.Group]
		if acc == nil {
			acc = &profitAccumulator{}
			byGroup[bucket.Group] = acc
		}
		acc.add(bucket.Requests, bucket.PromptTokens+bucket.CompletionTokens, base, revenue, cost)
	}

	channelRows := make([]commerceProfitRow, 0, len(byChannel))
	for channelId, acc := range byChannel {
		label := "#" + strconv.Itoa(channelId)
		if meta, ok := channelMeta[channelId]; ok {
			if meta.Name != "" {
				label = "#" + strconv.Itoa(channelId) + " " + meta.Name
			}
		} else {
			label = "#" + strconv.Itoa(channelId) + " (已删除)"
		}
		channelRows = append(channelRows, acc.toRow(strconv.Itoa(channelId), label))
	}
	channelRows = normalizeProfitRows(channelRows)

	groupRows := make([]commerceProfitRow, 0, len(byGroup))
	for group, acc := range byGroup {
		label := group
		if label == "" {
			label = "default"
		}
		groupRows = append(groupRows, acc.toRow(label, label))
	}
	groupRows = normalizeProfitRows(groupRows)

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
			"totals":           totals,
			"by_channel":       channelRows,
			"by_group":         groupRows,
			"pricing_missing":  missing,
		},
	})
}
