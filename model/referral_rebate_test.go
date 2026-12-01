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
package model

import (
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupReferralRebateDB(t *testing.T) *gorm.DB {
	t.Helper()
	prevDB, prevLogDB := DB, LOG_DB
	dsn := "file:" + t.Name() + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Skipf("sqlite unavailable: %v", err)
	}
	require.NoError(t, db.AutoMigrate(&User{}, &ReferralRebate{}, &Log{}))
	DB = db
	LOG_DB = db

	// 固定汇率与额度单位，保证断言可计算
	prevQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000

	t.Cleanup(func() {
		common.QuotaPerUnit = prevQuotaPerUnit
		if sqlDB, err := db.DB(); err == nil {
			_ = sqlDB.Close()
		}
		DB = prevDB
		LOG_DB = prevLogDB
	})
	return db
}

// setRebateOptions 写入返佣配置到 OptionMap。
func setRebateOptions(t *testing.T, enabled bool, percent, maxPerOrder, monthlyCap string) {
	t.Helper()
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = map[string]string{}
	}
	common.OptionMap["ReferralRebateEnabled"] = strconv.FormatBool(enabled)
	common.OptionMap["ReferralRebatePercent"] = percent
	common.OptionMap["ReferralRebateMaxPerOrder"] = maxPerOrder
	common.OptionMap["ReferralRebateMonthlyCap"] = monthlyCap
	common.OptionMapRWMutex.Unlock()

	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		delete(common.OptionMap, "ReferralRebateEnabled")
		delete(common.OptionMap, "ReferralRebatePercent")
		delete(common.OptionMap, "ReferralRebateMaxPerOrder")
		delete(common.OptionMap, "ReferralRebateMonthlyCap")
		common.OptionMapRWMutex.Unlock()
	})
}

func seedUser(t *testing.T, id int, inviterId int) {
	t.Helper()
	u := User{
		Id:        id,
		Username:  "u" + strconv.Itoa(id),
		Status:    common.UserStatusEnabled,
		AffCode:   "aff" + strconv.Itoa(id), // aff_code 有唯一索引，必须逐用户唯一
		AffQuota:  0,
		InviterId: inviterId,
	}
	require.NoError(t, DB.Create(&u).Error)
}

func affQuotaOf(t *testing.T, userId int) int {
	t.Helper()
	var u User
	require.NoError(t, DB.Select("id, rebate_quota").First(&u, "id = ?", userId).Error)
	return u.RebateQuota
}

func rebateCount(t *testing.T, tradeNo string) int64 {
	t.Helper()
	var n int64
	require.NoError(t, DB.Model(&ReferralRebate{}).Where("trade_no = ?", tradeNo).Count(&n).Error)
	return n
}

func TestReferralRebateGrantedByPercent(t *testing.T) {
	setupReferralRebateDB(t)
	setRebateOptions(t, true, "5", "0", "0")
	seedUser(t, 1, 0) // A（邀请者）
	seedUser(t, 2, 1) // B（受邀者，inviter=1）

	// B 实付 100 元，5% => 5 元等值额度
	GrantReferralRebate(ReferralRebateSourceTopUp, "T-100", 2, 100)

	// 5 元 × QuotaPerUnit(500000) = 2,500,000
	assert.Equal(t, 2500000, affQuotaOf(t, 1))
	assert.Equal(t, int64(1), rebateCount(t, "T-100"))

	var rec ReferralRebate
	require.NoError(t, DB.Where("trade_no = ?", "T-100").First(&rec).Error)
	assert.Equal(t, ReferralRebateStatusGranted, rec.Status)
	assert.Equal(t, 2500000, rec.RewardQuota)
	assert.InDelta(t, 5.0, rec.Percent, 1e-9)
	assert.InDelta(t, 100.0, rec.BaseAmount, 1e-9)
}

func TestReferralRebateIsIdempotent(t *testing.T) {
	setupReferralRebateDB(t)
	setRebateOptions(t, true, "10", "0", "0")
	seedUser(t, 1, 0)
	seedUser(t, 2, 1)

	GrantReferralRebate(ReferralRebateSourceTopUp, "T-dup", 2, 100)
	GrantReferralRebate(ReferralRebateSourceTopUp, "T-dup", 2, 100)

	// 只发一次：10% × 100 = 10 元 = 5,000,000
	assert.Equal(t, 5000000, affQuotaOf(t, 1))
	assert.Equal(t, int64(1), rebateCount(t, "T-dup"))
}

func TestReferralRebateSkippedWithoutInviter(t *testing.T) {
	setupReferralRebateDB(t)
	setRebateOptions(t, true, "5", "0", "0")
	seedUser(t, 5, 0) // 无邀请人

	GrantReferralRebate(ReferralRebateSourceTopUp, "T-noinv", 5, 100)

	var rec ReferralRebate
	require.NoError(t, DB.Where("trade_no = ?", "T-noinv").First(&rec).Error)
	assert.Equal(t, ReferralRebateStatusSkipped, rec.Status)
	assert.Equal(t, 0, rec.RewardQuota)
}

