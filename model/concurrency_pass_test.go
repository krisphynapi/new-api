package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetConcurrencyPassTestState(t *testing.T) {
	t.Helper()
	_ = PurgeSubscriptionPlanCache()
	InvalidateUserSubscriptionCache(0)
	InvalidateConcurrencyPassGroupCache()
	t.Cleanup(func() {
		_ = PurgeSubscriptionPlanCache()
		InvalidateUserSubscriptionCache(0)
		InvalidateConcurrencyPassGroupCache()
	})
}

func createDayPassFixture(t *testing.T, group string, perUnit, maxQty int) (*User, *SubscriptionPlan) {
	t.Helper()
	user := &User{
		Username: "day-pass-" + group,
		Password: "unused-password-hash",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}
	require.NoError(t, DB.Create(user).Error)
	plan := &SubscriptionPlan{
		Title:               "DeepSeek Day Pass",
		PriceAmount:         3,
		Currency:            "USD",
		DurationUnit:        SubscriptionDurationDay,
		DurationValue:       1,
		Enabled:             true,
		PlanType:            SubscriptionPlanTypeConcurrencyDay,
		ConcurrencyGroup:    group,
		ConcurrencyPerUnit:  perUnit,
		MaxQuantityPerOrder: maxQty,
	}
	require.NoError(t, DB.Create(plan).Error)
	require.NoError(t, SetConcurrencyPassPool(group, 100))
	return user, plan
}

func TestConcurrencyDayPassQuantityAndEntitlementAggregation(t *testing.T) {
	truncateTables(t)
	resetConcurrencyPassTestState(t)
	InvalidateUserSubscriptionCache(0)
	InvalidateConcurrencyPassGroupCache()

	user, plan := createDayPassFixture(t, "deepseek-day", 2, 10)
	before := common.GetTimestamp()
	sub1, err := CreateUserSubscriptionFromPlanTx(DB, user.Id, plan, "order", 2)
	require.NoError(t, err)
	assert.Equal(t, 4, sub1.ConcurrencySlots)
	assert.Equal(t, "default", userGroupOf(t, user.Id), "day pass must not change users.group")
	assert.GreaterOrEqual(t, sub1.StartTime, before)
	assert.InDelta(t, int64(24*3600), sub1.EndTime-sub1.StartTime, 2)

	// A second overlapping order adds concurrency slots and extends expiry.
	plan2 := *plan
	plan2.Id = 0
	plan2.Title = "DeepSeek Day Pass 2"
	require.NoError(t, DB.Create(&plan2).Error)
	// Give the second plan a slightly longer duration to verify max expiry aggregation.
	require.NoError(t, DB.Model(&SubscriptionPlan{}).Where("id = ?", plan2.Id).Update("duration_value", 2).Error)
	InvalidateSubscriptionPlanCache(plan2.Id)
	sub2, err := CreateUserSubscriptionFromPlanTx(DB, user.Id, &plan2, "order", 3)
	require.NoError(t, err)
	assert.Equal(t, 6, sub2.ConcurrencySlots)
	InvalidateUserSubscriptionCache(user.Id)

	ent, err := GetUserConcurrencyPassEntitlements(user.Id)
	require.NoError(t, err)
	require.Contains(t, ent, "deepseek-day")
	assert.Equal(t, 10, ent["deepseek-day"].Slots)
	assert.Equal(t, sub2.EndTime, ent["deepseek-day"].ExpiresAt)
	assert.Len(t, ent["deepseek-day"].PassIds, 2)
	assert.True(t, IsConcurrencyPassGroup("deepseek-day"))
	assert.False(t, IsConcurrencyPassGroup("default"))

	// A non-pass subscription does not leak into day-pass entitlements or generic subscription checks.
	regular := &SubscriptionPlan{
		Title:         "Regular",
		PriceAmount:   1,
		DurationUnit:  SubscriptionDurationMonth,
		DurationValue: 1,
		Enabled:       true,
		PlanType:      SubscriptionPlanTypeStandard,
		TotalAmount:   100,
	}
	require.NoError(t, DB.Create(regular).Error)
	_, err = CreateUserSubscriptionFromPlanTx(DB, user.Id, regular, "order")
	require.NoError(t, err)
	InvalidateUserSubscriptionCache(user.Id)
	ent, err = GetUserConcurrencyPassEntitlements(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 10, ent["deepseek-day"].Slots)

	// Expiry removes exactly the expired pass from entitlements.
	require.NoError(t, DB.Model(&UserSubscription{}).Where("id = ?", sub1.Id).Update("end_time", common.GetTimestamp()-1).Error)
	InvalidateUserSubscriptionCache(user.Id)
	ent, err = GetUserConcurrencyPassEntitlements(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 6, ent["deepseek-day"].Slots)
	assert.Equal(t, sub2.EndTime, ent["deepseek-day"].ExpiresAt)
}

