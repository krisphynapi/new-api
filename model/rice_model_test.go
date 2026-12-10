package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRiceModelTestDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&RiceBalance{}, &RiceModelLimit{}, &Log{}))
	oldDB, oldLogDB := DB, LOG_DB
	DB, LOG_DB = db, db
	InitColumnNamesForTest()
	t.Cleanup(func() {
		DB, LOG_DB = oldDB, oldLogDB
		InitColumnNamesForTest()
	})
}

// TestGetRiceModelUsageForUserComputesRemaining 校验用户侧模型额度的口径：
// 只统计 Rice 分组、区分全站与本人、剩余为 -1 表示该维度不限。
func TestGetRiceModelUsageForUserComputesRemaining(t *testing.T) {
	setupRiceModelTestDB(t)
	withRiceSetting(t, 1, 3, 200, 1)

	require.NoError(t, SetRiceModelLimit("luna-model", 0, 600_000_000))
	require.NoError(t, SetRiceModelLimit("glm-model", 10_000_000, 0))

	now := time.Now().Unix()
	rows := []Log{
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 300_000_000, CompletionTokens: 100_000_000},
		{UserId: 9, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 80_000_000, CompletionTokens: 20_000_000},
		// 付费分组不计入模型额度
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Luna", PromptTokens: 900_000_000},
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "glm-model", Group: "Rice", PromptTokens: 4_000_000},
		// 昨天的用量不计入
		{UserId: 7, CreatedAt: now - 48*3600, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 500_000_000},
	}
	require.NoError(t, DB.Create(&rows).Error)

	items, err := GetRiceModelUsageForUser(7, 0)
	require.NoError(t, err)

	byName := map[string]RiceModelUserRow{}
	for _, item := range items {
		byName[item.ModelName] = item
	}

	luna, ok := byName["luna-model"]
	require.True(t, ok)
	assert.EqualValues(t, 500_000_000, luna.Tokens, "全站只统计 Rice 分组当天")
	assert.EqualValues(t, 400_000_000, luna.MyTokens)
	assert.EqualValues(t, 600_000_000, luna.GlobalLimitTokens)
	assert.EqualValues(t, 100_000_000, luna.GlobalRemainingTokens)
	assert.EqualValues(t, 0, luna.UserLimitTokens)
	assert.EqualValues(t, RiceRemainingUnlimited, luna.UserRemainingTokens, "个人不限额时剩余用 -1 表示")

	glm, ok := byName["glm-model"]
	require.True(t, ok)
	assert.EqualValues(t, 4_000_000, glm.MyTokens)
	assert.EqualValues(t, 10_000_000, glm.UserLimitTokens)
	assert.EqualValues(t, 6_000_000, glm.UserRemainingTokens)
	assert.EqualValues(t, RiceRemainingUnlimited, glm.GlobalRemainingTokens)
}

// TestGetRiceModelUsageForUserDisabled 关闭 Rice 时不向用户暴露任何模型额度行。
func TestGetRiceModelUsageForUserDisabled(t *testing.T) {
	setupRiceModelTestDB(t)
	require.NoError(t, SetRiceModelLimit("luna-model", 0, 600_000_000))

	s := operation_setting.GetRiceSetting()
	old := *s
	*s = operation_setting.RiceSetting{Enabled: false}
	t.Cleanup(func() { *s = old })

	items, err := GetRiceModelUsageForUser(7, 0)
	require.NoError(t, err)
	assert.Empty(t, items)
}

func TestCheckRiceModelQuotaCachesAndInvalidatesOnLimitUpdate(t *testing.T) {
	setupRiceModelTestDB(t)
	withRiceSetting(t, 1, 3, 200, 1)

	require.NoError(t, SetRiceModelLimit("luna-model", 0, 600_000_000))
	require.NoError(t, SetRiceModelLimit("glm-model", 500, 1000))

	now := time.Now().Unix()
	require.NoError(t, DB.Create(&[]Log{
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 300_000_000},
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "glm-model", Group: "Rice", PromptTokens: 400},
	}).Error)

	require.NoError(t, CheckRiceModelQuota(7, "luna-model", 200_000_000))

	err := CheckRiceModelQuota(7, "luna-model", 350_000_000)
	var quotaErr *RiceModelQuotaError
	require.ErrorAs(t, err, &quotaErr)
	assert.Equal(t, "global", quotaErr.Scope)

	err = CheckRiceModelQuota(7, "glm-model", 200)
	require.ErrorAs(t, err, &quotaErr)
	assert.Equal(t, "user", quotaErr.Scope)

	// Clearing the limit must invalidate the cached RiceModelLimits immediately.
	require.NoError(t, SetRiceModelLimit("luna-model", 0, 0))
	require.NoError(t, CheckRiceModelQuota(7, "luna-model", 999_000_000))
}

func TestHasRiceCheckinPassPopulatesPositiveCache(t *testing.T) {
	setupRiceModelTestDB(t)
	require.NoError(t, DB.AutoMigrate(&Checkin{}))

	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.Local
	}
	today := time.Now().In(loc).Format("2006-01-02")
	require.NoError(t, DB.Create(&Checkin{UserId: 17, CheckinDate: today, QuotaAwarded: 100}).Error)

	ok, err := HasRiceCheckinPass(17)
	require.NoError(t, err)
	assert.True(t, ok)
	assert.True(t, hasCheckedInDateCacheHit(DB, today, 17))
}
