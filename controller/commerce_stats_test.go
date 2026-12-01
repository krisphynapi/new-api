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
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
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
