package model

import (
	"testing"

	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestRiceInviteRewardUpsertQualifiesConflictColumns(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{DryRun: true})
	require.NoError(t, err)

	now := int64(100)
	row := RiceBalance{UserId: 1, PermanentTokens: 50, InviteRewardTokens: 50, UpdatedAt: now}
	tx := db.Clauses(riceBalanceInviteRewardUpsertClause(50, now)).Create(&row)
	require.NoError(t, tx.Error)
	sql := tx.Statement.SQL.String()
	assert.Contains(t, sql, `rice_balances.permanent_tokens + ?`)
	assert.Contains(t, sql, `rice_balances.invite_reward_tokens + ?`)
	assert.NotContains(t, sql, `SET permanent_tokens=permanent_tokens +`)
	assert.NotContains(t, sql, `SET invite_reward_tokens=invite_reward_tokens +`)
}

func setupRiceTestDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&RiceBalance{}, &RiceDailyAdmission{}))
	oldDB := DB
	DB = db
	t.Cleanup(func() { DB = oldDB })
}

func withRiceSetting(t *testing.T, baseE, maxE, capE, inviteE float64) {
	t.Helper()
	s := operation_setting.GetRiceSetting()
	old := *s
	*s = operation_setting.RiceSetting{
		Enabled:       true,
		DailyBaseE:    baseE,
		DailyMaxE:     maxE,
		InviteRewardE: inviteE,
		SiteTotalCapE: capE,
		Groups:        []string{"Rice"},
	}
	t.Cleanup(func() { *s = old })
}

func TestRiceQuotaConsumesTokensNotQuotaUnits(t *testing.T) {
	setupRiceTestDB(t)
	withRiceSetting(t, 1, 3, 200, 1)

	rb, err := GetRiceBalance(1)
	require.NoError(t, err)
	assert.EqualValues(t, 100_000_000, rb.DailyLimitTokens, "1 亿 tokens 的日额度不能变成 quota 单位")

	_, err = ReserveRiceQuota(1, "", 60_000_000)
	require.NoError(t, err)
	_, err = ReserveRiceQuota(1, "", 60_000_000)
	require.ErrorIs(t, err, ErrInsufficientRiceQuota)

	rb, err = GetRiceBalanceReadOnly(1)
	require.NoError(t, err)
	assert.EqualValues(t, 60_000_000, rb.DailyUsedTokens)
	assert.EqualValues(t, 40_000_000, RiceAvailableTokens(rb))
}

func TestRiceStatsReadDoesNotGrantQuota(t *testing.T) {
	setupRiceTestDB(t)
	withRiceSetting(t, 1, 3, 200, 1)

	var count int64
	require.NoError(t, DB.Model(&RiceBalance{}).Count(&count).Error)
	assert.Zero(t, count)

	rb, err := GetRiceBalanceReadOnly(2)
	require.NoError(t, err)
	assert.EqualValues(t, 100_000_000, rb.DailyLimitTokens)
	assert.Zero(t, rb.DailyUsedTokens)

	require.NoError(t, DB.Model(&RiceBalance{}).Count(&count).Error)
	assert.Zero(t, count, "只读统计不能创建额度行")
}

func TestRiceGlobalStatsAreDailyOnly(t *testing.T) {
	setupRiceTestDB(t)
	withRiceSetting(t, 1, 3, 0, 1)
	date, _ := riceToday()
	require.NoError(t, DB.Create(&RiceBalance{
		UserId: 1, DailyDate: date, DailyLimitTokens: 100, DailyUsedTokens: 30, DailyTotalUsedTokens: 30,
	}).Error)
	require.NoError(t, DB.Create(&RiceBalance{
		UserId: 2, DailyDate: date, DailyLimitTokens: 100, DailyUsedTokens: 10, DailyTotalUsedTokens: 10,
		PermanentTokens: 500, PermanentUsedTokens: 700,
	}).Error)

	gs, err := GetRiceGlobalStats()
	require.NoError(t, err)
	assert.EqualValues(t, 40, gs.UsedTokens)
	assert.EqualValues(t, 160, gs.RemainingTokens)
	assert.EqualValues(t, 200, gs.TotalTokens, "永久额度不能混进每日全站统计")
}

func TestRiceAdjustRefundsToDailyFirst(t *testing.T) {
	setupRiceTestDB(t)
	withRiceSetting(t, 1, 3, 200, 1)

	rb, err := GetRiceBalance(1)
	require.NoError(t, err)
	r, err := ReserveRiceQuota(1, "", 10)
	require.NoError(t, err)
	require.NoError(t, r.Adjust(-4))

	rb, err = GetRiceBalanceReadOnly(1)
	require.NoError(t, err)
	assert.EqualValues(t, 6, rb.DailyUsedTokens)
	assert.EqualValues(t, 99_999_994, RiceAvailableTokens(rb))
}