func TestConcurrencyDayPassOrderQuantityAndMaxQuantity(t *testing.T) {
	truncateTables(t)
	resetConcurrencyPassTestState(t)
	InvalidateUserSubscriptionCache(0)
	InvalidateConcurrencyPassGroupCache()

	user, plan := createDayPassFixture(t, "deepseek-day-qty", 1, 3)
	_, err := CreateUserSubscriptionFromPlanTx(DB, user.Id, plan, "order", 4)
	require.Error(t, err, "quantity above max_quantity_per_order must be rejected")

	// Balance purchase charges unit price * quantity and records quantity on the order.
	previousQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	defer func() { common.QuotaPerUnit = previousQuotaPerUnit }()
	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Update("quota", int64(20*common.QuotaPerUnit)).Error)
	InvalidateUserSubscriptionCache(user.Id)

	require.NoError(t, PurchaseSubscriptionWithBalance(user.Id, plan.Id, 2))
	var updated User
	require.NoError(t, DB.First(&updated, user.Id).Error)
	assert.EqualValues(t, int64(14*common.QuotaPerUnit), updated.Quota, "2 units at $3 each should deduct $6 worth of quota")

	var order SubscriptionOrder
	require.NoError(t, DB.Where("user_id = ? AND plan_id = ?", user.Id, plan.Id).Order("id desc").First(&order).Error)
	assert.Equal(t, 2, order.Quantity)
	assert.InDelta(t, 6.0, order.Money, 0.0001)

	ent, err := GetUserConcurrencyPassEntitlements(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 2, ent["deepseek-day-qty"].Slots)
}

func TestConcurrencyPassUsageAggregationIsGroupScoped(t *testing.T) {
	truncateTables(t)
	resetConcurrencyPassTestState(t)
	now := common.GetTimestamp()
	logs := []Log{
		{UserId: 77, Type: LogTypeConsume, ModelName: "deepseek-chat", PromptTokens: 100, CompletionTokens: 50, Group: "deepseek-day", CreatedAt: now - 10},
		{UserId: 77, Type: LogTypeConsume, ModelName: "deepseek-chat", PromptTokens: 20, CompletionTokens: 30, Group: "deepseek-day", CreatedAt: now - 5},
		{UserId: 77, Type: LogTypeConsume, ModelName: "deepseek-reasoner", PromptTokens: 10, CompletionTokens: 5, Group: "deepseek-day", CreatedAt: now - 4},
		{UserId: 77, Type: LogTypeConsume, ModelName: "gpt-4o", PromptTokens: 999, CompletionTokens: 999, Group: "default", CreatedAt: now - 4},
		{UserId: 78, Type: LogTypeConsume, ModelName: "deepseek-chat", PromptTokens: 999, CompletionTokens: 999, Group: "deepseek-day", CreatedAt: now - 4},
	}
	for i := range logs {
		require.NoError(t, LOG_DB.Create(&logs[i]).Error)
	}
	usage, err := GetConcurrencyPassUsage(77, "deepseek-day", now-60)
	require.NoError(t, err)
	assert.EqualValues(t, 130, usage.PromptTokens)
	assert.EqualValues(t, 85, usage.CompletionTokens)
	assert.EqualValues(t, 215, usage.TotalTokens)
	assert.EqualValues(t, 3, usage.Requests)
	require.Len(t, usage.Models, 2)
	assert.Equal(t, "deepseek-chat", usage.Models[0].ModelName)
	assert.EqualValues(t, 200, usage.Models[0].TotalTokens)
	assert.EqualValues(t, 2, usage.Models[0].Requests)
}

