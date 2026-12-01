package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupReferralStatsDB(t *testing.T) *gorm.DB {
	t.Helper()
	prevDB := DB
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Skipf("sqlite unavailable: %v", err)
	}
	require.NoError(t, db.AutoMigrate(&User{}, &TopUp{}))
	DB = db
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
		DB = prevDB
	})
	return db
}

func TestGetReferralStats(t *testing.T) {
	setupReferralStatsDB(t)

	inviter := User{Id: 1, Username: "inviter", AffCode: "a1", AffCount: 3,
		AffQuota: 1200, AffHistoryQuota: 5000, RebateQuota: 800, RebateHistory: 900}
	inviteeA := User{Id: 2, Username: "a", AffCode: "a2", InviterId: 1}
	inviteeB := User{Id: 3, Username: "b", AffCode: "a3", InviterId: 1}
	other := User{Id: 4, Username: "c", AffCode: "a4"}
	for _, u := range []User{inviter, inviteeA, inviteeB, other} {
		require.NoError(t, DB.Create(&u).Error)
	}

	topUps := []TopUp{
		{UserId: 2, Amount: 10, Money: 10, TradeNo: "t1", Status: common.TopUpStatusSuccess},
		{UserId: 2, Amount: 5, Money: 5, TradeNo: "t2", Status: common.TopUpStatusSuccess},
		{UserId: 3, Amount: 100, Money: 100, TradeNo: "t3", Status: common.TopUpStatusPending},
		{UserId: 4, Amount: 50, Money: 50, TradeNo: "t4", Status: common.TopUpStatusSuccess},
	}
	for i := range topUps {
		require.NoError(t, DB.Create(&topUps[i]).Error)
	}

	prevInvite, prevRebate := common.InviteRewardEnabled, common.ReferralRebateEnabled
	common.InviteRewardEnabled = true
	common.ReferralRebateEnabled = false
	t.Cleanup(func() {
		common.InviteRewardEnabled = prevInvite
		common.ReferralRebateEnabled = prevRebate
	})

	stats, err := GetReferralStats(1)
	require.NoError(t, err)
	require.NotNil(t, stats)

	assert.Equal(t, 3, stats.AffCount)              // 共享：总邀请
	assert.Equal(t, int64(1), stats.PaidInviteeCount) // 只有 inviteeA 充值成功
	assert.InDelta(t, 15.0, stats.PaidAmount, 0.0001) // 10 + 5，不含 pending 与无关用户
	assert.True(t, stats.InviteEnabled)
	assert.False(t, stats.RebateEnabled)
	assert.Equal(t, 1200, stats.InvitePending)
	assert.Equal(t, 5000, stats.InviteHistory)
	assert.Equal(t, 800, stats.RebatePending)
	assert.Equal(t, 900, stats.RebateHistory)
}
