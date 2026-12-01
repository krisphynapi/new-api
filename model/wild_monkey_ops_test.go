package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupWildMonkeyOpsTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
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

// TestGetWildMonkeyOpsOverview 总览应统计渠道数、用户数、请求与计费。
func TestGetWildMonkeyOpsOverview(t *testing.T) {
	setupWildMonkeyOpsTestDB(t)

	user := &User{Username: "ops-user", Status: common.UserStatusEnabled, AffCode: "aff-ops-1"}
	require.NoError(t, DB.Create(user).Error)
	space := &WildMonkeySpace{UserId: user.Id}
	require.NoError(t, DB.Create(space).Error)

	channel := &WildMonkeyChannel{
		UserId: user.Id, SpaceId: space.Id, Name: "ch", Upstream: "https://up.example.com/v1",
		Enabled: true, Requests: 5, TrafficIn: 100, TrafficOut: 200, QuotaConsumed: 7,
	}
	require.NoError(t, DB.Create(channel).Error)

	// 窗口内两条 usage：一条成功一条失败
	require.NoError(t, DB.Create(&WildMonkeyUsage{
		UserId: user.Id, ChannelId: channel.Id, BytesIn: 100, BytesOut: 200,
		Quota: 7, Status: "success",
	}).Error)
	require.NoError(t, DB.Create(&WildMonkeyUsage{
		UserId: user.Id, ChannelId: channel.Id, BytesIn: 10, BytesOut: 20,
		Quota: 1, Status: "upstream_error", Error: "boom",
	}).Error)

	overview, err := GetWildMonkeyOpsOverview(WildMonkeyOpsQuery{WindowHours: 24})
	require.NoError(t, err)

	assert.Equal(t, int64(1), overview.Channels)
	assert.Equal(t, int64(1), overview.EnabledChannels)
	assert.Equal(t, int64(1), overview.Spaces)
	assert.Equal(t, int64(1), overview.ActiveUsers)
	assert.Equal(t, int64(2), overview.Requests)
	assert.Equal(t, int64(1), overview.FailedRequests)
	assert.Equal(t, int64(110), overview.BytesIn)
	assert.Equal(t, int64(220), overview.BytesOut)
	assert.Equal(t, int64(8), overview.Quota)
	assert.Equal(t, int64(7), overview.TotalQuota, "渠道上的累计计费")
}

// TestListWildMonkeyOpsUsers 用户排行应带用户名并按计费降序。
func TestListWildMonkeyOpsUsers(t *testing.T) {
	setupWildMonkeyOpsTestDB(t)

	alice := &User{Username: "alice", Status: common.UserStatusEnabled, AffCode: "aff-ops-a"}
	require.NoError(t, DB.Create(alice).Error)
	bob := &User{Username: "bob", Status: common.UserStatusEnabled, AffCode: "aff-ops-b"}
	require.NoError(t, DB.Create(bob).Error)

	aliceCh := &WildMonkeyChannel{UserId: alice.Id, Name: "a", Upstream: "https://a/v1", Enabled: true, QuotaConsumed: 100}
	require.NoError(t, DB.Create(aliceCh).Error)
	bobCh := &WildMonkeyChannel{UserId: bob.Id, Name: "b", Upstream: "https://b/v1", Enabled: true, QuotaConsumed: 500}
	require.NoError(t, DB.Create(bobCh).Error)

	users, err := ListWildMonkeyOpsUsers(WildMonkeyOpsQuery{Limit: 10})
	require.NoError(t, err)
	require.Len(t, users, 2)
	assert.Equal(t, "bob", users[0].Username, "按计费降序")
	assert.Equal(t, int64(500), users[0].Quota)
	assert.Equal(t, "alice", users[1].Username)
}

