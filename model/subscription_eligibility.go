package model

import (
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// 订阅套餐的购买资格门槛（spec 313，Krisphyn 扩展 spec 331）。
//
// 管理员在套餐里可选地配置若干规则；用户下单前逐一校验，全部满足才允许购买。
// 规则存在订阅套餐的 purchase_eligibility 列里（JSON 文本，空 = 不限制）。
//
// 规则按「指标 × 范围 × 时间窗口」组合，三类正交：
//   - 指标 metric：quota（金额）/ token（token 数）/ requests（请求数）
//   - 范围 scope ：group（指定分组）/ model（指定模型）/ total（全站，默认）
//   - 窗口 window_hours：>0 只统计最近 N 小时；0 表示不限时间（累计）
//
// 每条规则支持 min（下限）、可选 max（上限，构成区间）、可选 not（取反）。
// 顶层 match 支持 all（默认，全部满足）/ any（满足任意一条）。
// 旧配置 {"rules":[{"type":"group_quota",...}]} 完全兼容，语义不变。

const (
	// 旧规则类型（保留，兼容历史套餐配置）
	PurchaseEligibilityGroupQuota    = "group_quota"
	PurchaseEligibilityRegisteredDay = "registered_days"
	PurchaseEligibilityPaidOrders    = "paid_orders"

	// 新规则类型（指标 × 范围 × 窗口）
	PurchaseEligibilityGroupTokens = "group_tokens"
	PurchaseEligibilityGroupReqs   = "group_requests"
	PurchaseEligibilityTotalQuota  = "total_quota"
	PurchaseEligibilityTotalTokens = "total_tokens"
	PurchaseEligibilityTotalReqs   = "total_requests"
	PurchaseEligibilityModelTokens = "model_tokens"
	PurchaseEligibilityModelQuota  = "model_quota"
	PurchaseEligibilityModelReqs   = "model_requests"

	// 账号属性类（不依赖用量）
	PurchaseEligibilityQuotaBalance = "quota_balance"
	PurchaseEligibilityActiveDays   = "active_days"
	PurchaseEligibilityTokenCount   = "token_count"

	// 充值金额（时间内成功充值 + 订阅付费金额之和；支持 window_hours）
	PurchaseEligibilityTopupAmount = "topup_amount"
	// 邀请人数（时间内邀请注册的用户数；支持 window_hours）
	PurchaseEligibilityInvitedUsers = "invited_users"

	// 顶层匹配方式
	PurchaseEligibilityMatchAll = "all"
	PurchaseEligibilityMatchAny = "any"

	// 时间范围类型（取代单一 window_hours，更直观）
	// all        = 累计（不限时间）
	// recent     = 最近 N（配合 window_hours：N 小时；若 window_unit=day 则 N 天）
	// month      = 当前自然月（本月 1 日 00:00 起）
	// week       = 最近 7 天（自然日对齐）
	// custom     = 自定义区间 [range_start, range_end]（unix 秒，含边界）
	ElRangeAll    = "all"
	ElRangeRecent = "recent"
	ElRangeMonth  = "month"
	ElRangeWeek   = "week"
	ElRangeCustom = "custom"

	// 比较运算符
	ElOpGte = "gte" // ≥（默认）
	ElOpGt  = "gt"  // >
	ElOpEq  = "eq"  // =
	ElOpLte = "lte" // ≤
	ElOpLt  = "lt"  // <
)

// PurchaseEligibilityRule 是一条购买资格规则。
//
// Type 取值：
//   - 旧：group_quota / registered_days / paid_orders
//   - 新用量：group_tokens / group_requests / total_quota / total_tokens /
//     total_requests / model_tokens / model_quota / model_requests
//   - 账号：quota_balance / active_days / token_count
//
// Group 仅 group_* 使用；Model 仅 model_* 使用；WindowHours 仅用量类使用。
type PurchaseEligibilityRule struct {
	Type string `json:"type"`

	// Group 指定分组（group_quota / group_tokens / group_requests 必填）
	Group string `json:"group,omitempty"`
	// Model 指定模型（model_* 必填，支持精确名）
	Model string `json:"model,omitempty"`

	// Range 时间范围类型：all / recent / month / week / custom。
	// 留空时按旧逻辑：WindowHours>0 视为 recent 小时，否则视为 all。
	Range string `json:"range,omitempty"`
	// WindowUnit 配合 recent：hour（默认）/ day。
	WindowUnit string `json:"window_unit,omitempty"`

	// WindowHours 时间窗口（小时）。0 = 不限时间（累计）；>0 只统计最近 N 小时。
	// 保留用于兼容旧配置；新的 Range/WindowUnit 更灵活。
	WindowHours int `json:"window_hours,omitempty"`

	// RangeStart / RangeEnd：Range=custom 时的自定义区间（unix 秒，含边界）。
	RangeStart int64 `json:"range_start,omitempty"`
	RangeEnd   int64 `json:"range_end,omitempty"`

	// Op 比较运算符：gte(≥,默认) / gt(>) / eq(=) / lte(≤) / lt(<)。
	Op string `json:"op,omitempty"`

	// Min 阈值下限。含义：quota 类为金额（美元），token 类为 token 数，
	// requests 类为请求数，registered_days 为天数，paid_orders 为次数，
	// quota_balance 为剩余额度（美元），active_days 为天数，token_count 为 key 个数。
	Min float64 `json:"min"`

	// Max 可选上限，与 Min 构成闭区间 [Min, Max]。0 表示不设上限。
	Max float64 `json:"max,omitempty"`

	// Not 取反：命中区间反而判为不合格（用于「排除刷量号」等场景）。
	Not bool `json:"not,omitempty"`
}

// PurchaseEligibilityConfig 是套餐资格列的 JSON 结构。
type PurchaseEligibilityConfig struct {
	// Match 规则间关系：all（默认）/ any。留空按 all，兼容旧数据。
	Match string                    `json:"match,omitempty"`
	Rules []PurchaseEligibilityRule `json:"rules"`
}

type PurchaseEligibilityFailure struct {
	Type    string  `json:"type"`
	Group   string  `json:"group,omitempty"`
	Model   string  `json:"model,omitempty"`
	Min     float64 `json:"min"`
	Max     float64 `json:"max,omitempty"`
	Current float64 `json:"current"`
	Message string  `json:"message"`
}

const maxWindowHours = 24 * 365 // 一年，防止误填超大窗口拖慢查询

// usageMetric 描述一条用量类规则要统计的字段与范围。
type usageMetric struct {
	// column: quota_data 的聚合列
	column string
	// group/model 过滤值（空 = 不过滤）
	group string
	model string
	// divisor: 把原始值换算成用户可读单位的除数
	divisor float64
	// unit: 失败提示里的单位
	unit string
}

// describeRule 把规则翻译成查询/显示所需的元信息。
// 返回 ok=false 表示这不是用量类规则（由调用方单独处理）。
func describeRule(rule PurchaseEligibilityRule) (usageMetric, bool) {
	q := float64(common.QuotaPerUnit)
	switch rule.Type {
	case PurchaseEligibilityGroupQuota:
		return usageMetric{column: "quota", group: rule.Group, divisor: q, unit: "$"}, true
	case PurchaseEligibilityGroupTokens:
		return usageMetric{column: "token_used", group: rule.Group, divisor: 1, unit: " tokens"}, true
	case PurchaseEligibilityGroupReqs:
		return usageMetric{column: "count", group: rule.Group, divisor: 1, unit: " 次请求"}, true
	case PurchaseEligibilityTotalQuota:
		return usageMetric{column: "quota", divisor: q, unit: "$"}, true
	case PurchaseEligibilityTotalTokens:
		return usageMetric{column: "token_used", divisor: 1, unit: " tokens"}, true
	case PurchaseEligibilityTotalReqs:
		return usageMetric{column: "count", divisor: 1, unit: " 次请求"}, true
	case PurchaseEligibilityModelQuota:
		return usageMetric{column: "quota", model: rule.Model, divisor: q, unit: "$"}, true
	case PurchaseEligibilityModelTokens:
		return usageMetric{column: "token_used", model: rule.Model, divisor: 1, unit: " tokens"}, true
	case PurchaseEligibilityModelReqs:
		return usageMetric{column: "count", model: rule.Model, divisor: 1, unit: " 次请求"}, true
	}
	return usageMetric{}, false
}

func isAccountRule(t string) bool {
	switch t {
	case PurchaseEligibilityRegisteredDay, PurchaseEligibilityPaidOrders,
		PurchaseEligibilityQuotaBalance, PurchaseEligibilityActiveDays,
		PurchaseEligibilityTokenCount:
		return true
	}
	return false
}

func isUsageRule(t string) bool {
	_, ok := describeRule(PurchaseEligibilityRule{Type: t})
	return ok
}

// ParsePurchaseEligibility 解析并规范化套餐的资格规则；空配置返回 nil 规则。
func ParsePurchaseEligibility(raw string) ([]PurchaseEligibilityRule, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	var config PurchaseEligibilityConfig
	if err := common.Unmarshal([]byte(raw), &config); err != nil {
		return nil, fmt.Errorf("购买资格规则格式错误: %w", err)
	}
	rules := make([]PurchaseEligibilityRule, 0, len(config.Rules))
	for _, rule := range config.Rules {
		normalized, err := normalizeEligibilityRule(rule)
		if err != nil {
			return nil, err
		}
		rules = append(rules, normalized)
	}
	return rules, nil
}

// ParsePurchaseEligibilityMatch 读取顶层匹配方式，非法值按 all 处理。
func ParsePurchaseEligibilityMatch(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return PurchaseEligibilityMatchAll
	}
	var config PurchaseEligibilityConfig
	if err := common.Unmarshal([]byte(raw), &config); err != nil {
		return PurchaseEligibilityMatchAll
	}
	if strings.ToLower(strings.TrimSpace(config.Match)) == PurchaseEligibilityMatchAny {
		return PurchaseEligibilityMatchAny
	}
	return PurchaseEligibilityMatchAll
}