func userGroupOf(t *testing.T, userId int) string {
	t.Helper()
	var user User
	require.NoError(t, DB.Select("group").First(&user, userId).Error)
	return user.Group
}

func TestConcurrencyPassPoolReservationsAndCompletion(t *testing.T) {
	truncateTables(t)
	resetConcurrencyPassTestState(t)
	InvalidateUserSubscriptionCache(0)
	InvalidateConcurrencyPassGroupCache()

	user, plan := createDayPassFixture(t, "pool-guard", 1, 10)
	require.NoError(t, SetConcurrencyPassPool("pool-guard", 5))

	snap, err := GetConcurrencyPassPoolSnapshot("pool-guard")
	require.NoError(t, err)
	assert.True(t, snap.Configured)
	assert.Equal(t, 5, snap.PoolSize)
	assert.Equal(t, 0, snap.ActiveSlots)
	assert.Equal(t, 0, snap.PendingSlots)
	assert.Equal(t, 5, snap.RemainingSlots)

	order1 := &SubscriptionOrder{
		UserId: user.Id, PlanId: plan.Id, Quantity: 3, Money: 9,
		TradeNo: "POOL-TEST-1", PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay,
		Status: common.TopUpStatusPending, CreateTime: common.GetTimestamp(),
	}
	require.NoError(t, CreateSubscriptionOrderWithPoolGuard(order1, plan))
	snap, err = GetConcurrencyPassPoolSnapshot("pool-guard")
	require.NoError(t, err)
	assert.Equal(t, 3, snap.PendingSlots)
	assert.Equal(t, 2, snap.RemainingSlots)

	// Requesting more than the remaining pool must be rejected before an order exists.
	overOrder := &SubscriptionOrder{
		UserId: user.Id, PlanId: plan.Id, Quantity: 3, Money: 9,
		TradeNo: "POOL-TEST-OVER", PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay,
		Status: common.TopUpStatusPending, CreateTime: common.GetTimestamp(),
	}
	err = CreateSubscriptionOrderWithPoolGuard(overOrder, plan)
	require.ErrorIs(t, err, ErrConcurrencyPassPoolExhausted)
	var count int64
	require.NoError(t, DB.Model(&SubscriptionOrder{}).Where("trade_no = ?", "POOL-TEST-OVER").Count(&count).Error)
	assert.Zero(t, count)

	order2 := &SubscriptionOrder{
		UserId: user.Id, PlanId: plan.Id, Quantity: 2, Money: 6,
		TradeNo: "POOL-TEST-2", PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay,
		Status: common.TopUpStatusPending, CreateTime: common.GetTimestamp(),
	}
	require.NoError(t, CreateSubscriptionOrderWithPoolGuard(order2, plan))
	snap, err = GetConcurrencyPassPoolSnapshot("pool-guard")
	require.NoError(t, err)
	assert.Equal(t, 5, snap.PendingSlots)
	assert.Equal(t, 0, snap.RemainingSlots)

	// Completing an order converts its reservation into active slots without double-counting.
	require.NoError(t, CompleteSubscriptionOrder("POOL-TEST-1", "{}", PaymentProviderEpay, "alipay"))
	snap, err = GetConcurrencyPassPoolSnapshot("pool-guard")
	require.NoError(t, err)
	assert.Equal(t, 3, snap.ActiveSlots)
	assert.Equal(t, 2, snap.PendingSlots)
	assert.Equal(t, 5, snap.CommittedSlots)
	assert.Equal(t, 0, snap.RemainingSlots)

	// Shrinking below committed capacity is rejected; expanding works.
	err = SetConcurrencyPassPool("pool-guard", 4)
	require.Error(t, err)
	require.NoError(t, SetConcurrencyPassPool("pool-guard", 6))
	snap, err = GetConcurrencyPassPoolSnapshot("pool-guard")
	require.NoError(t, err)
	assert.Equal(t, 6, snap.PoolSize)
	assert.Equal(t, 1, snap.RemainingSlots)

	// Balance purchase respects the remaining pool too.
	previousQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	defer func() { common.QuotaPerUnit = previousQuotaPerUnit }()
	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Update("quota", int64(10*common.QuotaPerUnit)).Error)
	require.NoError(t, PurchaseSubscriptionWithBalance(user.Id, plan.Id, 1))
	_, err = GetUserConcurrencyPassEntitlements(user.Id)
	require.NoError(t, err)
	err = PurchaseSubscriptionWithBalance(user.Id, plan.Id, 1)
	require.ErrorIs(t, err, ErrConcurrencyPassPoolExhausted)
}