// TestListWildMonkeyOpsChannels 渠道明细应带归属用户名。
func TestListWildMonkeyOpsChannels(t *testing.T) {
	setupWildMonkeyOpsTestDB(t)

	user := &User{Username: "carol", Status: common.UserStatusEnabled, AffCode: "aff-ops-c"}
	require.NoError(t, DB.Create(user).Error)
	channel := &WildMonkeyChannel{
		UserId: user.Id, Name: "ch1", Upstream: "https://up.example.com/v1",
		Enabled: true, Requests: 9, QuotaConsumed: 42,
	}
	require.NoError(t, DB.Create(channel).Error)

	channels, err := ListWildMonkeyOpsChannels(WildMonkeyOpsQuery{Limit: 10})
	require.NoError(t, err)
	require.Len(t, channels, 1)
	assert.Equal(t, "carol", channels[0].Username)
	assert.Equal(t, int64(9), channels[0].Requests)
	assert.Equal(t, int64(42), channels[0].Quota)
}

// TestListWildMonkeyOpsFailures 失败原因应按次数降序，且只含失败请求。
func TestListWildMonkeyOpsFailures(t *testing.T) {
	setupWildMonkeyOpsTestDB(t)

	user := &User{Username: "fail-user", Status: common.UserStatusEnabled, AffCode: "aff-ops-f"}
	require.NoError(t, DB.Create(user).Error)

	require.NoError(t, DB.Create(&WildMonkeyUsage{
		UserId: user.Id, Status: "upstream_error", Error: "upstream HTTP 503",
	}).Error)
	require.NoError(t, DB.Create(&WildMonkeyUsage{
		UserId: user.Id, Status: "upstream_error", Error: "upstream HTTP 503",
	}).Error)
	require.NoError(t, DB.Create(&WildMonkeyUsage{
		UserId: user.Id, Status: "upstream_error", Error: "upstream HTTP 404",
	}).Error)
	require.NoError(t, DB.Create(&WildMonkeyUsage{
		UserId: user.Id, Status: "success", Error: "",
	}).Error)

	failures, err := ListWildMonkeyOpsFailures(WildMonkeyOpsQuery{WindowHours: 24, Limit: 10})
	require.NoError(t, err)
	require.Len(t, failures, 2, "成功的请求不应计入失败原因")
	assert.Equal(t, "upstream HTTP 503", failures[0].Error)
	assert.Equal(t, int64(2), failures[0].Count)
	assert.Equal(t, "upstream HTTP 404", failures[1].Error)
	assert.Equal(t, int64(1), failures[1].Count)
}

// TestListWildMonkeyOpsUpstreams 上游聚合：同一上游的多个渠道应合并统计。
func TestListWildMonkeyOpsUpstreams(t *testing.T) {
	setupWildMonkeyOpsTestDB(t)

	alice := &User{Username: "up-alice", Status: common.UserStatusEnabled, AffCode: "aff-ops-u1"}
	require.NoError(t, DB.Create(alice).Error)
	bob := &User{Username: "up-bob", Status: common.UserStatusEnabled, AffCode: "aff-ops-u2"}
	require.NoError(t, DB.Create(bob).Error)

	// 同一个上游，两个用户各配一个渠道
	require.NoError(t, DB.Create(&WildMonkeyChannel{
		UserId: alice.Id, Name: "a1", Upstream: "https://shared.example.com/v1",
		Enabled: true, Requests: 10, TrafficIn: 100, TrafficOut: 200, QuotaConsumed: 50,
	}).Error)
	require.NoError(t, DB.Create(&WildMonkeyChannel{
		UserId: bob.Id, Name: "b1", Upstream: "https://shared.example.com/v1",
		Enabled: true, Requests: 4, TrafficIn: 40, TrafficOut: 80, QuotaConsumed: 20,
	}).Error)
	// 另一个上游
	require.NoError(t, DB.Create(&WildMonkeyChannel{
		UserId: alice.Id, Name: "a2", Upstream: "https://other.example.com/v1",
		Enabled: true, Requests: 1, QuotaConsumed: 5,
	}).Error)

	upstreams, err := ListWildMonkeyOpsUpstreams(WildMonkeyOpsQuery{Limit: 10})
	require.NoError(t, err)
	require.Len(t, upstreams, 2)

	assert.Equal(t, "https://shared.example.com/v1", upstreams[0].Upstream)
	assert.Equal(t, int64(2), upstreams[0].Channels)
	assert.Equal(t, int64(2), upstreams[0].Users, "两个用户共用同一个上游")
	assert.Equal(t, int64(14), upstreams[0].Requests)
	assert.Equal(t, int64(70), upstreams[0].Quota)
}
