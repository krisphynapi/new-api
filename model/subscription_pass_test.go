package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupPassTestDB(t *testing.T) {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&SubscriptionPlan{}, &UserSubscription{}))
	DB = database
	_ = PurgeSubscriptionPlanCache()
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	InitColumnNamesForTest()
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
		InvalidateUserPassPriority(0)
		_ = PurgeSubscriptionPlanCache()
	})
}

func TestPriorityPassGrantsPriorityAndUnlimitedQuota(t *testing.T) {
	setupPassTestDB(t)
	now := common.GetTimestamp()

	enabled := true
	passPlan := &SubscriptionPlan{
		Title:           "优先通行证",
		PlanType:        SubscriptionPlanTypePriorityPass,
		PriorityEnabled: &enabled,
		PriorityValue:   300,
		Enabled:         true,
	}
	require.NoError(t, DB.Create(passPlan).Error)

	quotaPlan := &SubscriptionPlan{
		Title:       "按量套餐",
		PlanType:    SubscriptionPlanTypeStandard,
		TotalAmount: 1000,
		Enabled:     true,
	}
	require.NoError(t, DB.Create(quotaPlan).Error)

	userID := 4242
	require.NoError(t, DB.Create(&UserSubscription{
		UserId: userID, PlanId: passPlan.Id, Status: "active",
		StartTime: now - 10, EndTime: now + 3600, Source: "order",
	}).Error)

	// 通行证生效：有排队优先级（spec 227：不再按数值分级，只要生效即为最高优先）
	assert.Equal(t, 1, GetUserPassPriority(userID))
	// spec 238：额度口径与普通订阅一致 —— 额度 0 表示不限额度，通行证也是额度来源。
	hasQuotaSub, err := HasActiveUserSubscription(userID)
	require.NoError(t, err)
	assert.True(t, hasQuotaSub, "pass plan is a quota source like any other plan")

	// 再买按量套餐：这时才算有额度订阅，通行证优先级保持不变
	require.NoError(t, DB.Create(&UserSubscription{
		UserId: userID, PlanId: quotaPlan.Id, Status: "active",
		StartTime: now - 10, EndTime: now + 3600, Source: "order",
	}).Error)
	hasQuotaSub, err = HasActiveUserSubscription(userID)
	require.NoError(t, err)
	assert.True(t, hasQuotaSub)
	assert.Equal(t, 1, GetUserPassPriority(userID))
}

func TestPriorityPassToggleOffGrantsNothing(t *testing.T) {
	setupPassTestDB(t)
	now := common.GetTimestamp()
	disabled := false
	plan := &SubscriptionPlan{
		Title:           "关闭优先的通行证",
		PlanType:        SubscriptionPlanTypePriorityPass,
		PriorityEnabled: &disabled,
		PriorityValue:   500,
	}
	require.NoError(t, DB.Create(plan).Error)
	require.NoError(t, DB.Create(&UserSubscription{
		UserId: 777, PlanId: plan.Id, Status: "active",
		StartTime: now - 10, EndTime: now + 3600,
	}).Error)

	assert.Equal(t, 0, GetUserPassPriority(777))
}

func TestMarkLogsPriorityPassUsesRequestTime(t *testing.T) {
	setupPassTestDB(t)
	now := common.GetTimestamp()

	enabled := true
	passPlan := &SubscriptionPlan{
		Title:           "优先通行证",
		PlanType:        SubscriptionPlanTypePriorityPass,
		PriorityEnabled: &enabled,
		Enabled:         true,
	}
	require.NoError(t, DB.Create(passPlan).Error)

	passUser := 9001
	plainUser := 9002
	require.NoError(t, DB.Create(&UserSubscription{
		UserId: passUser, PlanId: passPlan.Id, Status: "active",
		StartTime: now - 600, EndTime: now - 300, Source: "order",
	}).Error)

	logs := []*Log{
		{UserId: passUser, CreatedAt: now - 400}, // 通行证生效期间
		{UserId: passUser, CreatedAt: now},       // 已过期
		{UserId: plainUser, CreatedAt: now - 400},
	}
	MarkLogsPriorityPass(logs)

	assert.True(t, logs[0].IsPriorityPass, "log inside pass window should be marked")
	assert.False(t, logs[1].IsPriorityPass, "log after pass expiry should not be marked")
	assert.False(t, logs[2].IsPriorityPass, "user without pass should not be marked")
}

func TestMarkLogsPriorityPassSkipsCancelledSubscription(t *testing.T) {
	setupPassTestDB(t)
	now := common.GetTimestamp()

	enabled := true
	passPlan := &SubscriptionPlan{
		Title:           "优先通行证",
		PlanType:        SubscriptionPlanTypePriorityPass,
		PriorityEnabled: &enabled,
		Enabled:         true,
	}
	require.NoError(t, DB.Create(passPlan).Error)
	require.NoError(t, DB.Create(&UserSubscription{
		UserId: 9100, PlanId: passPlan.Id, Status: "cancelled",
		StartTime: now - 600, EndTime: now + 600,
	}).Error)

	logs := []*Log{{UserId: 9100, CreatedAt: now}}
	MarkLogsPriorityPass(logs)
	assert.False(t, logs[0].IsPriorityPass, "cancelled pass must not mark logs")
}

