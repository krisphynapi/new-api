package service

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestRiceBillingSettleUsesActualTokens(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.RiceBalance{}, &model.RiceDailyAdmission{}, &model.RiceModelLimit{}))
	oldDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = oldDB })

	s := operation_setting.GetRiceSetting()
	old := *s
	*s = operation_setting.RiceSetting{
		Enabled: true, DailyBaseE: 1, DailyMaxE: 3, SiteTotalCapE: 200, InviteRewardE: 1,
		Groups: []string{"Rice"},
	}
	t.Cleanup(func() { *s = old })

	// 模拟会话创建时的 token 预扣。
	r, err := model.ReserveRiceQuota(7, "", 1_000)
	require.NoError(t, err)
	info := &relaycommon.RelayInfo{UserId: 7, UsingGroup: "Rice"}
	session := &BillingSession{
		relayInfo:         info,
		funding:           &RiceFunding{reservation: r},
		preConsumedTokens: 1_000,
	}
	info.RiceBillableTokens = 1_000_000
	require.NoError(t, session.Settle(0))

	rb, err := model.GetRiceBalanceReadOnly(7)
	require.NoError(t, err)
	assert.EqualValues(t, 1_000_000, rb.DailyUsedTokens, "结算必须按实际 token 扣，而不是 quota")
	assert.EqualValues(t, 99_000_000, model.RiceAvailableTokens(rb))
}

func TestRiceBillableTokensFallback(t *testing.T) {
	assert.EqualValues(t, 300, riceBillableTokens(&dto.Usage{PromptTokens: 200, CompletionTokens: 100}))
	assert.EqualValues(t, 500, riceBillableTokens(&dto.Usage{TotalTokens: 500, PromptTokens: 200, CompletionTokens: 100}))
	assert.Zero(t, riceBillableTokens(nil))
}
