package service

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	relaykittypes "github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	hosttypes "github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupBillingRetryGroupTest(t *testing.T) *relaycommon.RelayInfo {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.RiceBalance{}, &model.RiceDailyAdmission{}, &model.RiceModelLimit{}))
	oldDB := model.DB
	model.DB = db
	oldCache, oldRedis := common.MemoryCacheEnabled, common.RedisEnabled
	common.MemoryCacheEnabled, common.RedisEnabled = false, false
	t.Cleanup(func() {
		model.DB = oldDB
		common.MemoryCacheEnabled, common.RedisEnabled = oldCache, oldRedis
	})

	s := operation_setting.GetRiceSetting()
	oldSetting := *s
	*s = operation_setting.RiceSetting{
		Enabled: true, DailyBaseE: 1, DailyMaxE: 3, SiteTotalCapE: 200, InviteRewardE: 1,
		Groups: []string{"Rice"},
	}
	t.Cleanup(func() { *s = oldSetting })

	const userID = 501
	require.NoError(t, db.Create(&model.User{Id: userID, Username: "retry-user", Quota: 1_000_000, Status: common.UserStatusEnabled}).Error)
	require.NoError(t, db.Create(&model.Token{Id: 1, UserId: userID, Key: "retry-token-key", RemainQuota: 1_000_000, Status: common.TokenStatusEnabled}).Error)
	// Initialize the Rice ledger (daily allowance granted by GetRiceBalance).
	_, err = model.GetRiceBalance(int64(userID))
	require.NoError(t, err)

	return &relaycommon.RelayInfo{
		UserId:       userID,
		TokenId:      1,
		TokenKey:     "retry-token-key",
		IsPlayground: true,
		UsingGroup:   "Rice",
		UserSetting:  dto.UserSetting{BillingPreference: "wallet_only"},
	}
}

func makeGroupPrice(ratio float64, quota int) hosttypes.PriceData {
	return hosttypes.PriceData{
		GroupRatioInfo:    hosttypes.GroupRatioInfo{GroupRatio: ratio},
		QuotaToPreConsume: quota,
	}
}

// A request that starts on the Rice group and retries onto a paid group must
// release the Rice token reservation and charge the wallet for the final group.
func TestSwitchBillingForRetryRiceToWallet(t *testing.T) {
	c, _ := gin.CreateTestContext(nil)
	info := setupBillingRetryGroupTest(t)
	info.BillingEstimateMeta = &relaykittypes.TokenCountMeta{}
	token, err := model.GetTokenById(info.TokenId)
	require.NoError(t, err)
	require.NoError(t, token.SetAllowRiceFallback(true))
	require.NoError(t, token.Update())

	// Initial attempt: Rice group.
	require.Nil(t, PreConsumeBilling(c, 0, info))
	require.NotNil(t, info.Billing)
	assert.Equal(t, BillingSourceRice, info.Billing.Source())
	rb, err := model.GetRiceBalanceReadOnly(int64(info.UserId))
	require.NoError(t, err)
	require.EqualValues(t, 1, rb.DailyUsedTokens)

	// Retry selects a paid group: the Rice reservation must be rolled back and
	// a wallet reservation created for the new group.
	info.UsingGroup = "paid-group"
	require.Nil(t, SwitchBillingForRetry(c, info, makeGroupPrice(0.5, 2_000)))
	assert.Equal(t, BillingSourceWallet, info.Billing.Source())

	rb, err = model.GetRiceBalanceReadOnly(int64(info.UserId))
	require.NoError(t, err)
	assert.EqualValues(t, 0, rb.DailyUsedTokens, "Rice pre-consume must be fully released")

	user, err := model.GetUserById(info.UserId, false)
	require.NoError(t, err)
	assert.EqualValues(t, 1_000_000-2_000, user.Quota, "final paid group must be pre-consumed from wallet")

	// Settlement bills the wallet, not Rice.
	require.NoError(t, SettleBilling(c, info, 3_000))
	user, err = model.GetUserById(info.UserId, false)
	require.NoError(t, err)
	assert.EqualValues(t, 1_000_000-3_000, user.Quota, "wallet pays the actual final charge")
	rb, err = model.GetRiceBalanceReadOnly(int64(info.UserId))
	require.NoError(t, err)
	assert.EqualValues(t, 0, rb.DailyUsedTokens, "settlement must not touch Rice after the switch")
}

