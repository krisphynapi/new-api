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

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/QuantumNous/new-api/common"
)

func setupTicketTest(t *testing.T) {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(
		&SupportTicket{}, &SupportTicketMessage{}, &TicketKnowledge{},
	))
	DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
}

func TestCreateSupportTicketStoresFirstMessage(t *testing.T) {
	setupTicketTest(t)

	ticket := &SupportTicket{
		UserId:   7,
		Username: "alice",
		Subject:  "额度没有到账",
		Category: TicketCategoryBilling,
		Status:   TicketStatusOpen,
	}
	first := &SupportTicketMessage{
		AuthorKind: TicketMessageAuthor,
		AuthorId:   7,
		AuthorName: "alice",
		Content:    "我昨天充值了但余额没变",
	}
	require.NoError(t, CreateSupportTicket(ticket, first))
	assert.NotZero(t, ticket.Id)
	assert.Equal(t, ticket.Id, first.TicketId)

	messages, err := ListSupportTicketMessages(ticket.Id)
	require.NoError(t, err)
	require.Len(t, messages, 1)
	assert.Equal(t, "我昨天充值了但余额没变", messages[0].Content)
}

func TestCreateSupportTicketRejectsTooManyOpenTickets(t *testing.T) {
	setupTicketTest(t)

	for i := 0; i < TicketPerUserLimit; i++ {
		ticket := &SupportTicket{UserId: 3, Subject: "问题", Status: TicketStatusOpen}
		message := &SupportTicketMessage{AuthorKind: TicketMessageAuthor, Content: "内容"}
		require.NoError(t, CreateSupportTicket(ticket, message))
	}
	overflow := &SupportTicket{UserId: 3, Subject: "再来一个", Status: TicketStatusOpen}
	message := &SupportTicketMessage{AuthorKind: TicketMessageAuthor, Content: "内容"}
	err := CreateSupportTicket(overflow, message)
	assert.ErrorIs(t, err, ErrTicketLimit)
}

func TestGetUserSupportTicketHidesOtherUsersTickets(t *testing.T) {
	setupTicketTest(t)

	ticket := &SupportTicket{UserId: 10, Subject: "我的工单", Status: TicketStatusOpen}
	require.NoError(t, CreateSupportTicket(ticket,
		&SupportTicketMessage{AuthorKind: TicketMessageAuthor, Content: "内容"}))

	_, err := GetUserSupportTicket(11, ticket.Id)
	assert.ErrorIs(t, err, ErrTicketNotFound, "别人的工单必须表现为不存在")

	found, err := GetUserSupportTicket(10, ticket.Id)
	require.NoError(t, err)
	assert.Equal(t, "我的工单", found.Subject)
}

func TestAddSupportTicketMessageRefreshesTicketTime(t *testing.T) {
	setupTicketTest(t)

	ticket := &SupportTicket{UserId: 5, Subject: "标题", Status: TicketStatusOpen}
	require.NoError(t, CreateSupportTicket(ticket,
		&SupportTicketMessage{AuthorKind: TicketMessageAuthor, Content: "首条"}))
	before := ticket.UpdatedAt

	require.NoError(t, AddSupportTicketMessage(&SupportTicketMessage{
		TicketId:   ticket.Id,
		AuthorKind: TicketMessageBot,
		AuthorName: "客服机器人",
		Content:    "机器人回复",
		BotMatched: 2,
	}))

	refreshed, err := GetSupportTicket(ticket.Id)
	require.NoError(t, err)
	assert.GreaterOrEqual(t, refreshed.UpdatedAt, before)
	assert.NotZero(t, refreshed.LastReplyAt)

	messages, err := ListSupportTicketMessages(ticket.Id)
	require.NoError(t, err)
	require.Len(t, messages, 2)
	assert.Equal(t, TicketMessageBot, messages[1].AuthorKind)
	assert.Equal(t, 2, messages[1].BotMatched)
}

func TestUpdateSupportTicketStatusRejectsUnknownStatus(t *testing.T) {
	setupTicketTest(t)

	ticket := &SupportTicket{UserId: 9, Subject: "标题", Status: TicketStatusOpen}
	require.NoError(t, CreateSupportTicket(ticket,
		&SupportTicketMessage{AuthorKind: TicketMessageAuthor, Content: "内容"}))

	_, err := UpdateSupportTicketStatus(ticket.Id, "not-a-status")
	assert.ErrorIs(t, err, ErrTicketInvalidStatus)

	updated, err := UpdateSupportTicketStatus(ticket.Id, TicketStatusResolved)
	require.NoError(t, err)
	assert.Equal(t, TicketStatusResolved, updated.Status)
}

func TestAddSupportTicketUnreadAccumulatesAndClamps(t *testing.T) {
	setupTicketTest(t)
	ticket := &SupportTicket{UserId: 9, Subject: "Unread ticket", Status: TicketStatusOpen}
	require.NoError(t, CreateSupportTicket(ticket,
		&SupportTicketMessage{AuthorKind: TicketMessageAuthor, Content: "First message"}))

	require.NoError(t, AddSupportTicketUnread(ticket.Id, 2, 3))
	require.NoError(t, AddSupportTicketUnread(ticket.Id, 1, -4))
	require.NoError(t, AddSupportTicketUnread(ticket.Id, 0, 1))
	updated, err := GetSupportTicket(ticket.Id)
	require.NoError(t, err)
	assert.Equal(t, 3, updated.UserUnread)
	assert.Equal(t, 1, updated.AdminUnread)
}

func TestListSupportTicketsFiltersByStatusAndKeyword(t *testing.T) {
	setupTicketTest(t)

	open := &SupportTicket{UserId: 1, Username: "a", Subject: "计费问题", Status: TicketStatusOpen}
	require.NoError(t, CreateSupportTicket(open,
		&SupportTicketMessage{AuthorKind: TicketMessageAuthor, Content: "内容"}))
	resolved := &SupportTicket{UserId: 2, Username: "b", Subject: "登录问题", Status: TicketStatusResolved}
	require.NoError(t, CreateSupportTicket(resolved,
		&SupportTicketMessage{AuthorKind: TicketMessageAuthor, Content: "内容"}))

	openOnly, total, err := ListSupportTickets(TicketStatusOpen, "", 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(1), total)
	require.Len(t, openOnly, 1)
	assert.Equal(t, "计费问题", openOnly[0].Subject)

	byKeyword, total, err := ListSupportTickets("", "登录", 1, 20)
	require.NoError(t, err)
	assert.Equal(t, int64(1), total)
	require.Len(t, byKeyword, 1)
	assert.Equal(t, "登录问题", byKeyword[0].Subject)
}

func TestNormalizeTicketInputs(t *testing.T) {
	subject, ok := NormalizeTicketSubject("  额度问题  ")
	assert.True(t, ok)
	assert.Equal(t, "额度问题", subject)

	_, ok = NormalizeTicketSubject("   ")
	assert.False(t, ok, "空标题必须被拒绝")

	long := make([]rune, TicketSubjectMaxLen+1)
	_, ok = NormalizeTicketSubject(string(long))
	assert.False(t, ok, "超长标题必须被拒绝")

	content, ok := NormalizeTicketContent(" 正文 ")
	assert.True(t, ok)
	assert.Equal(t, "正文", content)

	assert.Equal(t, TicketCategoryBilling, NormalizeTicketCategory("billing"))
	assert.Equal(t, TicketCategoryOther, NormalizeTicketCategory("unknown"))
	assert.Equal(t, TicketCategoryOther, NormalizeTicketCategory(""))
}
