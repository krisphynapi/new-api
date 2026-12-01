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

func setupWildMonkeyTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	// options 表是必需的：上游 Key / 调用密钥的 AES 密钥存在 option 里。
	require.NoError(t, db.AutoMigrate(
		&User{}, &Option{}, &WildMonkeySpace{}, &WildMonkeyChannel{}, &WildMonkeyUsage{},
	))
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

// spec 340：按字节换算 quota，向上取整，绝不为负。
func TestWildMonkeyQuotaForBytes(t *testing.T) {
	const gb = int64(1) << 30
	orig := WildMonkeyPricePerGB
	defer func() { WildMonkeyPricePerGB = orig }()
	WildMonkeyPricePerGB = 500000 // ¥1/GB

	assert.Equal(t, int64(0), WildMonkeyQuotaForBytes(0))
	assert.Equal(t, int64(0), WildMonkeyQuotaForBytes(-1))
	// 1GB 整 = ¥1 = 500000 quota
	assert.Equal(t, int64(500000), WildMonkeyQuotaForBytes(gb))
	// 2GB = 1,000,000
	assert.Equal(t, int64(1000000), WildMonkeyQuotaForBytes(2*gb))
	// 1MB ≈ 500000/1024 ≈ 488.28 → 向上取整 489
	assert.Equal(t, int64(489), WildMonkeyQuotaForBytes(1<<20))
	// 极小值也不能是 0（否则白嫖）
	assert.Greater(t, WildMonkeyQuotaForBytes(1), int64(0))
}

// spec 340：每人最多 5 个渠道。
func TestWildMonkeyChannelCapPerUser(t *testing.T) {
	setupWildMonkeyTestDB(t)
	user := &User{Username: "wm-user", Status: common.UserStatusEnabled, AffCode: "aff-wm-1"}
	require.NoError(t, DB.Create(user).Error)
	space, _, err := GetOrCreateWildMonkeySpace(user.Id)
	require.NoError(t, err)

	for i := range WildMonkeyMaxChannelsPerUser {
		_, err := CreateWildMonkeyChannel(user.Id, space.Id,
			"ch", "https://upstream.example.com/v1", "sk-x", "security", true, "", "none")
		require.NoError(t, err, "第 %d 个渠道应创建成功", i+1)
	}
	count, err := CountWildMonkeyChannels(user.Id)
	require.NoError(t, err)
	assert.Equal(t, int64(WildMonkeyMaxChannelsPerUser), count)

	// 第 6 个必须被拒
	_, err = CreateWildMonkeyChannel(user.Id, space.Id,
		"over", "https://upstream.example.com/v1", "sk-x", "security", true, "", "none")
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrWildMonkeyChannelCap)
}

// spec 340：上游地址规范化（纯根域名补 /v1）。
func TestWildMonkeyValidateUpstream(t *testing.T) {
	got, err := ValidateWildMonkeyUpstream("https://api.x.com")
	require.NoError(t, err)
	assert.Equal(t, "https://api.x.com/v1", got)

	got, err = ValidateWildMonkeyUpstream("https://api.x.com/")
	require.NoError(t, err)
	assert.Equal(t, "https://api.x.com/v1", got)

	got, err = ValidateWildMonkeyUpstream("https://api.x.com/v1")
	require.NoError(t, err)
	assert.Equal(t, "https://api.x.com/v1", got)

	got, err = ValidateWildMonkeyUpstream("https://api.x.com/api")
	require.NoError(t, err)
	assert.Equal(t, "https://api.x.com/api", got)

	_, err = ValidateWildMonkeyUpstream("ftp://x.com")
	require.Error(t, err)
	_, err = ValidateWildMonkeyUpstream("")
	require.Error(t, err)
}

// spec 343 修订：空间不再有独立密码 —— 站内登录态本身就是凭证。
// 同用户只能一个空间，重复调用应幂等。
func TestWildMonkeySpaceIsIdempotent(t *testing.T) {
	setupWildMonkeyTestDB(t)
	user := &User{Username: "wm-space", Status: common.UserStatusEnabled, AffCode: "aff-wm-2"}
	require.NoError(t, DB.Create(user).Error)

	space, created, err := GetOrCreateWildMonkeySpace(user.Id)
	require.NoError(t, err)
	assert.True(t, created)
	assert.NotZero(t, space.Id)

	// 同用户再进 → 已存在，且是同一行
	space2, created2, err := GetOrCreateWildMonkeySpace(user.Id)
	require.NoError(t, err)
	assert.False(t, created2)
	assert.Equal(t, space.Id, space2.Id)

	// 另一个用户 → 各自独立的空间
	other := &User{Username: "wm-space-2", Status: common.UserStatusEnabled, AffCode: "aff-wm-2b"}
	require.NoError(t, DB.Create(other).Error)
	space3, created3, err := GetOrCreateWildMonkeySpace(other.Id)
	require.NoError(t, err)
	assert.True(t, created3)
	assert.NotEqual(t, space.Id, space3.Id)
}