func normalizeEligibilityRule(rule PurchaseEligibilityRule) (PurchaseEligibilityRule, error) {
	rule.Type = strings.ToLower(strings.TrimSpace(rule.Type))
	rule.Group = strings.TrimSpace(rule.Group)
	rule.Model = strings.TrimSpace(rule.Model)
	if rule.Min < 0 {
		return rule, fmt.Errorf("购买资格规则的阈值不能为负数")
	}
	if rule.Max < 0 {
		return rule, fmt.Errorf("购买资格规则的上限不能为负数")
	}
	if rule.Max > 0 && rule.Max < rule.Min {
		return rule, fmt.Errorf("购买资格规则的上限不能小于下限")
	}
	if math.IsNaN(rule.Min) || math.IsInf(rule.Min, 0) || math.IsNaN(rule.Max) || math.IsInf(rule.Max, 0) {
		return rule, fmt.Errorf("购买资格规则的阈值必须是有限数字")
	}
	if rule.WindowHours < 0 || rule.WindowHours > maxWindowHours {
		return rule, fmt.Errorf("购买资格规则的时间窗口必须在 0 ~ %d 小时之间", maxWindowHours)
	}
	// 规范化并校验时间范围类型
	rule.Range = strings.ToLower(strings.TrimSpace(rule.Range))
	switch rule.Range {
	case "", ElRangeAll, ElRangeRecent, ElRangeMonth, ElRangeWeek:
	case ElRangeCustom:
		if rule.RangeStart <= 0 || rule.RangeEnd <= 0 || rule.RangeEnd < rule.RangeStart {
			return rule, fmt.Errorf("自定义时间范围需要有效的开始和结束时间")
		}
	default:
		return rule, fmt.Errorf("未知的时间范围类型: %s", rule.Range)
	}
	// 规范化并校验比较运算符
	rule.Op = strings.ToLower(strings.TrimSpace(rule.Op))
	switch rule.Op {
	case "", ElOpGte, ElOpGt, ElOpEq, ElOpLte, ElOpLt:
	default:
		return rule, fmt.Errorf("未知的比较运算符: %s", rule.Op)
	}

	switch {
	case rule.Type == PurchaseEligibilityGroupQuota:
		if rule.Group == "" {
			return rule, fmt.Errorf("分组用量规则必须指定分组")
		}
		if rule.Min <= 0 && rule.Max <= 0 && !rule.Not {
			return rule, fmt.Errorf("分组用量规则的阈值必须大于 0")
		}
	case rule.Type == PurchaseEligibilityRegisteredDay:
		// 0 天是合法值（不限制）
	case rule.Type == PurchaseEligibilityPaidOrders:
		// 0 次是合法值（不限制）
	case isUsageRule(rule.Type):
		// 按类型前缀判断必填范围（describeRule 里的 group/model 就是 rule 的值，
		// 不能拿它反推「是否填了」，否则空值会被放过）。
		if strings.HasPrefix(rule.Type, "group_") && rule.Group == "" {
			return rule, fmt.Errorf("分组用量规则必须指定分组")
		}
		if strings.HasPrefix(rule.Type, "model_") && rule.Model == "" {
			return rule, fmt.Errorf("模型用量规则必须指定模型")
		}
		if rule.Min <= 0 && rule.Max <= 0 && !rule.Not {
			return rule, fmt.Errorf("用量规则的阈值必须大于 0")
		}
	case rule.Type == PurchaseEligibilityTopupAmount:
		if rule.Min <= 0 && rule.Max <= 0 && !rule.Not {
			return rule, fmt.Errorf("充值金额规则的阈值必须大于 0")
		}
	case rule.Type == PurchaseEligibilityInvitedUsers:
		if rule.Min <= 0 && rule.Max <= 0 && !rule.Not {
			return rule, fmt.Errorf("邀请人数规则的阈值必须大于 0")
		}
	case isAccountRule(rule.Type):
		// 账号属性类：Min 可为 0（不限制）
	default:
		return rule, fmt.Errorf("未知的购买资格规则类型: %s", rule.Type)
	}
	return rule, nil
}

