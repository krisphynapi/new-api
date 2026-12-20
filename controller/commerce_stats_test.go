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
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupCommerceStatsTest(t *testing.T) {
	t.Helper()
	previousDB := model.DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(
		&model.SubscriptionPlan{},
		&model.SubscriptionOrder{},
		&model.UserSubscription{},
		&model.Redemption{},
		&model.TopUp{},
		&model.CommerceReceipt{},
		&model.User{},
	))
	model.DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
}

func callCommerceStats(t *testing.T, rangeDays string) commerceStatsResponse {
	t.Helper()
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest("GET", "/api/subscription/admin/commerce-stats?range="+rangeDays, nil)
	AdminGetCommerceStats(context)
	require.Equal(t, 200, recorder.Code)

	var payload struct {
		Success bool                  `json:"success"`
		Data    commerceStatsResponse `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &payload))
	require.True(t, payload.Success)
	return payload.Data
}

func callCommerceBalanceSummary(t *testing.T) commerceBalanceSummary {
	t.Helper()
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest("GET", "/api/subscription/admin/balance-summary", nil)
	AdminGetCommerceBalanceSummary(context)
	require.Equal(t, 200, recorder.Code)

	var payload struct {
		Success bool                   `json:"success"`
		Data    commerceBalanceSummary `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &payload))
	require.True(t, payload.Success)
	return payload.Data
}

