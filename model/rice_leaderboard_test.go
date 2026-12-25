package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetRiceDailyLeaderboard(t *testing.T) {
	setupRiceModelTestDB(t)
	require.NoError(t, DB.AutoMigrate(&User{}))
	date, _ := riceToday()
	users := []User{
		{Id: 1, Username: "alice", Password: "password123", DisplayName: "Alice", Role: 1, Status: 1, AffCode: "aff1"},
		{Id: 2, Username: "bob", Password: "password123", Role: 1, Status: 1, AffCode: "aff2"},
		{Id: 3, Username: "carol", Password: "password123", DisplayName: "Carol", Role: 1, Status: 1, AffCode: "aff3"},
	}
	require.NoError(t, DB.Create(&users).Error)
	balances := []RiceBalance{
		{UserId: 1, DailyDate: date, DailyTotalUsedTokens: 500},
		{UserId: 2, DailyDate: date, DailyTotalUsedTokens: 900},
		{UserId: 3, DailyDate: date, DailyTotalUsedTokens: 100},
		// 零消耗不应上榜（管理员的每日消耗会被清零）
		{UserId: 4, DailyDate: date, DailyTotalUsedTokens: 0},
	}
	require.NoError(t, DB.Create(&balances).Error)

	res, err := GetRiceDailyLeaderboard(1, 20)
	require.NoError(t, err)
	require.Len(t, res.Items, 3)
	assert.Equal(t, "bob", res.Items[0].Name)
	assert.EqualValues(t, 900, res.Items[0].UsedTokens)
	assert.False(t, res.Items[0].IsMe)
	assert.Equal(t, "Alice", res.Items[1].Name)
	assert.Equal(t, 2, res.Items[1].Rank)
	assert.True(t, res.Items[1].IsMe)
	assert.Equal(t, "Carol", res.Items[2].Name)
	require.NotNil(t, res.Me)
	assert.Equal(t, 2, res.Me.Rank)

	// 榜外用户仍能看到自己的名次
	outside, err := GetRiceDailyLeaderboard(3, 1)
	require.NoError(t, err)
	require.Len(t, outside.Items, 1)
	assert.Equal(t, "bob", outside.Items[0].Name)
	require.NotNil(t, outside.Me)
	assert.Equal(t, 3, outside.Me.Rank)
	assert.True(t, outside.Me.IsMe)
}