// NormalizePurchaseEligibility validates a raw config and returns the canonical
// JSON string for storage (empty input stays empty).
func NormalizePurchaseEligibility(raw string) (string, error) {
	if strings.TrimSpace(raw) == "" {
		return "", nil
	}
	var config PurchaseEligibilityConfig
	if err := common.Unmarshal([]byte(raw), &config); err != nil {
		return "", fmt.Errorf("购买资格规则格式错误: %w", err)
	}
	rules := make([]PurchaseEligibilityRule, 0, len(config.Rules))
	for _, rule := range config.Rules {
		normalized, err := normalizeEligibilityRule(rule)
		if err != nil {
			return "", err
		}
		rules = append(rules, normalized)
	}
	match := strings.ToLower(strings.TrimSpace(config.Match))
	if match != PurchaseEligibilityMatchAny {
		match = ""
	}
	if len(rules) == 0 && match == "" {
		return "", nil
	}
	config.Match = match
	config.Rules = rules
	encoded, err := common.Marshal(config)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// SumUserGroupQuota returns the user's cumulative consumed quota (in quota
// units) for one group.
func SumUserGroupQuota(userId int, group string) (int64, error) {
	var total int64
	err := DB.Table("quota_data").
		Where("user_id = ? AND use_group = ?", userId, group).
		Select("COALESCE(SUM(quota), 0)").
		Scan(&total).Error
	return total, err
}

// CountUserPaidOrders returns how many paid orders (top-ups + subscriptions) the
// user has completed.
func CountUserPaidOrders(userId int) (int64, error) {
	var topUps int64
	if err := DB.Model(&TopUp{}).
		Where("user_id = ? AND status = ?", userId, common.TopUpStatusSuccess).
		Count(&topUps).Error; err != nil {
		return 0, err
	}
	var orders int64
	if err := DB.Model(&SubscriptionOrder{}).
		Where("user_id = ? AND status = ?", userId, common.TopUpStatusSuccess).
		Count(&orders).Error; err != nil {
		return 0, err
	}
	return topUps + orders, nil
}

// timeWindow 根据规则的 Range/WindowUnit/WindowHours/RangeStart/RangeEnd 计算统计区间。
// 返回 (since, until)：since=0 表示不限起点（累计），until=0 表示截至现在。
// 时区统一按 UTC+8（Asia/Shanghai）对齐自然月/自然日，与站点运营口径一致。
func timeWindow(rule PurchaseEligibilityRule) (since int64, until int64) {
	const tzOffset int64 = 8 * 3600 // Asia/Shanghai
	now := common.GetTimestamp()
	r := strings.ToLower(strings.TrimSpace(rule.Range))
	// 兼容旧配置：Range 为空时按 window_hours 处理
	if r == "" {
		if rule.WindowHours > 0 {
			since = now - int64(rule.WindowHours)*3600
		}
		return since, 0
	}
	switch r {
	case ElRangeAll:
		return 0, 0
	case ElRangeRecent:
		n := rule.WindowHours
		if n <= 0 {
			return 0, 0
		}
		if strings.ToLower(rule.WindowUnit) == "day" {
			since = now - int64(n)*86400
		} else {
			since = now - int64(n)*3600
		}
		return since, 0
	case ElRangeWeek:
		// 最近 7 天（自然日对齐到本地 0 点）
		local := now + tzOffset
		dayStart := (local / 86400) * 86400
		since = dayStart - 6*86400 - tzOffset
		return since, 0
	case ElRangeMonth:
		// 当前自然月：本地当月 1 日 00:00:00
		local := now + tzOffset
		dayStart := (local / 86400) * 86400
		daysSinceEpoch := local / 86400
		// 求当月 1 日：用 time 包按本地时区算
		loc := time.FixedZone("CST", int(tzOffset))
		t := time.Unix(now, 0).In(loc)
		firstDay := time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, loc)
		since = firstDay.Unix()
		_ = dayStart
		_ = daysSinceEpoch
		return since, 0
	case ElRangeCustom:
		return rule.RangeStart, rule.RangeEnd
	}
	return 0, 0
}

