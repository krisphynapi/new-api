package model

import (
	"errors"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm/clause"
)

// RiceModelLimit 按模型的 Rice 日额度上限（token，0 = 不限制）。
type RiceModelLimit struct {
	ID                int64  `json:"id" gorm:"primaryKey;autoIncrement"`
	ModelName         string `json:"model_name" gorm:"type:varchar(191);uniqueIndex;not null"`
	UserLimitTokens   int64  `json:"user_limit_tokens"`   // 单个用户每天在该模型上的上限
	GlobalLimitTokens int64  `json:"global_limit_tokens"` // 全站每天在该模型上的上限
	UpdatedAt         int64  `json:"updated_at"`
}

func (RiceModelLimit) TableName() string { return "rice_model_limits" }

// ErrRiceModelQuotaExceeded 表示该模型当天的 Rice 用量已经达到个人或全站上限。
var ErrRiceModelQuotaExceeded = errors.New("rice model quota exceeded")

// RiceModelUsageRow 模型排行榜/管理列表的一行。
type RiceModelUsageRow struct {
	ModelName         string `json:"model_name"`
	Tokens            int64  `json:"tokens"`
	Requests          int64  `json:"requests"`
	UserLimitTokens   int64  `json:"user_limit_tokens"`
	GlobalLimitTokens int64  `json:"global_limit_tokens"`
}

// RiceModelQuotaError 带可读原因的模型额度错误。
type RiceModelQuotaError struct {
	ModelName string
	Scope     string // user / global
	Limit     int64
	Used      int64
}

func (e *RiceModelQuotaError) Error() string {
	if e.Scope == "global" {
		return "全站该模型今日大白饭额度已用完"
	}
	return "你今日在该模型上的大白饭额度已用完"
}

// RiceAvailableModels 返回当前 Rice 分组可用的模型（去重、排序）。
func RiceAvailableModels() []string {
	settings := operation_setting.GetRiceSetting()
	if !settings.Enabled {
		return nil
	}
	seen := map[string]struct{}{}
	for _, group := range settings.Groups {
		for _, name := range GetGroupEnabledModels(group) {
			name = strings.TrimSpace(name)
			if name != "" {
				seen[name] = struct{}{}
			}
		}
	}
	out := make([]string, 0, len(seen))
	for name := range seen {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}

// RiceModelLimits 返回全部模型额度配置（模型名 → 配置）。
func RiceModelLimits() (map[string]RiceModelLimit, error) {
	var rows []RiceModelLimit
	if err := DB.Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make(map[string]RiceModelLimit, len(rows))
	for _, row := range rows {
		out[row.ModelName] = row
	}
	return out, nil
}

// SetRiceModelLimit 保存某模型的个人/全站日上限；两个都为 0 时删除配置（不限制）。
func SetRiceModelLimit(modelName string, userLimit, globalLimit int64) error {
	modelName = strings.TrimSpace(modelName)
	if modelName == "" {
		return errors.New("模型名为空")
	}
	if userLimit < 0 || globalLimit < 0 {
		return errors.New("额度上限不能为负")
	}
	if userLimit == 0 && globalLimit == 0 {
		return DB.Where("model_name = ?", modelName).Delete(&RiceModelLimit{}).Error
	}
	row := RiceModelLimit{
		ModelName:         modelName,
		UserLimitTokens:   userLimit,
		GlobalLimitTokens: globalLimit,
		UpdatedAt:         common.GetTimestamp(),
	}
	return DB.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "model_name"}},
		DoUpdates: clause.Assignments(map[string]any{
			"user_limit_tokens":   userLimit,
			"global_limit_tokens": globalLimit,
			"updated_at":          common.GetTimestamp(),
		}),
	}).Create(&row).Error
}

// GetRiceModelUsageRanking 返回今天 Rice 分组内模型用量排行。
func GetRiceModelUsageRanking(limit int) ([]RiceModelUsageRow, error) {
	if limit <= 0 || limit > 50 {
		limit = 10
	}
	groups := operation_setting.GetRiceSetting().Groups
	if len(groups) == 0 {
		return []RiceModelUsageRow{}, nil
	}
	_, midnight := riceToday()
	var rows []RiceModelUsageRow
	err := DB.Model(&Log{}).
		Where(`type = ? AND created_at >= ? AND "group" IN ?`, LogTypeConsume, midnight, groups).
		Select("model_name, COALESCE(SUM(prompt_tokens + completion_tokens),0) AS tokens, COUNT(*) AS requests").
		Group("model_name").
		Order("tokens DESC").
		Limit(limit).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	available := map[string]struct{}{}
	for _, name := range RiceAvailableModels() {
		available[name] = struct{}{}
	}
	if len(available) > 0 {
		filtered := rows[:0]
		for _, row := range rows {
			if _, ok := available[row.ModelName]; ok {
				filtered = append(filtered, row)
			}
		}
		rows = filtered
	}
	return rows, nil
}

