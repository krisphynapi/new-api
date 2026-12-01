/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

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
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupTokenTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&User{}, &Token{}))
	DB = db
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	InitColumnNamesForTest()
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
	return db
}

// TestValidateUserTokenRestoresExhaustedToken 回归缺陷：
//
// 旧实现在无 Redis 时把「额度耗尽 / 已过期」永久写进 tokens.status。
// 用户后来充值了、把过期时间改长了，令牌却永远卡在 Exhausted/Expired，
// 客户端只会看到「API 密钥无效」—— 用户反馈的「用着用着突然令牌失效」。
//
// 现在：条件已经不成立时，校验应自动把状态拉回 Enabled。
func TestValidateUserTokenRestoresExhaustedToken(t *testing.T) {
	setupTokenTestDB(t)

	user := &User{Username: "tok-user", Status: common.UserStatusEnabled, AffCode: "aff-tok-1"}
	require.NoError(t, DB.Create(user).Error)

	token := &Token{
		UserId:         user.Id,
		Key:            "restorable-token-key",
		Name:           "t",
		Status:         common.TokenStatusExhausted,
		RemainQuota:    500000,
		UnlimitedQuota: false,
		ExpiredTime:    -1,
	}
	require.NoError(t, DB.Create(token).Error)

	got, err := ValidateUserToken("restorable-token-key")
	require.NoError(t, err, "额度已恢复的令牌应当可用")
	require.NotNil(t, got)
	assert.Equal(t, common.TokenStatusEnabled, got.Status)

	// 状态应已落库，否则下次还是走同一条自愈路径。
	var reloaded Token
	require.NoError(t, DB.Where("key = ?", "restorable-token-key").First(&reloaded).Error)
	assert.Equal(t, common.TokenStatusEnabled, reloaded.Status)
}

// TestValidateUserTokenRestoresExpiredToken 过期时间被改长后，令牌应自动恢复。
func TestValidateUserTokenRestoresExpiredToken(t *testing.T) {
	setupTokenTestDB(t)

	user := &User{Username: "tok-user-2", Status: common.UserStatusEnabled, AffCode: "aff-tok-2"}
	require.NoError(t, DB.Create(user).Error)

	token := &Token{
		UserId:      user.Id,
		Key:         "restored-expired-key",
		Name:        "t",
		Status:      common.TokenStatusExpired,
		RemainQuota: 1000,
		ExpiredTime: common.GetTimestamp() + 3600,
	}
	require.NoError(t, DB.Create(token).Error)

	got, err := ValidateUserToken("restored-expired-key")
	require.NoError(t, err, "过期时间已延长的令牌应当自动恢复")
	require.NotNil(t, got)
	assert.Equal(t, common.TokenStatusEnabled, got.Status)
}

// TestValidateUserTokenKeepsExhaustedWhenStillExhausted 额度确实还是空的，
// 状态应保持 Exhausted，且**不能**被自动拉回（否则会绕过额度限制）。
func TestValidateUserTokenKeepsExhaustedWhenStillExhausted(t *testing.T) {
	setupTokenTestDB(t)

	user := &User{Username: "tok-user-3", Status: common.UserStatusEnabled, AffCode: "aff-tok-3"}
	require.NoError(t, DB.Create(user).Error)

	token := &Token{
		UserId:      user.Id,
		Key:         "still-exhausted-key",
		Name:        "t",
		Status:      common.TokenStatusExhausted,
		RemainQuota: 0,
		ExpiredTime: -1,
	}
	require.NoError(t, DB.Create(token).Error)

	_, err := ValidateUserToken("still-exhausted-key")
	require.Error(t, err, "额度确实耗尽的令牌仍应被拒绝")
}