func TestSwitchBillingForRetryRiceToWalletRequiresExplicitTokenAuthorization(t *testing.T) {
	c, _ := gin.CreateTestContext(nil)
	info := setupBillingRetryGroupTest(t)
	info.BillingEstimateMeta = &relaykittypes.TokenCountMeta{}
	require.Nil(t, PreConsumeBilling(c, 0, info))
	require.Equal(t, BillingSourceRice, info.Billing.Source())

	info.UsingGroup = "paid-group"
	apiErr := SwitchBillingForRetry(c, info, makeGroupPrice(0.5, 2_000))
	require.NotNil(t, apiErr)
	assert.Equal(t, 403, apiErr.StatusCode)
	assert.True(t, relaykittypes.IsSkipRetryError(apiErr))
	assert.Equal(t, BillingSourceRice, info.Billing.Source(), "denial must preserve the Rice reservation")

	rb, err := model.GetRiceBalanceReadOnly(int64(info.UserId))
	require.NoError(t, err)
	assert.EqualValues(t, 1, rb.DailyUsedTokens)
	user, err := model.GetUserById(info.UserId, false)
	require.NoError(t, err)
	assert.EqualValues(t, 1_000_000, user.Quota, "wallet must not be charged without token authorization")
}

// A request that starts on a paid group and retries onto the Rice group must
// refund the wallet reservation and settle using Rice tokens.
func TestSwitchBillingForRetryWalletToRice(t *testing.T) {
	c, _ := gin.CreateTestContext(nil)
	info := setupBillingRetryGroupTest(t)
	info.UsingGroup = "paid-group"
	info.BillingEstimateMeta = &relaykittypes.TokenCountMeta{}

	require.Nil(t, PreConsumeBilling(c, 2_000, info))
	assert.Equal(t, BillingSourceWallet, info.Billing.Source())
	user, err := model.GetUserById(info.UserId, false)
	require.NoError(t, err)
	assert.EqualValues(t, 998_000, user.Quota)

	info.UsingGroup = "Rice"
	require.Nil(t, SwitchBillingForRetry(c, info, makeGroupPrice(0, 0)))
	assert.Equal(t, BillingSourceRice, info.Billing.Source())

	user, err = model.GetUserById(info.UserId, false)
	require.NoError(t, err)
	assert.EqualValues(t, 1_000_000, user.Quota, "wallet reservation must be refunded")

	info.RiceBillableTokens = 7_777
	require.NoError(t, SettleBilling(c, info, 0))
	rb, err := model.GetRiceBalanceReadOnly(int64(info.UserId))
	require.NoError(t, err)
	assert.EqualValues(t, 7_777, rb.DailyUsedTokens, "Rice settles by actual tokens")
}

// Retrying to a paid group without enough wallet balance must fail instead of
// silently succeeding on the stale Rice reservation.
func TestSwitchBillingForRetryRiceToWalletInsufficient(t *testing.T) {
	c, _ := gin.CreateTestContext(nil)
	info := setupBillingRetryGroupTest(t)
	info.BillingEstimateMeta = &relaykittypes.TokenCountMeta{}
	token, err := model.GetTokenById(info.TokenId)
	require.NoError(t, err)
	require.NoError(t, token.SetAllowRiceFallback(true))
	require.NoError(t, token.Update())
	user, err := model.GetUserById(info.UserId, false)
	require.NoError(t, err)
	require.NoError(t, model.DB.Model(&model.User{}).Where("id = ?", user.Id).Update("quota", 100).Error)

	require.Nil(t, PreConsumeBilling(c, 0, info))
	require.Equal(t, BillingSourceRice, info.Billing.Source())

	info.UsingGroup = "paid-group"
	apiErr := SwitchBillingForRetry(c, info, makeGroupPrice(1, 5_000))
	require.NotNil(t, apiErr)
	assert.Equal(t, 403, apiErr.StatusCode, "insufficient wallet must be reported as a normal quota error")
	assert.Nil(t, info.Billing, "failed switch must not leave a half-built session")
}