func TestConcurrencyPassPoolNotConfiguredRejectsPurchase(t *testing.T) {
	truncateTables(t)
	resetConcurrencyPassTestState(t)
	InvalidateUserSubscriptionCache(0)
	InvalidateConcurrencyPassGroupCache()
	user, plan := createDayPassFixture(t, "no-pool", 1, 3)
	require.NoError(t, DB.Where("pool_group = ?", "no-pool").Delete(&ConcurrencyPassPool{}).Error)

	previousQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	defer func() { common.QuotaPerUnit = previousQuotaPerUnit }()
	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Update("quota", int64(10*common.QuotaPerUnit)).Error)
	err := PurchaseSubscriptionWithBalance(user.Id, plan.Id, 1)
	require.ErrorIs(t, err, ErrConcurrencyPassPoolNotConfigured)
}

// 日卡订阅的 amount_total 恒为 0（日卡不限 token 但只限并发，仅专属分组可用）。
// 这里锁定它绝不会被普通订阅路径当成“0 = 不限额度”的无限额度订阅。
func TestConcurrencyDayPassNeverGrantsUnlimitedGenericQuota(t *testing.T) {
	truncateTables(t)
	resetConcurrencyPassTestState(t)

	user, plan := createDayPassFixture(t, "deepseek-day-guard", 1, 5)
	noOverflow := false
	plan.AllowWalletOverflow = &noOverflow
	require.NoError(t, DB.Save(plan).Error)
	sub, err := CreateUserSubscriptionFromPlanTx(DB, user.Id, plan, "order")
	require.NoError(t, err)
	require.Equal(t, int64(0), sub.AmountTotal, "day pass quota snapshot must be 0 (billing is concurrency-only)")
	InvalidateUserSubscriptionCache(user.Id)

	hasRegular, err := HasActiveUserSubscription(user.Id)
	require.NoError(t, err)
	assert.False(t, hasRegular, "a day pass must not count as a generic active subscription")

	require.NoError(t, DB.AutoMigrate(&SubscriptionPreConsumeRecord{}))
	_, err = PreConsumeUserSubscription("daypass-generic-guard", user.Id, "gpt-4o", 0, 100)
	require.Error(t, err, "day pass must never be usable as unlimited generic subscription quota")
	assert.Contains(t, err.Error(), "no active subscription")

	// A day-pass subscription must not block wallet fallback on other groups either.
	allowOverflow, err := UserActiveSubscriptionsAllowWalletOverflow(user.Id)
	require.NoError(t, err)
	assert.True(t, allowOverflow)
}