// SumUserPaidAmount 统计用户在 [since, until] 内成功充值 + 订阅付费的金额之和（单位：元）。
// since<=0 表示累计（不限起点）；until<=0 表示截至现在。金额取 top_ups / subscription_orders
// 的 money 字段，完成时间优先用 complete_time，为 0 时回退 create_time。
func SumUserPaidAmount(userId int, since int64, until int64) (float64, error) {
	// 完成时间表达式：优先 complete_time，为 0 回退 create_time
	const timeExpr = "(CASE WHEN complete_time > 0 THEN complete_time ELSE create_time END)"

	var topup float64
	tq := DB.Model(&TopUp{}).
		Where("user_id = ? AND status = ?", userId, common.TopUpStatusSuccess).
		Select("COALESCE(SUM(money), 0)")
	if since > 0 {
		tq = tq.Where(timeExpr+" >= ?", since)
	}
	if until > 0 {
		tq = tq.Where(timeExpr+" <= ?", until)
	}
	if err := tq.Scan(&topup).Error; err != nil {
		return 0, err
	}

	var sub float64
	sq := DB.Model(&SubscriptionOrder{}).
		Where("user_id = ? AND status = ?", userId, common.TopUpStatusSuccess).
		Select("COALESCE(SUM(money), 0)")
	if since > 0 {
		sq = sq.Where(timeExpr+" >= ?", since)
	}
	if until > 0 {
		sq = sq.Where(timeExpr+" <= ?", until)
	}
	if err := sq.Scan(&sub).Error; err != nil {
		return 0, err
	}
	return topup + sub, nil
}

