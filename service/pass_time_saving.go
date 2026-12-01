/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package service

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// PassTimeSavingSample 是一条用于对比的请求样本。
type PassTimeSavingSample struct {
	CreatedAt        int64
	ModelName        string
	Group            string
	TotalSeconds     float64
	FirstTokenSecond float64
	CompletionTokens int
}

// PassTimeSavingResult 是单次对比的结果。
type PassTimeSavingResult struct {
	SavedSeconds   float64
	HasComparison  bool
	BaselineSpeed  float64
	RequestSpeed   float64
	BaselineSecond int64
}

// 计算「吐字速度」（token/秒）。
//
// 为什么要扣掉首字时间（frt）：
//
//	首字时间主要受服务端排队/并发影响，而这正是优先通行证能改善的部分；
//	吐字速度更多反映模型自身算力。两者分开看，才能把「排队更快」与「模型更强」区分开。
//
// 另外用「输出 token 数」做归一化，让大 prompt / 小 prompt 的差异被吸收：
//
//	同样 500 token 输出，10 秒与 30 秒的速度差 3 倍，结论才有意义。
func computeRequestSpeed(totalSeconds, firstTokenSecond float64, completionTokens int) float64 {
	if completionTokens <= 0 {
		return 0
	}
	generationSeconds := totalSeconds - firstTokenSecond
	if generationSeconds <= 0 {
		// 首字时间缺失或异常（流式统计不完整）时退化为用总耗时，避免除零。
		generationSeconds = totalSeconds
	}
	if generationSeconds <= 0 {
		return 0
	}
	return float64(completionTokens) / generationSeconds
}

// PassTimeSavingMaxSampleSeconds 单次请求耗时上限（秒）。
//
// 超过 3 分钟的请求通常是长文本生成/排队抖动，耗时受内容长度影响极大，
// 拿来对比会严重歪曲「省了多少时间」，因此不参与统计（spec 240）。
const PassTimeSavingMaxSampleSeconds = 180

// passTimeSavingBaselineLookbackSeconds 对照样本的回看窗口（24 小时）。
//
// 增量水位只用来限定「待计算的持证请求」；对照池必须覆盖一段足够长的历史，
// 否则窗口内没有普通用户请求时永远无法比较（数字长期不增长）。
const passTimeSavingBaselineLookbackSeconds = 24 * 3600

// findClosestBaseline 找到「时间最接近」的对照样本。
//
// spec 240：必须**同分组 + 同模型**，不再放宽到仅同模型 ——
// 跨分组的模型速度没有可比性，容易把分组差异算成通行证的价值。
func findClosestBaseline(request PassTimeSavingSample, baselines []PassTimeSavingSample) (PassTimeSavingSample, bool) {
	best := PassTimeSavingSample{}
	found := false
	bestDistance := int64(math.MaxInt64)

	for _, baseline := range baselines {
		if baseline.ModelName != request.ModelName {
			continue
		}
		if baseline.Group != request.Group {
			continue
		}
		// 超过 3 分钟的对照样本不参与（spec 240）。
		if !isValidSample(baseline) {
			continue
		}
		distance := baseline.CreatedAt - request.CreatedAt
		if distance < 0 {
			distance = -distance
		}
		if distance < bestDistance {
			bestDistance = distance
			best = baseline
			found = true
		}
	}
	return best, found
}

// isValidSample 判断样本是否可用于对比：耗时要小于 3 分钟，且有输出 token。
func isValidSample(sample PassTimeSavingSample) bool {
	if sample.CompletionTokens <= 0 {
		return false
	}
	if sample.TotalSeconds <= 0 {
		return false
	}
	return sample.TotalSeconds < PassTimeSavingMaxSampleSeconds
}