// GetRiceModelAdminRows 返回 Rice 可用模型 + 已有配置 + 今日全站用量。
func GetRiceModelAdminRows() ([]RiceModelUsageRow, error) {
	limits, err := RiceModelLimits()
	if err != nil {
		return nil, err
	}
	modelSet := map[string]struct{}{}
	for _, name := range RiceAvailableModels() {
		modelSet[name] = struct{}{}
	}
	for name := range limits {
		modelSet[name] = struct{}{}
	}
	groups := operation_setting.GetRiceSetting().Groups
	used := map[string]RiceModelUsageRow{}
	if len(groups) > 0 {
		_, midnight := riceToday()
		var rows []RiceModelUsageRow
		if err := DB.Model(&Log{}).
			Where(`type = ? AND created_at >= ? AND "group" IN ?`, LogTypeConsume, midnight, groups).
			Select("model_name, COALESCE(SUM(prompt_tokens + completion_tokens),0) AS tokens, COUNT(*) AS requests").
			Group("model_name").
			Scan(&rows).Error; err != nil {
			return nil, err
		}
		for _, row := range rows {
			used[row.ModelName] = row
		}
	}
	out := make([]RiceModelUsageRow, 0, len(modelSet))
	for name := range modelSet {
		row := RiceModelUsageRow{ModelName: name}
		if u, ok := used[name]; ok {
			row.Tokens, row.Requests = u.Tokens, u.Requests
		}
		if l, ok := limits[name]; ok {
			row.UserLimitTokens, row.GlobalLimitTokens = l.UserLimitTokens, l.GlobalLimitTokens
		}
		out = append(out, row)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Tokens == out[j].Tokens {
			return out[i].ModelName < out[j].ModelName
		}
		return out[i].Tokens > out[j].Tokens
	})
	return out, nil
}

// RiceRemainingUnlimited 表示该维度不限额（前端按「不限」展示）。
const RiceRemainingUnlimited int64 = -1

// RiceModelUserRow 用户侧模型额度行：全站用量/上限/剩余 + 本人用量/上限/剩余。
// Remaining 为 -1 表示该维度不限额（对应配置里的 0）。
type RiceModelUserRow struct {
	ModelName             string `json:"model_name"`
	Tokens                int64  `json:"tokens"`   // 全站今日消耗（Rice 分组）
	Requests              int64  `json:"requests"` // 全站今日请求数
	MyTokens              int64  `json:"my_tokens"`
	UserLimitTokens       int64  `json:"user_limit_tokens"`
	UserRemainingTokens   int64  `json:"user_remaining_tokens"`
	GlobalLimitTokens     int64  `json:"global_limit_tokens"`
	GlobalRemainingTokens int64  `json:"global_remaining_tokens"`
}

// riceUsageAggregate 汇总某天 Rice 分组内各模型的消耗。
func riceUsageAggregate(userId int64) (map[string]RiceModelUsageRow, error) {
	groups := operation_setting.GetRiceSetting().Groups
	_, midnight := riceToday()
	q := DB.Model(&Log{}).Where("type = ? AND created_at >= ?", LogTypeConsume, midnight)
	if len(groups) > 0 {
		q = q.Where(`"group" IN ?`, groups)
	}
	if userId > 0 {
		q = q.Where("user_id = ?", userId)
	}
	var rows []RiceModelUsageRow
	if err := q.
		Select("model_name, COALESCE(SUM(prompt_tokens + completion_tokens),0) AS tokens, COUNT(*) AS requests").
		Group("model_name").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	out := make(map[string]RiceModelUsageRow, len(rows))
	for _, row := range rows {
		out[row.ModelName] = row
	}
	return out, nil
}

func riceRemaining(limit, used int64) int64 {
	if limit <= 0 {
		return RiceRemainingUnlimited
	}
	if used >= limit {
		return 0
	}
	return limit - used
}