// CountUserInvitedUsers 统计用户在 [since, until] 内成功邀请注册（inviter_id = userId）的人数。
// since<=0 表示累计；until<=0 表示截至现在。以被邀请者注册时间 created_at 落在区间内为准。
func CountUserInvitedUsers(userId int, since int64, until int64) (int64, error) {
	var count int64
	q := DB.Model(&User{}).Where("inviter_id = ?", userId)
	if since > 0 {
		q = q.Where("created_at >= ?", since)
	}
	if until > 0 {
		q = q.Where("created_at <= ?", until)
	}
	if err := q.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

// usageAggRow 是一次聚合查询的结果。COALESCE 保证无数据时为 0。
type usageAggRow struct {
	Quota     int64 `gorm:"column:quota"`
	TokenUsed int64 `gorm:"column:token_used"`
	Reqs      int64 `gorm:"column:reqs"`
}

// usageKey 作为聚合结果缓存的键，相同范围+窗口只查一次库。
type usageKey struct {
	group string
	model string
	since int64
	until int64
}

// queryUsage 按范围与区间聚合 quota_data。since>0 时 created_at >= since（小时对齐），
// until>0 时 created_at <= until。
func queryUsage(userId int, key usageKey) (usageAggRow, error) {
	var row usageAggRow
	q := DB.Table("quota_data").
		Where("user_id = ?", userId).
		Select("COALESCE(SUM(quota),0) AS quota, COALESCE(SUM(token_used),0) AS token_used, COALESCE(SUM(count),0) AS reqs")
	if key.group != "" {
		q = q.Where("use_group = ?", key.group)
	}
	if key.model != "" {
		q = q.Where("model_name = ?", key.model)
	}
	if key.since > 0 {
		// 与 LogQuotaData 的小时对齐保持一致，避免窗口边界漏算当前小时。
		cutoff := key.since
		cutoff -= cutoff % 3600
		q = q.Where("created_at >= ?", cutoff)
	}
	if key.until > 0 {
		q = q.Where("created_at <= ?", key.until)
	}
	err := q.Scan(&row).Error
	return row, err
}

// valueForUsage 从聚合行里取出规则关心的列，并换算成展示单位。
func valueForUsage(row usageAggRow, metric usageMetric) float64 {
	var raw float64
	switch metric.column {
	case "quota":
		raw = float64(row.Quota)
	case "token_used":
		raw = float64(row.TokenUsed)
	case "count":
		raw = float64(row.Reqs)
	}
	return raw / metric.divisor
}

// rangeLabel 生成时间范围的中文可读描述。
func rangeLabel(rule PurchaseEligibilityRule) string {
	switch strings.ToLower(strings.TrimSpace(rule.Range)) {
	case ElRangeMonth:
		return "本自然月内"
	case ElRangeWeek:
		return "最近 7 天内"
	case ElRangeRecent:
		if strings.ToLower(rule.WindowUnit) == "day" {
			return fmt.Sprintf("最近 %d 天内", rule.WindowHours)
		}
		return fmt.Sprintf("最近 %d 小时内", rule.WindowHours)
	case ElRangeCustom:
		loc := time.FixedZone("CST", 8*3600)
		s := time.Unix(rule.RangeStart, 0).In(loc).Format("2006-01-02")
		e := time.Unix(rule.RangeEnd, 0).In(loc).Format("2006-01-02")
		return fmt.Sprintf("%s ~ %s", s, e)
	}
	// 兼容旧配置
	if rule.WindowHours > 0 {
		return fmt.Sprintf("最近 %d 小时内", rule.WindowHours)
	}
	return "累计"
}

// ruleLabel 生成失败提示里对规则的可读描述。
func ruleLabel(rule PurchaseEligibilityRule) string {
	window := rangeLabel(rule)
	switch rule.Type {
	case PurchaseEligibilityGroupQuota:
		return fmt.Sprintf("%s分组 %s 的消耗金额", window, rule.Group)
	case PurchaseEligibilityGroupTokens:
		return fmt.Sprintf("%s分组 %s 的 token 用量", window, rule.Group)
	case PurchaseEligibilityGroupReqs:
		return fmt.Sprintf("%s分组 %s 的请求数", window, rule.Group)
	case PurchaseEligibilityTotalQuota:
		return window + "全站消耗金额"
	case PurchaseEligibilityTotalTokens:
		return window + "全站 token 用量"
	case PurchaseEligibilityTotalReqs:
		return window + "全站请求数"
	case PurchaseEligibilityModelQuota:
		return fmt.Sprintf("%s模型 %s 的消耗金额", window, rule.Model)
	case PurchaseEligibilityModelTokens:
		return fmt.Sprintf("%s模型 %s 的 token 用量", window, rule.Model)
	case PurchaseEligibilityModelReqs:
		return fmt.Sprintf("%s模型 %s 的请求数", window, rule.Model)
	case PurchaseEligibilityTopupAmount:
		return window + "充值金额"
	case PurchaseEligibilityInvitedUsers:
		return window + "邀请人数"
	}
	return rule.Type
}

// formatThreshold 把阈值区间格式化成可读文案。
func formatThreshold(rule PurchaseEligibilityRule, unit string) string {
	minStr := fmt.Sprintf("%.2f", rule.Min)
	// 整数类指标不显示多余小数
	if rule.Min == math.Trunc(rule.Min) {
		minStr = fmt.Sprintf("%.0f", rule.Min)
	}
	// 有 Op 时用运算符表达
	switch strings.ToLower(strings.TrimSpace(rule.Op)) {
	case ElOpGt:
		return fmt.Sprintf("> %s%s", minStr, unit)
	case ElOpEq:
		return fmt.Sprintf("= %s%s", minStr, unit)
	case ElOpLte:
		return fmt.Sprintf("≤ %s%s", minStr, unit)
	case ElOpLt:
		return fmt.Sprintf("< %s%s", minStr, unit)
	}
	// 默认 / gte：有 Max 显示区间，否则 ≥
	if rule.Max > 0 {
		maxStr := fmt.Sprintf("%.2f", rule.Max)
		if rule.Max == math.Trunc(rule.Max) {
			maxStr = fmt.Sprintf("%.0f", rule.Max)
		}
		return fmt.Sprintf("%s ~ %s%s", minStr, maxStr, unit)
	}
	return fmt.Sprintf("≥ %s%s", minStr, unit)
}

// ruleFailure 构造一条失败记录（考虑 not 取反）。
func ruleFailure(rule PurchaseEligibilityRule, current float64, unit string) PurchaseEligibilityFailure {
	label := ruleLabel(rule)
	need := formatThreshold(rule, unit)
	cur := fmt.Sprintf("%.2f", current)
	if current == math.Trunc(current) {
		cur = fmt.Sprintf("%.0f", current)
	}
	msg := ""
	if rule.Not {
		msg = fmt.Sprintf("%s需不落在 %s 区间（当前 %s%s）", label, need, cur, unit)
	} else {
		msg = fmt.Sprintf("%s需达到 %s（当前 %s%s）", label, need, cur, unit)
	}
	return PurchaseEligibilityFailure{
		Type: rule.Type, Group: rule.Group, Model: rule.Model,
		Min: rule.Min, Max: rule.Max, Current: current, Message: msg,
	}
}

// inRange 判断数值是否落在规则要求的区间内（未取反时的语义）。
func inRange(value float64, rule PurchaseEligibilityRule) bool {
	const eps = 1e-9
	// 有 Op 时按运算符单边比较（忽略 Max）。
	switch strings.ToLower(strings.TrimSpace(rule.Op)) {
	case ElOpGt:
		return value-eps > rule.Min
	case ElOpEq:
		return math.Abs(value-rule.Min) <= eps
	case ElOpLte:
		return value <= rule.Min+eps
	case ElOpLt:
		return value+eps < rule.Min
	case ElOpGte, "":
		// 落到下面的区间逻辑（默认 ≥）
	}
	// 默认 / gte：区间 [Min, Max]，Max=0 表示只设下限 ≥
	if value+eps < rule.Min {
		return false
	}
	if rule.Max > 0 && value-eps > rule.Max {
		return false
	}
	return true
}

// CheckPurchaseEligibility returns every rule the user fails; an empty slice
// means the user may buy the plan.
//
// 顶层 match=any 时：只要有一条通过就返回空；全不通过时返回所有失败原因。
func CheckPurchaseEligibility(userId int, plan *SubscriptionPlan) ([]PurchaseEligibilityFailure, error) {
	if userId <= 0 || plan == nil {
		return nil, nil
	}
	rules, err := ParsePurchaseEligibility(plan.PurchaseEligibility)
	if err != nil {
		return nil, err
	}
	if len(rules) == 0 {
		return nil, nil
	}
	user, err := GetUserById(userId, false)
	if err != nil {
		return nil, err
	}

	match := ParsePurchaseEligibilityMatch(plan.PurchaseEligibility)
	usageCache := make(map[usageKey]usageAggRow)
	failures := make([]PurchaseEligibilityFailure, 0)

	for _, rule := range rules {
		var current float64
		var unit string
		var passed bool

		switch {
		case isUsageRule(rule.Type):
			metric, _ := describeRule(rule)
			since, until := timeWindow(rule)
			key := usageKey{group: metric.group, model: metric.model, since: since, until: until}
			row, ok := usageCache[key]
			if !ok {
				row, err = queryUsage(userId, key)
				if err != nil {
					return nil, err
				}
				usageCache[key] = row
			}
			current = valueForUsage(row, metric)
			unit = metric.unit
			passed = inRange(current, rule)

		case rule.Type == PurchaseEligibilityRegisteredDay:
			current = float64(common.GetTimestamp()-user.CreatedAt) / 86400
			unit = " 天"
			passed = inRange(current, rule)
		case rule.Type == PurchaseEligibilityPaidOrders:
			count, e := CountUserPaidOrders(userId)
			if e != nil {
				return nil, e
			}
			current = float64(count)
			unit = " 次"
			passed = inRange(current, rule)
		case rule.Type == PurchaseEligibilityQuotaBalance:
			current = float64(user.Quota) / common.QuotaPerUnit
			unit = "$"
			passed = inRange(current, rule)
		case rule.Type == PurchaseEligibilityActiveDays:
			// 最近 N 天里「有消费的自然日天数」。quota_data.created_at 是小时对齐的
			// Unix 秒，用 /86400 取整得到天序号，SQL 里做 COUNT(DISTINCT)，
			// 只用整数除法与 COUNT DISTINCT，SQLite / PG / MySQL 均支持。
			days := rule.WindowHours / 24
			if days <= 0 {
				days = 30
			}
			// cutoff 也对齐到 UTC 日界（与 created_at/86400 的分桶口径一致），
			// 避免窗口边界与分桶边界错开导致多算/少算一天。
			dayIndex := time.Now().Unix() / 86400
			cutoff := (dayIndex - int64(days) + 1) * 86400
			var distinct int64
			if err := DB.Table("quota_data").
				Where("user_id = ? AND created_at >= ? AND (quota > 0 OR token_used > 0)", userId, cutoff).
				Select("COUNT(DISTINCT created_at / 86400)").
				Scan(&distinct).Error; err != nil {
				return nil, err
			}
			current = float64(distinct)
			unit = " 天"
			passed = inRange(current, rule)
		case rule.Type == PurchaseEligibilityTokenCount:
			var count int64
			if err := DB.Model(&Token{}).
				Where("user_id = ? AND deleted_at IS NULL", userId).
				Count(&count).Error; err != nil {
				return nil, err
			}
			current = float64(count)
			unit = " 个"
			passed = inRange(current, rule)
		case rule.Type == PurchaseEligibilityTopupAmount:
			since, until := timeWindow(rule)
			amount, e := SumUserPaidAmount(userId, since, until)
			if e != nil {
				return nil, e
			}
			current = amount
			unit = " 元"
			passed = inRange(current, rule)
		case rule.Type == PurchaseEligibilityInvitedUsers:
			since, until := timeWindow(rule)
			invited, e := CountUserInvitedUsers(userId, since, until)
			if e != nil {
				return nil, e
			}
			current = float64(invited)
			unit = " 人"
			passed = inRange(current, rule)
		default:
			return nil, fmt.Errorf("未知的购买资格规则类型: %s", rule.Type)
		}

		if rule.Not {
			passed = !passed
		}
		if passed {
			if match == PurchaseEligibilityMatchAny {
				return nil, nil
			}
			continue
		}
		f := ruleFailure(rule, current, unit)
		failures = append(failures, f)
	}
	return failures, nil
}
