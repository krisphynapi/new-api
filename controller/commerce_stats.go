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
package controller

import (
	"sort"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// spec 289：商品与支付合并后的统计聚合。
//
// 一次返回订单概览、按支付方式 / 套餐汇总、近 N 天趋势、兑换码统计、订阅分布。
// 所有聚合都走通用 SQL（COUNT / SUM / GROUP BY），不依赖 MySQL 专有函数，
// 日期分桶在 Go 侧完成，保证 SQLite / MySQL / PostgreSQL 行为一致。

type commerceOrderStatusCount struct {
	Status string  `json:"status"`
	Count  int64   `json:"count"`
	Money  float64 `json:"money"`
}

type commerceProviderRow struct {
	Provider      string  `json:"provider"`
	Count         int64   `json:"count"`
	SuccessCount  int64   `json:"success_count"`
	SuccessAmount float64 `json:"success_amount"`
}

type commercePlanRow struct {
	PlanId        int     `json:"plan_id"`
	Title         string  `json:"title"`
	Count         int64   `json:"count"`
	SuccessCount  int64   `json:"success_count"`
	SuccessAmount float64 `json:"success_amount"`
}

type commerceTrendPoint struct {
	Date          string  `json:"date"`
	Count         int64   `json:"count"`
	SuccessCount  int64   `json:"success_count"`
	SuccessAmount float64 `json:"success_amount"`
}

type commerceOverview struct {
	TotalOrders   int64   `json:"total_orders"`
	SuccessOrders int64   `json:"success_orders"`
	PendingOrders int64   `json:"pending_orders"`
	FailedOrders  int64   `json:"failed_orders"`
	ExpiredOrders int64   `json:"expired_orders"`
	OtherOrders   int64   `json:"other_orders"`
	TotalAmount   float64 `json:"total_amount"`
	SuccessAmount float64 `json:"success_amount"`
	PendingAmount float64 `json:"pending_amount"`
}

type commerceRedemptionStats struct {
	Total         int64   `json:"total"`
	Enabled       int64   `json:"enabled"`
	Used          int64   `json:"used"`
	Disabled      int64   `json:"disabled"`
	Expired       int64   `json:"expired"`
	TotalQuota    int64   `json:"total_quota"`
	RedeemedQuota int64   `json:"redeemed_quota"`
	UsageRate     float64 `json:"usage_rate"`
}

type commerceSubscriptionStats struct {
	ActiveTotal int64             `json:"active_total"`
	ByPlan      []commercePlanRow `json:"by_plan"`
}

type commerceTypeRow struct {
	Type          string  `json:"type"`
	TotalOrders   int64   `json:"total_orders"`
	SuccessOrders int64   `json:"success_orders"`
	SuccessAmount float64 `json:"success_amount"`
	PendingAmount float64 `json:"pending_amount"`
}

type commerceStatsResponse struct {
	Receipts     receiptSummary             `json:"receipts"`
	Range        int                        `json:"range_days"`
	Start        int64                      `json:"start"`
	End          int64                      `json:"end"`
	Overview     commerceOverview           `json:"overview"`
	ByStatus     []commerceOrderStatusCount `json:"by_status"`
	ByProvider   []commerceProviderRow      `json:"by_provider"`
	ByPlan       []commercePlanRow          `json:"by_plan"`
	Trend        []commerceTrendPoint       `json:"trend"`
	Redemption   commerceRedemptionStats    `json:"redemption"`
	Subscription commerceSubscriptionStats  `json:"subscription"`
	Topup        commerceTopupStats         `json:"topup"`
	ByType       []commerceTypeRow          `json:"by_type"`
	GeneratedAt  int64                      `json:"generated_at"`
}

type commerceTopupOverview struct {
	TotalOrders   int64   `json:"total_orders"`
	SuccessOrders int64   `json:"success_orders"`
	PendingOrders int64   `json:"pending_orders"`
	FailedOrders  int64   `json:"failed_orders"`
	OtherOrders   int64   `json:"other_orders"`
	SuccessAmount float64 `json:"success_amount"`
	PendingAmount float64 `json:"pending_amount"`
}

type commerceTopupStats struct {
	Overview   commerceTopupOverview `json:"overview"`
	ByProvider []commerceProviderRow `json:"by_provider"`
	Trend      []commerceTrendPoint  `json:"trend"`
}

type commerceBalanceHolder struct {
	UserId                     int    `json:"user_id"`
	Username                   string `json:"username"`
	WalletQuota                int64  `json:"wallet_quota"`
	SubscriptionRemainingQuota int64  `json:"subscription_remaining_quota"`
	TotalRemainingQuota        int64  `json:"total_remaining_quota"`
}

type commerceBalanceSummary struct {
	WalletQuota                      int64                   `json:"wallet_quota"`
	UserCount                        int64                   `json:"user_count"`
	ActiveSubscriptionRemainingQuota int64                   `json:"active_subscription_remaining_quota"`
	TopHolders                       []commerceBalanceHolder `json:"top_holders"`
	GeneratedAt                      int64                   `json:"generated_at"`
}

// commerceBalanceTopHoldersLimit 限制「剩余额度最多的用户」列表长度。
const commerceBalanceTopHoldersLimit = 10

type commerceOrderLite struct {
	Money      float64
	Status     string
	Provider   string
	PlanId     int
	CreateTime int64
}

// AdminGetCommerceStats 返回商品与支付页的统计聚合。
func AdminGetCommerceStats(c *gin.Context) {
	// 时间窗口：优先用 start/end（自定义区间），否则用 range 天数（近 N 天）。
	now := time.Now()
	winEnd := now.Unix()
	var winStart int64
	if sv := c.Query("start"); sv != "" {
		if ev := c.Query("end"); ev != "" {
			s, err1 := strconv.ParseInt(sv, 10, 64)
			e, err2 := strconv.ParseInt(ev, 10, 64)
			if err1 == nil && err2 == nil && s > 0 && e >= s {
				winStart, winEnd = s, e
			}
		}
	}
	days := 0
	if winStart == 0 {
		days = 30
		if v := c.Query("range"); v != "" {
			if parsed, err := strconv.Atoi(v); err == nil {
				days = parsed
			}
		}
		if days <= 0 || days > 365 {
			days = 30
		}
		winStart = now.AddDate(0, 0, -(days - 1)).Truncate(24 * time.Hour).Unix()
	}
	// 趋势按天分桶覆盖整个窗口
	dayCount := int((winEnd-winStart)/86400) + 1
	if dayCount < 1 {
		dayCount = 1
	}
	if dayCount > 366 {
		dayCount = 366
	}
	inWindow := func(ts int64) bool { return ts >= winStart && ts <= winEnd }

	resp := commerceStatsResponse{
		Range:       dayCount,
		Start:       winStart,
		End:         winEnd,
		ByStatus:    []commerceOrderStatusCount{},
		ByProvider:  []commerceProviderRow{},
		ByPlan:      []commercePlanRow{},
		Trend:       []commerceTrendPoint{},
		ByType:      []commerceTypeRow{},
		GeneratedAt: common.GetTimestamp(),
	}

	// ---- 订单明细（只保留窗口内）----
	// 余额购买没有新增外部收款，支付回调写入的同单号充值镜像也不能再计一次。
	if err := model.DB.Model(&model.CommerceReceipt{}).
		Select("COUNT(*) AS count, COALESCE(SUM(amount_fen), 0) AS amount_fen").
		Where("received_at BETWEEN ? AND ? AND voided_at = 0", winStart, winEnd).
		Scan(&resp.Receipts).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	resp.Receipts.CanWrite = false // Archived receipts are read-only.
	var orders []commerceOrderLite
	if err := model.DB.Table("subscription_orders").
		Where("create_time BETWEEN ? AND ? AND (payment_provider IS NULL OR payment_provider <> ?)", winStart, winEnd, model.PaymentProviderBalance).
		Select("money, status, payment_provider AS provider, plan_id, create_time").
		Scan(&orders).Error; err != nil {
		common.ApiError(c, err)
		return
	}

	// 套餐标题映射
	planTitles := map[int]string{}
	var plans []struct {
		Id    int
		Title string
	}
	_ = model.DB.Table("subscription_plans").Select("id, title").Scan(&plans).Error
	for _, pl := range plans {
		planTitles[pl.Id] = pl.Title
	}

	statusAgg := map[string]*commerceOrderStatusCount{}
	providerAgg := map[string]*commerceProviderRow{}
	planAgg := map[int]*commercePlanRow{}
	for _, o := range orders {
		if !inWindow(o.CreateTime) {
			continue
		}
		resp.Overview.TotalOrders++
		resp.Overview.TotalAmount += o.Money

		sa := statusAgg[o.Status]
		if sa == nil {
			sa = &commerceOrderStatusCount{Status: o.Status}
			statusAgg[o.Status] = sa
		}
		sa.Count++
		sa.Money += o.Money

		switch o.Status {
		case "success":
			resp.Overview.SuccessOrders++
			resp.Overview.SuccessAmount += o.Money
		case "pending":
			resp.Overview.PendingOrders++
			resp.Overview.PendingAmount += o.Money
		case "failed":
			resp.Overview.FailedOrders++
		case "expired":
			resp.Overview.ExpiredOrders++
		default:
			resp.Overview.OtherOrders++
		}

		provider := o.Provider
		if provider == "" {
			provider = "unknown"
		}
		pa := providerAgg[provider]
		if pa == nil {
			pa = &commerceProviderRow{Provider: provider}
			providerAgg[provider] = pa
		}
		pa.Count++
		if o.Status == "success" {
			pa.SuccessCount++
			pa.SuccessAmount += o.Money
		}

		pl := planAgg[o.PlanId]
		if pl == nil {
			pl = &commercePlanRow{PlanId: o.PlanId, Title: planTitles[o.PlanId]}
			planAgg[o.PlanId] = pl
		}
		pl.Count++
		if o.Status == "success" {
			pl.SuccessCount++
			pl.SuccessAmount += o.Money
		}
	}

	for _, v := range statusAgg {
		resp.ByStatus = append(resp.ByStatus, *v)
	}
	sort.Slice(resp.ByStatus, func(i, j int) bool {
		return resp.ByStatus[i].Count > resp.ByStatus[j].Count
	})
	for _, v := range providerAgg {
		resp.ByProvider = append(resp.ByProvider, *v)
	}
	sort.Slice(resp.ByProvider, func(i, j int) bool {
		return resp.ByProvider[i].Count > resp.ByProvider[j].Count
	})
	for _, v := range planAgg {
		resp.ByPlan = append(resp.ByPlan, *v)
	}
	sort.Slice(resp.ByPlan, func(i, j int) bool {
		return resp.ByPlan[i].SuccessAmount > resp.ByPlan[j].SuccessAmount
	})

	// ---- 趋势（按天分桶）----
	bucket := map[string]*commerceTrendPoint{}
	order := make([]string, 0, dayCount)
	for i := 0; i < dayCount; i++ {
		d := time.Unix(winStart, 0).AddDate(0, 0, i).Format("2006-01-02")
		order = append(order, d)
		bucket[d] = &commerceTrendPoint{Date: d}
	}
	for _, o := range orders {
		if !inWindow(o.CreateTime) {
			continue
		}
		pt := bucket[time.Unix(o.CreateTime, 0).Format("2006-01-02")]
		if pt == nil {
			continue
		}
		pt.Count++
		if o.Status == "success" {
			pt.SuccessCount++
			pt.SuccessAmount += o.Money
		}
	}
	for _, d := range order {
		resp.Trend = append(resp.Trend, *bucket[d])
	}

	// ---- 兑换码统计（全量，不随时间窗口变化）----
	nowTs := common.GetTimestamp()
	var redRows []struct {
		Status      int
		Quota       int
		ExpiredTime int64
	}
	if err := model.DB.Table("redemptions").
		Select("status, quota, expired_time").
		Where("deleted_at IS NULL").
		Scan(&redRows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	for _, r := range redRows {
		resp.Redemption.Total++
		resp.Redemption.TotalQuota += int64(r.Quota)
		switch r.Status {
		case common.RedemptionCodeStatusEnabled:
			if r.ExpiredTime > 0 && r.ExpiredTime < nowTs {
				resp.Redemption.Expired++
			} else {
				resp.Redemption.Enabled++
			}
		case common.RedemptionCodeStatusDisabled:
			resp.Redemption.Disabled++
		case common.RedemptionCodeStatusUsed:
			resp.Redemption.Used++
			resp.Redemption.RedeemedQuota += int64(r.Quota)
		}
	}
	if resp.Redemption.Total > 0 {
		resp.Redemption.UsageRate = float64(resp.Redemption.Used) / float64(resp.Redemption.Total)
	}

	// ---- 订阅分布（当前生效中）----
	var subRows []struct {
		PlanId int
		Count  int64
	}
	if err := model.DB.Table("user_subscriptions").
		Select("plan_id, COUNT(*) AS count").
		Where("status = ? AND end_time > ?", "active", nowTs).
		Group("plan_id").
		Scan(&subRows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	for _, s := range subRows {
		resp.Subscription.ActiveTotal += s.Count
		resp.Subscription.ByPlan = append(resp.Subscription.ByPlan, commercePlanRow{
			PlanId: s.PlanId,
			Title:  planTitles[s.PlanId],
			Count:  s.Count,
		})
	}
	sort.Slice(resp.Subscription.ByPlan, func(i, j int) bool {
		return resp.Subscription.ByPlan[i].Count > resp.Subscription.ByPlan[j].Count
	})

	// ---- 钱包充值（top_ups，只保留窗口内）----
	var topups []commerceOrderLite
	if err := model.DB.Table("top_ups").
		Where("create_time BETWEEN ? AND ?", winStart, winEnd).
		Where("NOT EXISTS (?)", model.DB.Table("subscription_orders").Select("1").Where("subscription_orders.trade_no = top_ups.trade_no")).
		Select("money, status, payment_provider AS provider, create_time").
		Scan(&topups).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	resp.Topup.ByProvider = []commerceProviderRow{}
	resp.Topup.Trend = []commerceTrendPoint{}

	topupProviderAgg := map[string]*commerceProviderRow{}
	topupBucket := map[string]*commerceTrendPoint{}
	for _, d := range order {
		topupBucket[d] = &commerceTrendPoint{Date: d}
	}
	for _, o := range topups {
		if !inWindow(o.CreateTime) {
			continue
		}
		resp.Topup.Overview.TotalOrders++
		switch o.Status {
		case "success":
			resp.Topup.Overview.SuccessOrders++
			resp.Topup.Overview.SuccessAmount += o.Money
		case "pending":
			resp.Topup.Overview.PendingOrders++
			resp.Topup.Overview.PendingAmount += o.Money
		case "failed":
			resp.Topup.Overview.FailedOrders++
		default:
			resp.Topup.Overview.OtherOrders++
		}

		provider := o.Provider
		if provider == "" {
			provider = "unknown"
		}
		pa := topupProviderAgg[provider]
		if pa == nil {
			pa = &commerceProviderRow{Provider: provider}
			topupProviderAgg[provider] = pa
		}
		pa.Count++
		if o.Status == "success" {
			pa.SuccessCount++
			pa.SuccessAmount += o.Money
		}

		pt := topupBucket[time.Unix(o.CreateTime, 0).Format("2006-01-02")]
		if pt == nil {
			continue
		}
		pt.Count++
		if o.Status == "success" {
			pt.SuccessCount++
			pt.SuccessAmount += o.Money
		}
	}
	for _, v := range topupProviderAgg {
		resp.Topup.ByProvider = append(resp.Topup.ByProvider, *v)
	}
	sort.Slice(resp.Topup.ByProvider, func(i, j int) bool {
		return resp.Topup.ByProvider[i].Count > resp.Topup.ByProvider[j].Count
	})
	for _, d := range order {
		resp.Topup.Trend = append(resp.Topup.Trend, *topupBucket[d])
	}

	// ---- 按类型汇总（订阅 vs 充值）----
	resp.ByType = append(resp.ByType,
		commerceTypeRow{
			Type:          "subscription",
			TotalOrders:   resp.Overview.TotalOrders,
			SuccessOrders: resp.Overview.SuccessOrders,
			SuccessAmount: resp.Overview.SuccessAmount,
			PendingAmount: resp.Overview.PendingAmount,
		},
		commerceTypeRow{
			Type:          "topup",
			TotalOrders:   resp.Topup.Overview.TotalOrders,
			SuccessOrders: resp.Topup.Overview.SuccessOrders,
			SuccessAmount: resp.Topup.Overview.SuccessAmount,
			PendingAmount: resp.Topup.Overview.PendingAmount,
		},
	)

	common.ApiSuccess(c, resp)
}

// AdminGetCommerceBalanceSummary 返回商品与支付页的「站内剩余额度」汇总：
// 启用中的普通用户钱包余额合计，以及有效订阅尚未用完的额度，两者分开返回。
// 仅统计非管理员（role < RoleAdminUser）且启用、未删除的用户。
func AdminGetCommerceBalanceSummary(c *gin.Context) {
	now := common.GetTimestamp()
	resp := commerceBalanceSummary{GeneratedAt: now}

	var wallet struct {
		WalletQuota int64
		UserCount   int64
	}
	if err := model.DB.Model(&model.User{}).
		Select("COALESCE(SUM(quota), 0) AS wallet_quota, COUNT(*) AS user_count").
		Where("role < ? AND status = ?", common.RoleAdminUser, common.UserStatusEnabled).
		Scan(&wallet).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	resp.WalletQuota = wallet.WalletQuota
	resp.UserCount = wallet.UserCount

	var remaining int64
	if err := model.DB.Table("user_subscriptions").
		Joins("JOIN users ON users.id = user_subscriptions.user_id").
		Where("users.role < ? AND users.status = ? AND users.deleted_at IS NULL", common.RoleAdminUser, common.UserStatusEnabled).
		Where("user_subscriptions.status = ? AND user_subscriptions.end_time > ?", "active", now).
		Where("user_subscriptions.amount_total > 0").
		Select("COALESCE(SUM(CASE WHEN user_subscriptions.amount_total > user_subscriptions.amount_used THEN user_subscriptions.amount_total - user_subscriptions.amount_used ELSE 0 END), 0)").
		Scan(&remaining).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	resp.ActiveSubscriptionRemainingQuota = remaining

	// 剩余额度最多的用户：钱包余额 + 有效订阅剩余额度，口径与上面两项一致。
	subRemaining := model.DB.Table("user_subscriptions").
		Select("user_id, SUM(CASE WHEN amount_total > amount_used THEN amount_total - amount_used ELSE 0 END) AS remaining").
		Where("status = ? AND end_time > ? AND amount_total > 0", "active", now).
		Group("user_id")
	resp.TopHolders = []commerceBalanceHolder{}
	if err := model.DB.Table("users").
		Select("users.id AS user_id, users.username AS username, users.quota AS wallet_quota, "+
			"COALESCE(s.remaining, 0) AS subscription_remaining_quota, "+
			"users.quota + COALESCE(s.remaining, 0) AS total_remaining_quota").
		Joins("LEFT JOIN (?) AS s ON s.user_id = users.id", subRemaining).
		Where("users.role < ? AND users.status = ? AND users.deleted_at IS NULL", common.RoleAdminUser, common.UserStatusEnabled).
		Order("total_remaining_quota DESC, users.id ASC").
		Limit(commerceBalanceTopHoldersLimit).
		Scan(&resp.TopHolders).Error; err != nil {
		common.ApiError(c, err)
		return
	}

	common.ApiSuccess(c, resp)
}