// ComparePassRequest 把一条持证请求与对照样本比较，算出这次省下的时间。
//
// 例子（与需求一致）：持证请求 500 token / 3 秒，对照请求 500 token / 5 秒：
//
//	持证速度 = 500 / (3 - frt)  ≈ 167 tok/s
//	基准速度 = 500 / (5 - frt)  ≈ 100 tok/s
//	按基准速度持证请求本应花 500 / 100 = 5 秒，实际 3 秒 → 省下 2 秒
//
// 只统计「更快」的情况：更慢时记 0，避免出现负数误导。
func ComparePassRequest(request PassTimeSavingSample, baselines []PassTimeSavingSample) PassTimeSavingResult {
	result := PassTimeSavingResult{}
	if !isValidSample(request) {
		return result
	}
	baseline, ok := findClosestBaseline(request, baselines)
	if !ok {
		return result
	}
	baselineSpeed := computeRequestSpeed(
		baseline.TotalSeconds,
		baseline.FirstTokenSecond,
		baseline.CompletionTokens,
	)
	if baselineSpeed <= 0 {
		return result
	}
	requestSpeed := computeRequestSpeed(
		request.TotalSeconds,
		request.FirstTokenSecond,
		request.CompletionTokens,
	)
	if requestSpeed <= 0 {
		return result
	}
	result.HasComparison = true
	result.BaselineSpeed = baselineSpeed
	result.RequestSpeed = requestSpeed
	result.BaselineSecond = baseline.CreatedAt

	// 按基准速度，这次请求本应花的秒数
	expectedSeconds := float64(request.CompletionTokens) / baselineSpeed
	saved := expectedSeconds - request.TotalSeconds
	if saved <= 0 {
		// 比对照样本慢：不记负收益。
		return result
	}
	result.SavedSeconds = saved
	return result
}

// parseLogOtherFrt 从日志 other 字段里取首字时间（毫秒）。
func parseLogOtherFrt(other string) float64 {
	if other == "" {
		return 0
	}
	var payload map[string]any
	if err := common.UnmarshalJsonStr(other, &payload); err != nil {
		return 0
	}
	value, ok := payload["frt"]
	if !ok {
		return 0
	}
	switch typed := value.(type) {
	case float64:
		return typed / 1000
	case string:
		parsed, err := strconv.ParseFloat(typed, 64)
		if err != nil {
			return 0
		}
		return parsed / 1000
	default:
		return 0
	}
}

// logRowToSample 把日志行转成对比样本。
func logRowToSample(row model.Log) PassTimeSavingSample {
	return PassTimeSavingSample{
		CreatedAt: row.CreatedAt,
		ModelName: row.ModelName,
		Group:     row.Group,
		// logs.use_time 单位是秒。
		TotalSeconds:     float64(row.UseTime),
		FirstTokenSecond: parseLogOtherFrt(row.Other),
		CompletionTokens: row.CompletionTokens,
	}
}

// PassTimeSavingStartOptionKey 省时统计功能的起始时间（option 键，秒级时间戳）。
//
// spec 240：功能上线前的历史请求不计入统计，因此起点取「该 option 写入的时刻」；
// option 不存在时退化为「进程首次计算的时刻」。
const PassTimeSavingStartOptionKey = "pass_time_saving_start_at"

// passTimeSavingStartFallback 进程内兜底起点（option 缺失时使用）。
var passTimeSavingStartFallback int64

// PassTimeSavingStartAt 返回省时统计的起始时间点。
func PassTimeSavingStartAt() int64 {
	common.OptionMapRWMutex.RLock()
	raw := strings.TrimSpace(common.OptionMap[PassTimeSavingStartOptionKey])
	common.OptionMapRWMutex.RUnlock()
	if raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil && parsed > 0 {
			return parsed
		}
	}
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	if passTimeSavingStartFallback == 0 {
		passTimeSavingStartFallback = common.GetTimestamp()
	}
	return passTimeSavingStartFallback
}

// PassTimeSavingSummary 是给前端的汇总结果。
type PassTimeSavingSummary struct {
	HasActivePass         bool    `json:"has_active_pass"`
	TotalSavedSeconds     float64 `json:"total_saved_seconds"`
	PeriodSavedSeconds    float64 `json:"period_saved_seconds"`
	ComparedRequestCount  int64   `json:"compared_request_count"`
	PeriodStart           int64   `json:"period_start"`
	PeriodEnd             int64   `json:"period_end"`
	SubscriptionActive    bool    `json:"subscription_active"`
	SubscriptionEndsAt    int64   `json:"subscription_ends_at"`
	SubscriptionAutoRenew bool    `json:"subscription_auto_renew"`
}