func TestReferralRebateSkippedForSelfInvite(t *testing.T) {
	setupReferralRebateDB(t)
	setRebateOptions(t, true, "5", "0", "0")
	seedUser(t, 7, 7) // 自己邀请自己

	GrantReferralRebate(ReferralRebateSourceTopUp, "T-self", 7, 100)

	var rec ReferralRebate
	require.NoError(t, DB.Where("trade_no = ?", "T-self").First(&rec).Error)
	assert.Equal(t, ReferralRebateStatusSkipped, rec.Status)
	assert.Equal(t, 0, affQuotaOf(t, 7))
}

func TestReferralRebateDisabledWritesNothing(t *testing.T) {
	setupReferralRebateDB(t)
	setRebateOptions(t, false, "5", "0", "0")
	seedUser(t, 1, 0)
	seedUser(t, 2, 1)

	GrantReferralRebate(ReferralRebateSourceTopUp, "T-off", 2, 100)

	assert.Equal(t, 0, affQuotaOf(t, 1))
	assert.Equal(t, int64(0), rebateCount(t, "T-off"))
}

func TestReferralRebateMaxPerOrderCap(t *testing.T) {
	setupReferralRebateDB(t)
	// 20% 但单笔上限 2 元
	setRebateOptions(t, true, "20", "2", "0")
	seedUser(t, 1, 0)
	seedUser(t, 2, 1)

	GrantReferralRebate(ReferralRebateSourceTopUp, "T-cap", 2, 100)

	// 20% × 100 = 20 元，被上限压到 2 元 = 1,000,000
	assert.Equal(t, 1000000, affQuotaOf(t, 1))
}

func TestReferralRebateMonthlyCap(t *testing.T) {
	setupReferralRebateDB(t)
	// 10% 且每月上限 6 元
	setRebateOptions(t, true, "10", "0", "6")
	seedUser(t, 1, 0)
	seedUser(t, 2, 1)

	// 第 1 笔：10 元 → 发 10 元，但月度上限 6 元，故只发 6 元
	GrantReferralRebate(ReferralRebateSourceTopUp, "T-m1", 2, 100)
	assert.Equal(t, 3000000, affQuotaOf(t, 1)) // 6 元 × 500000

	// 第 2 笔：本月额度已满，跳过
	GrantReferralRebate(ReferralRebateSourceTopUp, "T-m2", 2, 100)
	assert.Equal(t, 3000000, affQuotaOf(t, 1))

	var rec ReferralRebate
	require.NoError(t, DB.Where("trade_no = ?", "T-m2").First(&rec).Error)
	assert.Equal(t, ReferralRebateStatusSkipped, rec.Status)
	assert.Contains(t, rec.Reason, "monthly cap")
}

func TestReferralRebateZeroBaseAmountSkipped(t *testing.T) {
	setupReferralRebateDB(t)
	setRebateOptions(t, true, "5", "0", "0")
	seedUser(t, 1, 0)
	seedUser(t, 2, 1)

	GrantReferralRebate(ReferralRebateSourceTopUp, "T-zero", 2, 0)

	assert.Equal(t, 0, affQuotaOf(t, 1))
	var rec ReferralRebate
	require.NoError(t, DB.Where("trade_no = ?", "T-zero").First(&rec).Error)
	assert.Equal(t, ReferralRebateStatusSkipped, rec.Status)
}

// 补发（Retry）对「无有效邀请者」的记录必须直接拒绝，且不得加钱。
func TestRetryReferralRebateRejectsRecordWithoutInviter(t *testing.T) {
	setupReferralRebateDB(t)
	setRebateOptions(t, true, "10", "0", "0")
	seedUser(t, 1, 0)
	seedUser(t, 2, 0)

	rec := ReferralRebate{
		InviterId: 0, InviteeId: 2, Source: ReferralRebateSourceTopUp,
		TradeNo: "T-retry-noinv", BaseAmount: 100, Percent: 10,
		Status: ReferralRebateStatusSkipped, Reason: "no inviter", CreateTime: common.GetTimestamp(),
	}
	require.NoError(t, DB.Create(&rec).Error)

	require.Error(t, RetryReferralRebate(rec.Id))
	assert.Equal(t, 0, affQuotaOf(t, 1), "补发不得给无邀请关系的记录加钱")
}

// 正常补发：failed 记录有有效邀请者时，只发一次且状态转为 granted。
func TestRetryReferralRebateGrantsOnce(t *testing.T) {
	setupReferralRebateDB(t)
	setRebateOptions(t, true, "10", "0", "0")
	seedUser(t, 1, 0)
	seedUser(t, 2, 1)

	rec := ReferralRebate{
		InviterId: 1, InviteeId: 2, Source: ReferralRebateSourceTopUp,
		TradeNo: "T-retry-once", BaseAmount: 50, Percent: 10,
		Status: ReferralRebateStatusFailed, Reason: "transient", CreateTime: common.GetTimestamp(),
	}
	require.NoError(t, DB.Create(&rec).Error)

	require.NoError(t, RetryReferralRebate(rec.Id))
	assert.Equal(t, 2500000, affQuotaOf(t, 1)) // 50 × 10% × 500000

	var after ReferralRebate
	require.NoError(t, DB.First(&after, rec.Id).Error)
	assert.Equal(t, ReferralRebateStatusGranted, after.Status)
	assert.Equal(t, 2500000, after.RewardQuota)

	// 再次补发同一条：已 granted，直接拒绝，余额不变
	require.Error(t, RetryReferralRebate(rec.Id))
	assert.Equal(t, 2500000, affQuotaOf(t, 1))
}
