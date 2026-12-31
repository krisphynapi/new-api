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
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupResourceMatchDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&User{}, &ResourceMatch{}, &ResourceMatchMessage{}))
	old := DB
	DB = db
	t.Cleanup(func() { DB = old })
	return db
}

func TestResourceMatchUnreadIsTrackedPerSide(t *testing.T) {
	db := setupResourceMatchDB(t)
	now := common.GetTimestamp()
	require.NoError(t, db.Create(&ResourceMatch{
		UserId: 7, Role: ResourceMatchRoleUpstream, Region: "HK", Content: "c1",
		Status: ResourceMatchStatusNew, UserUnread: 2, AdminUnread: 0, CreatedAt: now, UpdatedAt: now,
	}).Error)
	require.NoError(t, db.Create(&ResourceMatch{
		UserId: 7, Role: ResourceMatchRoleDownstream, Region: "HK", Content: "c2",
		Status: ResourceMatchStatusNew, UserUnread: 1, AdminUnread: 3, CreatedAt: now, UpdatedAt: now,
	}).Error)
	require.NoError(t, db.Create(&ResourceMatch{
		UserId: 8, Role: ResourceMatchRolePasserby, Region: "SG", Content: "c3",
		Status: ResourceMatchStatusNew, UserUnread: 4, AdminUnread: 5, CreatedAt: now, UpdatedAt: now,
	}).Error)

	assert.Equal(t, int64(3), SumResourceMatchUnread(ResourceMatchAuthorUser, 7))
	assert.Equal(t, int64(4), SumResourceMatchUnread(ResourceMatchAuthorUser, 8))
	assert.Equal(t, int64(8), SumResourceMatchUnread(ResourceMatchAuthorAdmin, 0))

	var first ResourceMatch
	require.NoError(t, db.Where("user_id = ? AND content = ?", 7, "c1").First(&first).Error)
	require.NoError(t, ClearResourceMatchUnread(first.Id, ResourceMatchAuthorUser))
	require.NoError(t, db.First(&first, first.Id).Error)
	assert.Equal(t, 0, first.UserUnread, "user unread is cleared")
	assert.Equal(t, 0, first.AdminUnread, "clearing user unread must not touch the admin side")

	require.NoError(t, ClearResourceMatchUnread(first.Id, ResourceMatchAuthorAdmin))
	require.NoError(t, db.First(&first, first.Id).Error)
	assert.Equal(t, 0, first.AdminUnread)
	assert.Equal(t, int64(1), SumResourceMatchUnread(ResourceMatchAuthorUser, 7))
}

func TestResourceMatchListsFillMessageCounts(t *testing.T) {
	db := setupResourceMatchDB(t)
	now := common.GetTimestamp()
	first := ResourceMatch{
		UserId: 11, Role: ResourceMatchRoleUpstream, Region: "HK", Content: "first",
		Status: ResourceMatchStatusNew, CreatedAt: now, UpdatedAt: now,
	}
	second := ResourceMatch{
		UserId: 11, Role: ResourceMatchRoleUpstream, Region: "HK", Content: "second",
		Status: ResourceMatchStatusFollowed, CreatedAt: now, UpdatedAt: now,
	}
	require.NoError(t, db.Create(&first).Error)
	require.NoError(t, db.Create(&second).Error)
	require.NoError(t, db.Create(&ResourceMatchMessage{
		MatchId: first.Id, AuthorId: 11, AuthorRole: ResourceMatchAuthorUser, Content: "hi", CreatedAt: now,
	}).Error)
	require.NoError(t, db.Create(&ResourceMatchMessage{
		MatchId: first.Id, AuthorId: 1, AuthorRole: ResourceMatchAuthorAdmin, Content: "hello", CreatedAt: now + 1,
	}).Error)
	require.NoError(t, db.Create(&ResourceMatchMessage{
		MatchId: first.Id, AuthorId: 11, AuthorRole: ResourceMatchAuthorUser, Content: "thanks", CreatedAt: now + 2,
	}).Error)

	rows, err := ListResourceMatchesByUser(11, 10)
	require.NoError(t, err)
	require.Len(t, rows, 2)
	byId := map[int]ResourceMatch{}
	for _, row := range rows {
		byId[row.Id] = row
	}
	assert.Equal(t, int64(3), byId[first.Id].MessageCount)
	assert.Equal(t, int64(0), byId[second.Id].MessageCount)

	adminRows, total, err := AdminListResourceMatches("", "", 1, 10)
	require.NoError(t, err)
	assert.Equal(t, int64(2), total)
	adminById := map[int]ResourceMatch{}
	for _, row := range adminRows {
		adminById[row.Id] = row
	}
	assert.Equal(t, int64(3), adminById[first.Id].MessageCount)
	assert.Equal(t, int64(0), adminById[second.Id].MessageCount)

	messages, err := ListResourceMatchMessages(first.Id)
	require.NoError(t, err)
	require.Len(t, messages, 3)
	assert.Equal(t, "hi", messages[0].Content)
	assert.Equal(t, "hello", messages[1].Content)
	assert.Equal(t, "thanks", messages[2].Content)
	assert.Equal(t, ResourceMatchAuthorAdmin, messages[1].AuthorRole)

	empty, err := ListResourceMatchMessages(second.Id)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Len(t, empty, 0)
}
