package model

import (
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupEligibilityTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(
		&User{}, &SubscriptionPlan{}, &TopUp{}, &SubscriptionOrder{}, &QuotaData{},
	))
	DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	InitColumnNamesForTest()
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
	return database
}

func TestNormalizePurchaseEligibility(t *testing.T) {
	normalized, err := NormalizePurchaseEligibility("")
	require.NoError(t, err)
	assert.Empty(t, normalized)

	normalized, err = NormalizePurchaseEligibility(`{"rules":[{"type":"registered_days","min":7},{"type":"paid_orders","min":2},{"type":"group_quota","group":"vip","min":10}]}`)
	require.NoError(t, err)
	rules, err := ParsePurchaseEligibility(normalized)
	require.NoError(t, err)
	require.Len(t, rules, 3)

	_, err = NormalizePurchaseEligibility(`{"rules":[{"type":"nope","min":1}]}`)
	assert.Error(t, err)
	_, err = NormalizePurchaseEligibility(`{"rules":[{"type":"group_quota","min":10}]}`)
	assert.Error(t, err)
	_, err = NormalizePurchaseEligibility(`{"rules":[{"type":"paid_orders","min":-1}]}`)
	assert.Error(t, err)
}

func TestCheckPurchaseEligibilityEnforcesEveryRule(t *testing.T) {
	db := setupEligibilityTestDB(t)
	now := common.GetTimestamp()

	user := &User{Username: "eligibility-user", CreatedAt: now - 10*86400, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(user).Error)

	// Cumulative usage in the vip group: $12.
	require.NoError(t, db.Create(&QuotaData{
		UserID: user.Id, UseGroup: "vip", Quota: int(12 * common.QuotaPerUnit),
	}).Error)
	require.NoError(t, db.Create(&QuotaData{
		UserID: user.Id, UseGroup: "default", Quota: int(50 * common.QuotaPerUnit),
	}).Error)
	// Two successful top-ups and one successful subscription order.
	for i := range 2 {
		require.NoError(t, db.Create(&TopUp{UserId: user.Id, TradeNo: fmt.Sprintf("TOP%d", i), Status: common.TopUpStatusSuccess}).Error)
	}
	require.NoError(t, db.Create(&SubscriptionOrder{UserId: user.Id, TradeNo: "SUB1", Status: common.TopUpStatusSuccess}).Error)

	passPlan := &SubscriptionPlan{
		Title: "qualifies",
		PurchaseEligibility: `{"rules":[{"type":"group_quota","group":"vip","min":10},` +
			`{"type":"registered_days","min":7},{"type":"paid_orders","min":3}]}`,
	}
	failures, err := CheckPurchaseEligibility(user.Id, passPlan)
	require.NoError(t, err)
	assert.Empty(t, failures)
}

func TestCheckPurchaseEligibilityReportsEachFailure(t *testing.T) {
	db := setupEligibilityTestDB(t)
	now := common.GetTimestamp()

	user := &User{Username: "new-user", CreatedAt: now - 2*86400, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(user).Error)
	require.NoError(t, db.Create(&QuotaData{UserID: user.Id, UseGroup: "vip", Quota: int(3 * common.QuotaPerUnit)}).Error)

	plan := &SubscriptionPlan{
		Title: "needs-more",
		PurchaseEligibility: `{"rules":[{"type":"group_quota","group":"vip","min":10},` +
			`{"type":"registered_days","min":7},{"type":"paid_orders","min":1}]}`,
	}
	failures, err := CheckPurchaseEligibility(user.Id, plan)
	require.NoError(t, err)
	require.Len(t, failures, 3)
	types := map[string]bool{}
	for _, failure := range failures {
		types[failure.Type] = true
		assert.NotEmpty(t, failure.Message)
	}
	assert.True(t, types[PurchaseEligibilityGroupQuota])
	assert.True(t, types[PurchaseEligibilityRegisteredDay])
	assert.True(t, types[PurchaseEligibilityPaidOrders])

	// no rules -> always eligible
	eligiblePlan := &SubscriptionPlan{Title: "open"}
	failures, err = CheckPurchaseEligibility(user.Id, eligiblePlan)
	require.NoError(t, err)
	assert.Empty(t, failures)
}

func TestCountUserPaidOrdersCountsTopUpsAndSubscriptions(t *testing.T) {
	db := setupEligibilityTestDB(t)
	user := &User{Username: "payer", Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(user).Error)
	require.NoError(t, db.Create(&TopUp{UserId: user.Id, TradeNo: "T1", Status: common.TopUpStatusSuccess}).Error)
	require.NoError(t, db.Create(&TopUp{UserId: user.Id, TradeNo: "T2", Status: common.TopUpStatusPending}).Error)
	require.NoError(t, db.Create(&SubscriptionOrder{UserId: user.Id, TradeNo: "S1", Status: common.TopUpStatusSuccess}).Error)

	count, err := CountUserPaidOrders(user.Id)
	require.NoError(t, err)
	assert.Equal(t, int64(2), count)
}