// spec 343：更新渠道时，内网上游判定必须用**本次请求**的 allow_private_upstream。
//
// 回归缺陷：原先用库里的旧值判断，用户在同一次请求里同时改「上游地址」和
// 「允许内网上游」会被误拒（明明勾了允许内网，仍报不能指向内网）。
func TestWildMonkeyUpdateChannelPrivateUpstreamUsesRequestValue(t *testing.T) {
	setupWildMonkeyTestDB(t)
	user := &User{Username: "wm-private", Status: common.UserStatusEnabled, AffCode: "aff-wm-priv"}
	require.NoError(t, DB.Create(user).Error)
	space, _, err := GetOrCreateWildMonkeySpace(user.Id)
	require.NoError(t, err)

	ch, err := CreateWildMonkeyChannel(user.Id, space.Id,
		"k", "https://up.example.com/v1", "sk-secret", "security", false, "", "none")
	require.NoError(t, err)

	// 旧值为 false 时，内网上游应被拒绝。
	_, err = UpdateWildMonkeyChannel(user.Id, ch.Id, map[string]any{
		"upstream": "http://127.0.0.1:8899/v1",
	})
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrWildMonkeyUpstreamPrivate)

	// 同一次请求里把 allow_private_upstream 打开 → 应放行。
	updated, err := UpdateWildMonkeyChannel(user.Id, ch.Id, map[string]any{
		"upstream":               "http://127.0.0.1:8899/v1",
		"allow_private_upstream": true,
	})
	require.NoError(t, err)
	assert.True(t, updated.AllowPrivateUpstream)
	assert.Equal(t, "http://127.0.0.1:8899/v1", updated.Upstream)
}

// spec 340：调用密钥只存 hash，验证走 hash 查找；上游 Key 加密后可回读。
func TestWildMonkeyAccessKeyLookupAndEncryption(t *testing.T) {
	setupWildMonkeyTestDB(t)
	user := &User{Username: "wm-key", Status: common.UserStatusEnabled, AffCode: "aff-wm-3"}
	require.NoError(t, DB.Create(user).Error)
	space, _, err := GetOrCreateWildMonkeySpace(user.Id)
	require.NoError(t, err)

	ch, err := CreateWildMonkeyChannel(user.Id, space.Id,
		"k", "https://up.example.com/v1", "sk-secret-upstream", "security", true, "", "none")
	require.NoError(t, err)

	// 上游 Key 不以明文落库
	assert.NotContains(t, ch.UpstreamKeyCipher, "sk-secret-upstream")
	// 但可以解出来（用户要能改回来）
	plain, err := DecryptWildMonkeyUpstreamKey(ch)
	require.NoError(t, err)
	assert.Equal(t, "sk-secret-upstream", plain)

	// 调用密钥：hash 查找
	accessKey, err := DecryptWildMonkeyAccessKey(ch)
	require.NoError(t, err)
	assert.True(t, len(accessKey) > len(WildMonkeyKeyPrefix))
	assert.Equal(t, WildMonkeyKeyPrefix, accessKey[:len(WildMonkeyKeyPrefix)])

	found, err := GetWildMonkeyChannelByAccessKey(accessKey)
	require.NoError(t, err)
	assert.Equal(t, ch.Id, found.Id)

	// 错误密钥找不到
	_, err = GetWildMonkeyChannelByAccessKey("wm-not-exist")
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrWildMonkeyChannelNotFound)
}

// spec 340：用量汇总口径正确。
func TestWildMonkeyUsageSummary(t *testing.T) {
	setupWildMonkeyTestDB(t)
	user := &User{Username: "wm-sum", Status: common.UserStatusEnabled, AffCode: "aff-wm-4"}
	require.NoError(t, DB.Create(user).Error)
	space, _, err := GetOrCreateWildMonkeySpace(user.Id)
	require.NoError(t, err)
	ch, err := CreateWildMonkeyChannel(user.Id, space.Id,
		"c", "https://up.example.com/v1", "sk", "security", true, "", "none")
	require.NoError(t, err)

	require.NoError(t, UpdateWildMonkeyChannelUsage(ch.Id, 1000, 2000, 500))
	require.NoError(t, UpdateWildMonkeyChannelUsage(ch.Id, 500, 1500, 250))

	summary, err := WildMonkeyUserSummary(user.Id)
	require.NoError(t, err)
	assert.Equal(t, int64(2), summary.Requests)
	assert.Equal(t, int64(1500), summary.BytesIn)
	assert.Equal(t, int64(3500), summary.BytesOut)
	assert.Equal(t, int64(750), summary.Quota)
	assert.Equal(t, int64(1), summary.Channels)
}

// spec 340：删除渠道后调用密钥失效。
func TestWildMonkeyDeleteChannel(t *testing.T) {
	setupWildMonkeyTestDB(t)
	user := &User{Username: "wm-del", Status: common.UserStatusEnabled, AffCode: "aff-wm-5"}
	require.NoError(t, DB.Create(user).Error)
	space, _, err := GetOrCreateWildMonkeySpace(user.Id)
	require.NoError(t, err)
	ch, err := CreateWildMonkeyChannel(user.Id, space.Id,
		"c", "https://up.example.com/v1", "sk", "security", true, "", "none")
	require.NoError(t, err)

	accessKey, err := DecryptWildMonkeyAccessKey(ch)
	require.NoError(t, err)

	require.NoError(t, DeleteWildMonkeyChannel(user.Id, ch.Id))
	_, err = GetWildMonkeyChannelByAccessKey(accessKey)
	require.Error(t, err, "删除后调用密钥应失效")

	// 删别人的渠道 → 找不到
	other := &User{Username: "wm-del2", Status: common.UserStatusEnabled, AffCode: "aff-wm-6"}
	require.NoError(t, DB.Create(other).Error)
	ch2, err := CreateWildMonkeyChannel(other.Id, space.Id,
		"c", "https://up.example.com/v1", "sk", "security", true, "", "none")
	require.NoError(t, err)
	err = DeleteWildMonkeyChannel(user.Id, ch2.Id)
	require.Error(t, err, "不能删别人的渠道")
}