// ComputeUserPassTimeSaving 计算并落库某个持证用户的省时统计。
//
// 采用增量计算：只处理 LastComputedAt 之后的新日志，避免全表扫描。
// 累计值与通行证订阅解绑 —— 通行证到期后统计依然保留在库里。
func ComputeUserPassTimeSaving(userId int) (*model.UserPassTimeSaving, error) {
	if userId <= 0 {
		return nil, nil
	}
	periodStart, periodEnd, err := model.GetActivePassPeriod(userId)
	if err != nil {
		return nil, err
	}
	record, err := model.GetUserPassTimeSaving(userId)
	if err != nil {
		record = &model.UserPassTimeSaving{UserId: userId}
	}
	if periodStart == 0 {
		// 当前没有生效的通行证：累计值保留，只更新水位标记。
		if record.TotalSavedSeconds == 0 && record.ComparedRequestCount == 0 {
			return record, nil
		}
		return record, nil
	}

	// 统计区间：通行证生效区间 ∩ 功能上线时间（spec 240：之前的请求不算）。
	from := record.LastComputedAt
	if from < periodStart {
		from = periodStart
	}
	if featureStart := PassTimeSavingStartAt(); from < featureStart {
		from = featureStart
	}
	to := periodEnd
	if to <= from {
		return record, nil
	}

	// 统计只到「当前时刻」为止：未来时间段的日志尚未产生。
	now := common.GetTimestamp()
	if to > now {
		to = now
	}
	if to <= from {
		return record, nil
	}

	passLogs, err := loadPassRequests(userId, from, to)
	if err != nil {
		return nil, err
	}

	// 对照池必须用**固定回看窗口**，不能跟随增量水位 from。
	//
	// spec 257：此前 baseline 也用 from（= 上次计算时刻），而计算是在每次请求
	// 结算后触发的，窗口往往只有几秒 —— 里面几乎没有同模型同分组的普通用户
	// 请求，于是「找不到对照样本」长期成立，卡片数字一整天都不动。
	// 改为回看最近 24 小时（不早于当前通行证周期），对照池才有足够样本。
	baselineFrom := to - passTimeSavingBaselineLookbackSeconds
	if baselineFrom < periodStart {
		baselineFrom = periodStart
	}
	if featureStart := PassTimeSavingStartAt(); baselineFrom < featureStart {
		baselineFrom = featureStart
	}
	if baselineFrom >= to {
		baselineFrom = from
	}

	// 对照样本必须排除「当时持有通行证」的用户：他们同样享受优先，
	// 拿来当基准会把节省时间算小。
	holderIntervals, err := PassHolderIntervals(baselineFrom, to)
	if err != nil {
		return nil, err
	}
	baselineLogs, err := loadBaselineRequests(baselineFrom, to)
	if err != nil {
		return nil, err
	}
	baselines := make([]PassTimeSavingSample, 0, len(baselineLogs))
	for _, row := range baselineLogs {
		if row.UserId == userId {
			continue
		}
		if IsPassHolderAt(holderIntervals, row.UserId, row.CreatedAt) {
			continue
		}
		sample := logRowToSample(row)
		// 超过 3 分钟的请求不作为对照样本（spec 240）。
		if !isValidSample(sample) {
			continue
		}
		baselines = append(baselines, sample)
	}
	SortPassSamples(baselines)

	saved := 0.0
	compared := int64(0)
	var lastProcessedAt int64
	for _, row := range passLogs {
		lastProcessedAt = maxInt64(lastProcessedAt, row.CreatedAt)
		request := logRowToSample(row)
		result := ComparePassRequest(request, baselines)
		if !result.HasComparison {
			continue
		}
		compared++
		saved += result.SavedSeconds
	}

	record.TotalSavedSeconds += saved
	record.CurrentPeriodSavedSeconds += saved
	record.ComparedRequestCount += compared
	record.CurrentPeriodStart = periodStart
	record.CurrentPeriodEnd = periodEnd
	// 增量水位只能推进到「本次实际处理过的最后一条日志时间」，
	// 不能直接写到区间结束时间 —— 否则中间新产生的日志会被跳过（spec 240）。
	record.LastComputedAt = maxInt64(record.LastComputedAt, lastProcessedAt)
	if err := model.UpsertUserPassTimeSaving(record); err != nil {
		return nil, err
	}
	// 推送给前端：数字在页面上直接跳，不用刷新（spec 241）。
	if compared > 0 {
		PublishPassTimeSaving(PassTimeSavingEvent{
			UserId:               userId,
			SavedSeconds:         saved,
			TotalSavedSeconds:    record.TotalSavedSeconds,
			PeriodSavedSeconds:   record.CurrentPeriodSavedSeconds,
			ComparedRequestCount: record.ComparedRequestCount,
		})
	}
	return record, nil
}

// loadPassRequests 读取持证用户在区间内的消费日志。
func loadPassRequests(userId int, from, to int64) ([]model.Log, error) {
	var logs []model.Log
	err := model.LOG_DB.Model(&model.Log{}).
		Where("user_id = ? AND type = ? AND created_at >= ? AND created_at < ?",
			userId, model.LogTypeConsume, from, to).
		Order("created_at asc").
		Limit(20000).
		Find(&logs).Error
	return logs, err
}