func TestCommerceBalanceSummarySeparatesWalletAndSubscriptionQuota(t *testing.T) {
	setupCommerceStatsTest(t)
	now := common.GetTimestamp()

	users := []model.User{
		{Username: "enabled-user", Password: "password123", AffCode: "aff-enabled", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 100},
		{Username: "disabled-user", Password: "password123", AffCode: "aff-disabled", Role: common.RoleCommonUser, Status: common.UserStatusDisabled, Group: "default", Quota: 900},
		{Username: "admin-user", Password: "password123", AffCode: "aff-admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Group: "default", Quota: 5000},
		{Username: "root-user", Password: "password123", AffCode: "aff-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", Quota: 7000},
		{Username: "sub-user", Password: "password123", AffCode: "aff-sub", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 200},
	}
	for i := range users {
		require.NoError(t, model.DB.Create(&users[i]).Error)
	}
	require.NoError(t, model.DB.Create(&model.SubscriptionPlan{Id: 1, Title: "Pro"}).Error)

	subs := []model.UserSubscription{
		{UserId: users[0].Id, PlanId: 1, Status: "active", EndTime: now + 3600, AmountTotal: 500, AmountUsed: 120},
		{UserId: users[0].Id, PlanId: 1, Status: "active", EndTime: now + 3600, AmountTotal: 300, AmountUsed: 400},
		{UserId: users[0].Id, PlanId: 1, Status: "active", EndTime: now - 3600, AmountTotal: 900, AmountUsed: 0},
		{UserId: users[0].Id, PlanId: 1, Status: "cancelled", EndTime: now + 3600, AmountTotal: 900, AmountUsed: 0},
		{UserId: users[1].Id, PlanId: 1, Status: "active", EndTime: now + 3600, AmountTotal: 1000, AmountUsed: 0},
		{UserId: users[2].Id, PlanId: 1, Status: "active", EndTime: now + 3600, AmountTotal: 2000, AmountUsed: 0},
		{UserId: users[4].Id, PlanId: 1, Status: "active", EndTime: now + 3600, AmountTotal: 600, AmountUsed: 100},
	}
	for i := range subs {
		require.NoError(t, model.DB.Create(&subs[i]).Error)
	}

	summary := callCommerceBalanceSummary(t)
	assert.Equal(t, int64(300), summary.WalletQuota)
	assert.Equal(t, int64(2), summary.UserCount)
	assert.Equal(t, int64(880), summary.ActiveSubscriptionRemainingQuota)
	assert.NotZero(t, summary.GeneratedAt)
	require.Len(t, summary.TopHolders, 2)
	assert.Equal(t, users[4].Id, summary.TopHolders[0].UserId)
	assert.Equal(t, "sub-user", summary.TopHolders[0].Username)
	assert.Equal(t, int64(200), summary.TopHolders[0].WalletQuota)
	assert.Equal(t, int64(500), summary.TopHolders[0].SubscriptionRemainingQuota)
	assert.Equal(t, int64(700), summary.TopHolders[0].TotalRemainingQuota)
	assert.Equal(t, users[0].Id, summary.TopHolders[1].UserId)
	assert.Equal(t, int64(480), summary.TopHolders[1].TotalRemainingQuota)
}

// spec 289：商品与支付统计聚合口径。
func TestCommerceStatsAggregation(t *testing.T) {
	setupCommerceStatsTest(t)

	require.NoError(t, model.DB.Create(&model.SubscriptionPlan{Id: 1, Title: "Pro"}).Error)
	now := common.GetTimestamp()
	orders := []model.SubscriptionOrder{
		{UserId: 1, PlanId: 1, Money: 10, TradeNo: "t1", Status: "success", PaymentProvider: "stripe", CreateTime: now},
		{UserId: 2, PlanId: 1, Money: 20, TradeNo: "t2", Status: "success", PaymentProvider: "stripe", CreateTime: now},
		{UserId: 3, PlanId: 1, Money: 5, TradeNo: "t3", Status: "pending", PaymentProvider: "epay", CreateTime: now},
		{UserId: 4, PlanId: 1, Money: 7, TradeNo: "t4", Status: "failed", PaymentProvider: "epay", CreateTime: now},
	}
	for i := range orders {
		require.NoError(t, model.DB.Create(&orders[i]).Error)
	}

	// 兑换码：1 未使用、1 已用、1 禁用
	require.NoError(t, model.DB.Create(&model.Redemption{Key: "k1", Status: common.RedemptionCodeStatusEnabled, Quota: 100}).Error)
	require.NoError(t, model.DB.Create(&model.Redemption{Key: "k2", Status: common.RedemptionCodeStatusUsed, Quota: 200}).Error)
	require.NoError(t, model.DB.Create(&model.Redemption{Key: "k3", Status: common.RedemptionCodeStatusDisabled, Quota: 300}).Error)

	// 两个有效订阅 + 一个已过期
	require.NoError(t, model.DB.Create(&model.UserSubscription{UserId: 1, PlanId: 1, Status: "active", EndTime: now + 3600}).Error)
	require.NoError(t, model.DB.Create(&model.UserSubscription{UserId: 2, PlanId: 1, Status: "active", EndTime: now + 3600}).Error)
	require.NoError(t, model.DB.Create(&model.UserSubscription{UserId: 3, PlanId: 1, Status: "active", EndTime: now - 3600}).Error)

	stats := callCommerceStats(t, "30")

	assert.Equal(t, int64(4), stats.Overview.TotalOrders)
	assert.Equal(t, int64(2), stats.Overview.SuccessOrders)
	assert.Equal(t, int64(1), stats.Overview.PendingOrders)
	assert.Equal(t, int64(1), stats.Overview.FailedOrders)
	assert.InDelta(t, 30, stats.Overview.SuccessAmount, 0.0001)
	assert.InDelta(t, 5, stats.Overview.PendingAmount, 0.0001)

	// 支付方式：stripe 2 笔成功共 30；epay 2 笔但 0 成功
	providers := map[string]commerceProviderRow{}
	for _, row := range stats.ByProvider {
		providers[row.Provider] = row
	}
	assert.Equal(t, int64(2), providers["stripe"].Count)
	assert.Equal(t, int64(2), providers["stripe"].SuccessCount)
	assert.InDelta(t, 30, providers["stripe"].SuccessAmount, 0.0001)
	assert.Equal(t, int64(2), providers["epay"].Count)
	assert.Equal(t, int64(0), providers["epay"].SuccessCount)

	// 兑换码
	assert.Equal(t, int64(3), stats.Redemption.Total)
	assert.Equal(t, int64(1), stats.Redemption.Enabled)
	assert.Equal(t, int64(1), stats.Redemption.Used)
	assert.Equal(t, int64(1), stats.Redemption.Disabled)
	assert.Equal(t, int64(200), stats.Redemption.RedeemedQuota)
	assert.InDelta(t, 1.0/3.0, stats.Redemption.UsageRate, 0.0001)

	// 有效订阅只算 active 且未过期
	assert.Equal(t, int64(2), stats.Subscription.ActiveTotal)

	// 趋势窗口内应能统计到今天创建的订单
	require.Len(t, stats.Trend, 30)

	// ---- 钱包充值（top_ups）独立统计 ----
	topups := []model.TopUp{
		{UserId: 1, Money: 100, TradeNo: "tp1", Status: "success", PaymentProvider: "stripe", CreateTime: now},
		{UserId: 2, Money: 50, TradeNo: "tp2", Status: "success", PaymentProvider: "stripe", CreateTime: now},
		{UserId: 3, Money: 30, TradeNo: "tp3", Status: "pending", PaymentProvider: "epay", CreateTime: now},
		{UserId: 4, Money: 20, TradeNo: "tp4", Status: "failed", PaymentProvider: "epay", CreateTime: now},
	}
	for i := range topups {
		require.NoError(t, model.DB.Create(&topups[i]).Error)
	}

	stats2 := callCommerceStats(t, "30")
	assert.Equal(t, int64(4), stats2.Topup.Overview.TotalOrders)
	assert.Equal(t, int64(2), stats2.Topup.Overview.SuccessOrders)
	assert.InDelta(t, 150, stats2.Topup.Overview.SuccessAmount, 0.0001)
	assert.InDelta(t, 30, stats2.Topup.Overview.PendingAmount, 0.0001)
	tp := map[string]commerceProviderRow{}
	for _, row := range stats2.Topup.ByProvider {
		tp[row.Provider] = row
	}
	assert.Equal(t, int64(2), tp["stripe"].SuccessCount)
	assert.InDelta(t, 150, tp["stripe"].SuccessAmount, 0.0001)
	require.Len(t, stats2.Topup.Trend, 30)

	// 订阅订单统计不应被充值混入
	assert.Equal(t, int64(4), stats2.Overview.TotalOrders)
	require.NoError(t, model.DB.Create(&model.TopUp{UserId: 1, Money: 10, TradeNo: "t1", Status: "success", CreateTime: now}).Error)
	require.NoError(t, model.DB.Create(&model.SubscriptionOrder{UserId: 1, Money: 8, TradeNo: "wallet1", PaymentProvider: "balance", Status: "success", CreateTime: now}).Error)
	external := callCommerceStats(t, "30")
	assert.Equal(t, 30.0, external.Overview.SuccessAmount)
	assert.Equal(t, 150.0, external.Topup.Overview.SuccessAmount)
}

// spec 293：自定义时间区间过滤 + 按类型（订阅/充值）分类。
func TestCommerceStatsCustomRangeAndType(t *testing.T) {
	setupCommerceStatsTest(t)

	require.NoError(t, model.DB.Create(&model.SubscriptionPlan{Id: 1, Title: "Pro"}).Error)
	now := common.GetTimestamp()
	old := now - 40*24*3600 // 40 天前，落在 30 天窗口外
	recent := now - 2*24*3600

	require.NoError(t, model.DB.Create(&model.SubscriptionOrder{UserId: 1, PlanId: 1, Money: 10, TradeNo: "s1", Status: "success", PaymentProvider: "stripe", CreateTime: recent}).Error)
	require.NoError(t, model.DB.Create(&model.SubscriptionOrder{UserId: 1, PlanId: 1, Money: 99, TradeNo: "s2", Status: "success", PaymentProvider: "stripe", CreateTime: old}).Error)
	require.NoError(t, model.DB.Create(&model.TopUp{UserId: 2, Money: 5, TradeNo: "p1", Status: "success", PaymentProvider: "epay", CreateTime: recent}).Error)

	// 默认 30 天：只算 recent，含 old 会被排除
	stats := callCommerceStats(t, "30")
	assert.Equal(t, int64(1), stats.Overview.SuccessOrders)       // 只有 10
	assert.InDelta(t, 10, stats.Overview.SuccessAmount, 0.0001)   // 不含 99
	assert.Equal(t, int64(1), stats.Topup.Overview.SuccessOrders) // 充值 5

	// by_type 固定两条：subscription + topup
	require.Len(t, stats.ByType, 2)
	byType := map[string]commerceTypeRow{}
	for _, r := range stats.ByType {
		byType[r.Type] = r
	}
	assert.InDelta(t, 10, byType["subscription"].SuccessAmount, 0.0001)
	assert.InDelta(t, 5, byType["topup"].SuccessAmount, 0.0001)

	// 自定义区间覆盖 60 天前至今：应把 old 的 99 也算进来
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest("GET", "/api/subscription/admin/commerce-stats?start="+strconv.FormatInt(now-60*24*3600, 10)+"&end="+strconv.FormatInt(now, 10), nil)
	AdminGetCommerceStats(context)
	var payload struct {
		Success bool                  `json:"success"`
		Data    commerceStatsResponse `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &payload))
	assert.Equal(t, int64(2), payload.Data.Overview.SuccessOrders)
	assert.InDelta(t, 109, payload.Data.Overview.SuccessAmount, 0.0001)
}

func TestCommerceMonthlyLedger(t *testing.T) {
	setupCommerceStatsTest(t)
	db := model.DB
	var version string
	require.NoError(t, db.Raw("SELECT sqlite_version()").Scan(&version).Error)
	t.Logf("SQLite %s", version)
	require.NoError(t, db.AutoMigrate(&model.LedgerOpening{}, &model.LedgerEntry{}, &model.LedgerPeriod{}))
	start := time.Date(2025, 2, 15, 0, 0, 0, 0, model.LedgerZone).Unix()
	archiveAt := time.Date(2025, 1, 31, 23, 59, 0, 0, model.LedgerZone).Unix()
	require.NoError(t, db.Create(&model.LedgerOpening{ID: 1, OpenedAt: start - 60}).Error)
	require.NoError(t, model.EnsureLedgerOpening(db))
	require.NoError(t, model.EnsureLedgerPeriod(db))
	var img bytes.Buffer
	require.NoError(t, png.Encode(&img, image.NewRGBA(image.Rect(0, 0, 2, 2))))
	require.NoError(t, db.Create(&model.CommerceReceipt{Submission: uuid.NewString(), AmountFen: 500, Method: "wechat", ReceivedAt: archiveAt, HasImage: true, Image: img.Bytes()}).Error)
	for i, order := range []model.TopUp{
		{Money: 9.99, CompleteTime: archiveAt + 1}, {Money: 0.01, CompleteTime: start - 1}, {Money: 12.34, CompleteTime: start}, {Money: 90, CompleteTime: start, PaymentProvider: "stripe"}, {Money: 10, CompleteTime: start, Status: "pending"}, {Money: 100, CompleteTime: start},
	} {
		order.TradeNo = strconv.Itoa(i + 1)
		if order.Status == "" {
			order.Status = "success"
		}
		if order.PaymentProvider == "" {
			order.PaymentProvider = "epay"
		}
		order.CreateTime = start - 3600
		require.NoError(t, db.Create(&order).Error)
	}
	require.NoError(t, db.Create(&model.SubscriptionOrder{TradeNo: "6", UserId: 1, PlanId: 1}).Error)
	read := func(filter string, selected ...int) ledgerResponse {
		t.Helper()
		w := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(w)
		periodID := 1
		if len(selected) > 0 {
			periodID = selected[0]
		}
		path := "/?period_id=" + strconv.Itoa(periodID) + "&filter=" + filter
		if filter == "archive" {
			path = "/?month=2025-01&filter=archive"
		}
		ctx.Request = httptest.NewRequest("GET", path, nil)
		AdminLedger(ctx)
		var payload struct {
			Success bool
			Data    ledgerResponse
		}
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &payload))
		require.True(t, payload.Success, w.Body.String())
		return payload.Data
	}
	write := func(input gin.H, ok bool) int {
		t.Helper()
		b, err := common.Marshal(input)
		require.NoError(t, err)
		w := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(w)
		ctx.Set("id", 12)
		ctx.Request = httptest.NewRequest("POST", "/", bytes.NewReader(b))
		AdminSaveLedger(ctx)
		var response struct {
			Success bool
			Data    int
		}
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
		require.Equal(t, ok, response.Success, w.Body.String())
		return response.Data
	}
	archived := read("archive")
	assert.False(t, archived.CanWrite)
	assert.Equal(t, ledgerTotals{Private: 500, Epay: 999}, archived.Totals)
	assert.Equal(t, ledgerTotals{Epay: 1235}, read("all").Totals)
	legacyCostAt := time.Date(2025, 2, 1, 0, 0, 0, 0, model.LedgerZone).Unix()
	legacyCost := gin.H{"kind": "cost", "occurred_at": legacyCostAt, "amount_fen": 5000, "server_fen": 100, "submission": uuid.NewString()}
	legacyCostID := write(legacyCost, true)
	legacyCost["id"] = legacyCostID
	legacyCost["submission"] = uuid.NewString()
	legacyCost["amount_fen"] = 700
	legacyCost["server_fen"] = 80
	write(legacyCost, true)
	assert.Equal(t, ledgerTotals{Epay: 1235, Upstream: 700, Server: 80, Settled: 1}, read("all").Totals)
	input := gin.H{"kind": "wechat", "amount_fen": 1234, "occurred_at": start, "image": img.Bytes(), "note": "private", "submission": uuid.NewString()}
	for k, v := range (gin.H{"kind": "epay", "amount_fen": -1, "occurred_at": start - 40*86400, "image": []byte("<svg/>")}) {
		orig := input[k]
		input[k] = v
		write(input, false)
		input[k] = orig
	}
	id := write(input, true)
	assert.Equal(t, id, write(input, true))
	assert.Equal(t, ledgerTotals{Epay: 1235, Private: 1234, Upstream: 700, Server: 80, Settled: 1}, read("all").Totals)
	input["amount_fen"] = 1200
	write(input, false)
	input["submission"] = uuid.NewString()
	input["id"] = id
	delete(input, "image")
	edited := write(input, true)
	input["submission"] = uuid.NewString()
	write(input, false)
	assert.Equal(t, int64(1200), read("all").Totals.Private)
	for _, tc := range []struct {
		handler gin.HandlerFunc
		id      int
	}{{AdminLedgerImage, edited}, {AdminReceiptImage, 1}} {
		w := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(w)
		ctx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(tc.id)}}
		tc.handler(ctx)
		assert.Equal(t, img.Bytes(), w.Body.Bytes())
		assert.Equal(t, "private, no-store", w.Header().Get("Cache-Control"))
	}
	write(gin.H{"id": edited, "void": true, "submission": uuid.NewString()}, true)
	assert.Zero(t, read("all").Totals.Private)
	require.Len(t, read("void").Items, 1)
	upstream := gin.H{"kind": "upstream", "occurred_at": start, "amount_fen": 5000, "submission": uuid.NewString()}
	upstreamID := write(upstream, true)
	upstream["submission"] = uuid.NewString()
	write(upstream, true)
	upstream["id"] = upstreamID
	upstream["amount_fen"] = 300
	upstream["submission"] = uuid.NewString()
	write(upstream, true)
	write(gin.H{"kind": "fee", "occurred_at": start, "amount_fen": 20, "submission": uuid.NewString()}, true)
	assert.Equal(t, ledgerTotals{Epay: 1235, Adjustments: 20, Upstream: 6000, Server: 80, Settled: 3}, read("all").Totals)
	assert.Len(t, read("expense").Items, 4)
	assert.Equal(t, archived.Totals, read("archive").Totals)
	for _, kind := range []string{"alipay", "wechat", "refund", "fee", "upstream", "server", "promotion", "other_expense"} {
		write(gin.H{"kind": kind, "occurred_at": start - 61, "amount_fen": 10, "submission": uuid.NewString()}, false)
	}
	first := write(gin.H{"kind": "wechat", "occurred_at": start - 60, "amount_fen": 25, "submission": uuid.NewString()}, true)
	write(gin.H{"id": first, "kind": "wechat", "occurred_at": start - 61, "amount_fen": 25, "submission": uuid.NewString()}, false)
	write(gin.H{"kind": "server", "occurred_at": start, "amount_fen": 100, "submission": uuid.NewString()}, true)
	assert.Equal(t, ledgerTotals{Private: 25, Epay: 1235, Upstream: 6000, Server: 180, Adjustments: 20, Settled: 3}, read("all").Totals)
	closeSubmission := uuid.NewString()
	closeInput, err := common.Marshal(gin.H{"submission": closeSubmission, "note": "mid-cycle close"})
	require.NoError(t, err)
	closePeriod := func() bool {
		t.Helper()
		w := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(w)
		ctx.Set("id", 12)
		ctx.Request = httptest.NewRequest("POST", "/", bytes.NewReader(closeInput))
		AdminCloseLedger(ctx)
		var payload struct{ Success bool }
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &payload))
		return payload.Success
	}
	assert.True(t, closePeriod())
	assert.True(t, closePeriod(), "retrying the same close request must be idempotent")
	closed := read("all")
	assert.True(t, closed.Closed)
	assert.Equal(t, "mid-cycle close", closed.CloseNote)
	assert.Equal(t, ledgerTotals{Private: 25, Epay: 1235, Upstream: 6000, Server: 180, Adjustments: 20, Settled: 3}, closed.Totals)
	current := read("all", 0)
	assert.Equal(t, 2, current.PeriodID)
	assert.Zero(t, current.Totals)
	assert.False(t, closed.CanWrite)
	var hasEpayEntry bool
	for _, item := range closed.Items {
		hasEpayEntry = hasEpayEntry || item.Kind == "epay"
	}
	assert.True(t, hasEpayEntry, "closing a period persists its automatic top-up entries")
	var count int64
	require.NoError(t, db.Model(&model.CommerceReceipt{}).Count(&count).Error)
	assert.Equal(t, int64(1), count)
}