// GetRiceModelUsageForUser 返回用户侧可见的模型额度：Rice 可用模型与已配额度模型的并集，
// 含全站与本人的今日消耗、上限和剩余。limit<=0 返回全部。
func GetRiceModelUsageForUser(userId int64, limit int) ([]RiceModelUserRow, error) {
	if !operation_setting.IsRiceEnabled() {
		return []RiceModelUserRow{}, nil
	}
	limits, err := RiceModelLimits()
	if err != nil {
		return nil, err
	}
	globalUsage, err := riceUsageAggregate(0)
	if err != nil {
		return nil, err
	}
	var myUsage map[string]RiceModelUsageRow
	if userId > 0 {
		myUsage, err = riceUsageAggregate(userId)
		if err != nil {
			return nil, err
		}
	}
	modelSet := map[string]struct{}{}
	for _, name := range RiceAvailableModels() {
		modelSet[name] = struct{}{}
	}
	for name := range limits {
		modelSet[name] = struct{}{}
	}
	for name := range globalUsage {
		modelSet[name] = struct{}{}
	}
	for name := range myUsage {
		modelSet[name] = struct{}{}
	}
	out := make([]RiceModelUserRow, 0, len(modelSet))
	for name := range modelSet {
		lim := limits[name]
		row := RiceModelUserRow{
			ModelName:             name,
			UserLimitTokens:       lim.UserLimitTokens,
			GlobalLimitTokens:     lim.GlobalLimitTokens,
			UserRemainingTokens:   riceRemaining(lim.UserLimitTokens, 0),
			GlobalRemainingTokens: riceRemaining(lim.GlobalLimitTokens, 0),
		}
		if g, ok := globalUsage[name]; ok {
			row.Tokens, row.Requests = g.Tokens, g.Requests
		}
		if m, ok := myUsage[name]; ok {
			row.MyTokens = m.Tokens
		}
		row.UserRemainingTokens = riceRemaining(lim.UserLimitTokens, row.MyTokens)
		row.GlobalRemainingTokens = riceRemaining(lim.GlobalLimitTokens, row.Tokens)
		out = append(out, row)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Tokens == out[j].Tokens {
			return out[i].ModelName < out[j].ModelName
		}
		return out[i].Tokens > out[j].Tokens
	})
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func riceModelUsedToday(modelName string, userId int64) (globalUsed, userUsed int64, err error) {
	_, midnight := riceToday()
	q := DB.Model(&Log{}).
		Where("type = ? AND created_at >= ? AND model_name = ?", LogTypeConsume, midnight, modelName)
	if len(operation_setting.GetRiceSetting().Groups) > 0 {
		q = q.Where(`"group" IN ?`, operation_setting.GetRiceSetting().Groups)
	}
	if err = q.Select("COALESCE(SUM(prompt_tokens + completion_tokens),0)").Scan(&globalUsed).Error; err != nil {
		return
	}
	if userId > 0 {
		err = DB.Model(&Log{}).
			Where("type = ? AND created_at >= ? AND model_name = ? AND user_id = ?", LogTypeConsume, midnight, modelName, userId).
			Select("COALESCE(SUM(prompt_tokens + completion_tokens),0)").
			Scan(&userUsed).Error
	}
	return
}

// CheckRiceModelQuota 在请求前校验模型级额度；amount 为预估 token。
func CheckRiceModelQuota(userId int64, modelName string, amount int64) error {
	if userId <= 0 || strings.TrimSpace(modelName) == "" || amount <= 0 {
		return nil
	}
	limits, err := RiceModelLimits()
	if err != nil {
		return err
	}
	limit, ok := limits[modelName]
	if !ok || (limit.UserLimitTokens <= 0 && limit.GlobalLimitTokens <= 0) {
		return nil
	}
	globalUsed, userUsed, err := riceModelUsedToday(modelName, userId)
	if err != nil {
		return err
	}
	if limit.UserLimitTokens > 0 && userUsed+amount > limit.UserLimitTokens {
		return &RiceModelQuotaError{ModelName: modelName, Scope: "user", Limit: limit.UserLimitTokens, Used: userUsed}
	}
	if limit.GlobalLimitTokens > 0 && globalUsed+amount > limit.GlobalLimitTokens {
		return &RiceModelQuotaError{ModelName: modelName, Scope: "global", Limit: limit.GlobalLimitTokens, Used: globalUsed}
	}
	return nil
}

// initRiceModelLimits 由 InitRiceTable 调用。
func initRiceModelLimits() error {
	return DB.AutoMigrate(&RiceModelLimit{})
}