// spec 238：通行证可以配置任意额度（哪怕 0.01 这种小数），额度按普通订阅口径生效。
func TestPriorityPassSupportsSmallQuotaLimit(t *testing.T) {
	setupPassTestDB(t)
	now := common.GetTimestamp()

	enabled := true
	passPlan := &SubscriptionPlan{
		Title:           "带额度的小额通行证",
		PlanType:        SubscriptionPlanTypePriorityPass,
		PriorityEnabled: &enabled,
		TotalAmount:     1, // 最小额度单位
		Enabled:         true,
	}
	require.NoError(t, DB.Create(passPlan).Error)

	userID := 5150
	require.NoError(t, DB.Create(&UserSubscription{
		UserId: userID, PlanId: passPlan.Id, Status: "active",
		StartTime: now - 10, EndTime: now + 3600, Source: "order",
	}).Error)

	// 有排队优先
	assert.Equal(t, 1, GetUserPassPriority(userID))
	// 同时是额度来源，且额度上限就是配置的小额
	hasQuotaSub, err := HasActiveUserSubscription(userID)
	require.NoError(t, err)
	assert.True(t, hasQuotaSub)
}

// 通行证额度为 0 时是「不限额度」，与普通套餐一致（不会因为额度耗尽而被跳过）。
func TestPriorityPassWithZeroQuotaIsUnlimited(t *testing.T) {
	setupPassTestDB(t)
	now := common.GetTimestamp()

	enabled := true
	passPlan := &SubscriptionPlan{
		Title:           "不限额度通行证",
		PlanType:        SubscriptionPlanTypePriorityPass,
		PriorityEnabled: &enabled,
		TotalAmount:     0,
		Enabled:         true,
	}
	require.NoError(t, DB.Create(passPlan).Error)

	userID := 5151
	require.NoError(t, DB.Create(&UserSubscription{
		UserId: userID, PlanId: passPlan.Id, Status: "active",
		StartTime: now - 10, EndTime: now + 3600, Source: "order",
	}).Error)

	hasQuotaSub, err := HasActiveUserSubscription(userID)
	require.NoError(t, err)
	assert.True(t, hasQuotaSub, "zero quota means unlimited, not 'no quota'")
}

func TestActiveSubscriptionCacheInvalidatesOnMutation(t *testing.T) {
	setupPassTestDB(t)
	now := common.GetTimestamp()
	userID := 6201

	meteredPlan := &SubscriptionPlan{
		Title:           "按量计费套餐",
		PlanType:        SubscriptionPlanTypeMeteredToken,
		MeterGroup:      "metered",
		MeterModels:     "gpt-test",
		MeterTokenTotal: 10000,
		Enabled:         true,
	}
	require.NoError(t, DB.Create(meteredPlan).Error)

	stdPlan := &SubscriptionPlan{
		Title:       "标准套餐",
		PlanType:    SubscriptionPlanTypeStandard,
		TotalAmount: 1000,
		Enabled:     true,
	}
	require.NoError(t, DB.Create(stdPlan).Error)

	// Populate empty cache first.
	hasSub, err := HasActiveUserSubscription(userID)
	require.NoError(t, err)
	assert.False(t, hasSub)
	sub, _, err := FindMeteredTokenSubscription(userID, "metered", "gpt-test")
	require.NoError(t, err)
	assert.Nil(t, sub)

	// Creating metered subscription must invalidate cache via AfterSave hook.
	meteredSub := UserSubscription{
		UserId: userID, PlanId: meteredPlan.Id, Status: "active",
		StartTime: now - 10, EndTime: now + 3600, Source: "order",
	}
	require.NoError(t, DB.Create(&meteredSub).Error)

	sub, _, err = FindMeteredTokenSubscription(userID, "metered", "gpt-test")
	require.NoError(t, err)
	require.NotNil(t, sub)
	assert.Equal(t, meteredSub.Id, sub.Id)

	hasSub, err = HasActiveUserSubscription(userID)
	require.NoError(t, err)
	assert.False(t, hasSub, "metered_token plan must not count toward HasActiveUserSubscription")

	// Creating and then deleting standard subscription must toggle HasActiveUserSubscription immediately.
	stdSub := UserSubscription{
		UserId: userID, PlanId: stdPlan.Id, Status: "active",
		StartTime: now - 10, EndTime: now + 3600, Source: "order",
	}
	require.NoError(t, DB.Create(&stdSub).Error)

	hasSub, err = HasActiveUserSubscription(userID)
	require.NoError(t, err)
	assert.True(t, hasSub)

	require.NoError(t, DB.Delete(&stdSub).Error)
	hasSub, err = HasActiveUserSubscription(userID)
	require.NoError(t, err)
	assert.False(t, hasSub)
}