// loadBaselineRequests 读取区间内「非持证用户」的对照日志。
//
// 非持证用户 = 该时间点没有生效通行证的账号。
func loadBaselineRequests(from, to int64) ([]model.Log, error) {
	var logs []model.Log
	err := model.LOG_DB.Model(&model.Log{}).
		Where("type = ? AND created_at >= ? AND created_at < ?",
			model.LogTypeConsume, from, to).
		Order("created_at asc").
		Limit(20000).
		Find(&logs).Error
	return logs, err
}

// PassHolderIntervals 返回在区间内持有过通行证的用户及其生效区间。
//
// 对照样本的排除必须按「该条日志发生时」判断：同一个用户可能先买后到期，
// 用单个时间点判断会误伤。
func PassHolderIntervals(from, to int64) (map[int][][2]int64, error) {
	type row struct {
		UserId    int
		StartTime int64
		EndTime   int64
	}
	var rows []row
	err := model.DB.Model(&model.UserSubscription{}).
		Select("user_subscriptions.user_id AS user_id, user_subscriptions.start_time AS start_time, user_subscriptions.end_time AS end_time").
		Joins("JOIN subscription_plans ON subscription_plans.id = user_subscriptions.plan_id").
		Where("user_subscriptions.status <> ?", "cancelled").
		Where("user_subscriptions.start_time < ? AND user_subscriptions.end_time > ?", to, from).
		Where("subscription_plans.plan_type = ?", model.SubscriptionPlanTypePriorityPass).
		Where("subscription_plans.priority_enabled IS NOT FALSE").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	intervals := make(map[int][][2]int64, len(rows))
	for _, item := range rows {
		intervals[item.UserId] = append(intervals[item.UserId], [2]int64{item.StartTime, item.EndTime})
	}
	return intervals, nil
}

// IsPassHolderAt 判断某用户在某时刻是否持有生效的通行证。
func IsPassHolderAt(intervals map[int][][2]int64, userId int, timestamp int64) bool {
	for _, period := range intervals[userId] {
		if timestamp >= period[0] && timestamp < period[1] {
			return true
		}
	}
	return false
}

// FormatPassSavedSeconds 把秒数格式化成「X 分 Y 秒」/「X 秒」。
func FormatPassSavedSeconds(seconds float64) string {
	if seconds <= 0 {
		return "0s"
	}
	total := int(math.Round(seconds))
	if total < 60 {
		return strconv.Itoa(total) + "s"
	}
	minutes := total / 60
	remain := total % 60
	if minutes < 60 {
		if remain == 0 {
			return strconv.Itoa(minutes) + "m"
		}
		return strconv.Itoa(minutes) + "m" + strconv.Itoa(remain) + "s"
	}
	hours := minutes / 60
	minutes = minutes % 60
	return strconv.Itoa(hours) + "h" + strconv.Itoa(minutes) + "m"
}

// sanitizeModelName 归一化模型名（去掉映射前缀），用于同模型比较。
func sanitizeModelName(name string) string {
	trimmed := strings.TrimSpace(name)
	if index := strings.LastIndex(trimmed, ":"); index >= 0 && index < len(trimmed)-1 {
		return trimmed[index+1:]
	}
	return trimmed
}

// SortPassSamples 按时间升序排序（便于二分查找最近样本）。
func SortPassSamples(samples []PassTimeSavingSample) {
	sort.Slice(samples, func(i, j int) bool {
		return samples[i].CreatedAt < samples[j].CreatedAt
	})
}

// maxInt64 返回两者较大值。
func maxInt64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

// RefreshPassTimeSavingAsync 在请求结算后异步重算省时统计（spec 241）。
//
// 只对「当前持有生效通行证」的用户做计算；其余用户直接返回，避免无谓查库。
// 异步执行，不阻塞请求返回。
func RefreshPassTimeSavingAsync(userId int) {
	if userId <= 0 {
		return
	}
	periodStart, _, err := model.GetActivePassPeriod(userId)
	if err != nil || periodStart == 0 {
		return
	}
	go func() {
		defer func() {
			if r := recover(); r != nil {
				common.SysError(fmt.Sprintf("pass time saving refresh panic: %v", r))
			}
		}()
		if _, err := ComputeUserPassTimeSaving(userId); err != nil {
			common.SysError(fmt.Sprintf("pass time saving refresh failed: %v", err))
		}
	}()
}