// TestValidateUserTokenRespectsDisabled 显式停用的令牌**不能**被自愈拉回 ——
// 那是管理员/用户明确表达的意图。
func TestValidateUserTokenRespectsDisabled(t *testing.T) {
	setupTokenTestDB(t)

	user := &User{Username: "tok-user-4", Status: common.UserStatusEnabled, AffCode: "aff-tok-4"}
	require.NoError(t, DB.Create(user).Error)

	token := &Token{
		UserId:      user.Id,
		Key:         "disabled-token-key",
		Name:        "t",
		Status:      common.TokenStatusDisabled,
		RemainQuota: 999999,
		ExpiredTime: -1,
	}
	require.NoError(t, DB.Create(token).Error)

	_, err := ValidateUserToken("disabled-token-key")
	require.Error(t, err, "显式停用的令牌必须继续被拒绝")
}

// TestValidateUserTokenUnlimitedQuotaNotExhausted 无限额度令牌不受额度约束，
// 即使 remain_quota 为 0 也应可用。
func TestValidateUserTokenUnlimitedQuotaNotExhausted(t *testing.T) {
	setupTokenTestDB(t)

	user := &User{Username: "tok-user-5", Status: common.UserStatusEnabled, AffCode: "aff-tok-5"}
	require.NoError(t, DB.Create(user).Error)

	token := &Token{
		UserId:         user.Id,
		Key:            "unlimited-token-key",
		Name:           "t",
		Status:         common.TokenStatusEnabled,
		RemainQuota:    0,
		UnlimitedQuota: true,
		ExpiredTime:    -1,
	}
	require.NoError(t, DB.Create(token).Error)

	got, err := ValidateUserToken("unlimited-token-key")
	require.NoError(t, err, "无限额度令牌不应因 remain_quota 为 0 而失效")
	require.NotNil(t, got)
}

// TestRecoverOrphanedTokenStates 启动自愈：只恢复「账号正常 + 条件已满足」
// 的令牌，账号仍被封的、额度仍空的都不动。
func TestRecoverOrphanedTokenStates(t *testing.T) {
	setupTokenTestDB(t)

	enabled := &User{Username: "recover-ok", Status: common.UserStatusEnabled, AffCode: "aff-rec-1"}
	require.NoError(t, DB.Create(enabled).Error)
	banned := &User{Username: "recover-banned", Status: common.UserStatusDisabled, AffCode: "aff-rec-2"}
	require.NoError(t, DB.Create(banned).Error)

	tokens := []*Token{
		{
			UserId: enabled.Id, Key: "rec-ok", Name: "t",
			Status: common.TokenStatusExhausted, RemainQuota: 500000, ExpiredTime: -1,
		},
		{
			UserId: enabled.Id, Key: "rec-still-empty", Name: "t",
			Status: common.TokenStatusExhausted, RemainQuota: 0, ExpiredTime: -1,
		},
		{
			UserId: banned.Id, Key: "rec-banned-user", Name: "t",
			Status: common.TokenStatusExhausted, RemainQuota: 500000, ExpiredTime: -1,
		},
		{
			UserId: enabled.Id, Key: "rec-disabled", Name: "t",
			Status: common.TokenStatusDisabled, RemainQuota: 500000, ExpiredTime: -1,
		},
	}
	for _, tk := range tokens {
		require.NoError(t, DB.Create(tk).Error)
	}

	fixed, err := RecoverOrphanedTokenStates()
	require.NoError(t, err)
	assert.Equal(t, int64(1), fixed, "只应修复「账号正常且额度已恢复」的那一个")

	statusOf := func(key string) int {
		var tk Token
		require.NoError(t, DB.Where("key = ?", key).First(&tk).Error)
		return tk.Status
	}
	assert.Equal(t, common.TokenStatusEnabled, statusOf("rec-ok"))
	assert.Equal(t, common.TokenStatusExhausted, statusOf("rec-still-empty"))
	assert.Equal(t, common.TokenStatusExhausted, statusOf("rec-banned-user"))
	assert.Equal(t, common.TokenStatusDisabled, statusOf("rec-disabled"))
}
