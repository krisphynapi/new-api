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
package controller

import (
	"errors"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ticket_setting"
)

// 工单系统（spec 315）
//
// 用户侧：建单、查看自己的工单、追加消息、关闭工单；建单时可选让机器人
// 先回一条（依据知识库）。
// 管理侧：查看全部工单、回复、改状态。

// currentUsername 取用户名，失败时返回空串（工单展示不因用户名缺失而失败）。
func currentUsername(userID int) string {
	username, err := model.GetUsernameById(userID, false)
	if err != nil {
		return ""
	}
	return username
}

// ticketBotSettingSnapshot 返回机器人配置快照。
func ticketBotSettingSnapshot() ticket_setting.TicketBotSetting {
	return ticket_setting.GetSetting()
}

type ticketCreateRequest struct {
	Subject    string   `json:"subject"`
	Category   string   `json:"category"`
	Content    string   `json:"content"`
	RequestId  string   `json:"request_id"`
	OccurredAt int64    `json:"occurred_at"`
	Images     []string `json:"images"`
	// AskBot 是否在建单时让机器人先回一条。
	AskBot bool `json:"ask_bot"`
}

type ticketReplyRequest struct {
	Content string `json:"content"`
}

type ticketStatusRequest struct {
	Status string `json:"status"`
}

type ticketMessagePayload struct {
	Id         int    `json:"id"`
	AuthorKind string `json:"author_kind"`
	AuthorId   int    `json:"author_id"`
	AuthorName string `json:"author_name"`
	Content    string `json:"content"`
	BotMatched int    `json:"bot_matched"`
	CreatedAt  int64  `json:"created_at"`
}

type ticketDetailPayload struct {
	Id         int                    `json:"id"`
	Subject    string                 `json:"subject"`
	Category   string                 `json:"category"`
	Status     string                 `json:"status"`
	RequestId  string                 `json:"request_id"`
	OccurredAt int64                  `json:"occurred_at"`
	Images     []string               `json:"images"`
	CreatedAt  int64                  `json:"created_at"`
	UpdatedAt  int64                  `json:"updated_at"`
	Messages   []ticketMessagePayload `json:"messages"`
}

func toTicketDetail(ticket *model.SupportTicket, messages []*model.SupportTicketMessage) ticketDetailPayload {
	payload := ticketDetailPayload{
		Id:         ticket.Id,
		Subject:    ticket.Subject,
		Category:   ticket.Category,
		Status:     ticket.Status,
		RequestId:  ticket.RequestId,
		OccurredAt: ticket.OccurredAt,
		Images:     decodeTicketImages(ticket.Images),
		CreatedAt:  ticket.CreatedAt,
		UpdatedAt:  ticket.UpdatedAt,
		Messages:   make([]ticketMessagePayload, 0, len(messages)),
	}
	for _, message := range messages {
		payload.Messages = append(payload.Messages, ticketMessagePayload{
			Id:         message.Id,
			AuthorKind: message.AuthorKind,
			AuthorId:   message.AuthorId,
			AuthorName: message.AuthorName,
			Content:    message.Content,
			BotMatched: message.BotMatched,
			CreatedAt:  message.CreatedAt,
		})
	}
	return payload
}

// GetUserTickets 列出当前用户的工单。
func GetUserTickets(c *gin.Context) {
	identity, ok := requireBrowserSession(c)
	if !ok {
		return
	}
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", "20"))
	status := c.Query("status")

	tickets, total, err := model.ListUserSupportTickets(identity.UserID, status, page, size)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, gin.H{
		"items": tickets,
		"total": total,
		"page":  page,
		"size":  size,
	})
}

// GetUserTicket 查看自己的工单详情（含消息）。
func GetUserTicket(c *gin.Context) {
	identity, ok := requireBrowserSession(c)
	if !ok {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	ticket, err := model.GetUserSupportTicket(identity.UserID, id)
	if errors.Is(err, model.ErrTicketNotFound) {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	messages, err := model.ListSupportTicketMessages(ticket.Id)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	_ = model.ClearSupportTicketUnread(ticket.Id, false)
	common.ApiSuccess(c, toTicketDetail(ticket, messages))
}

// CreateUserTicket 创建工单，可选让机器人先回一条。
func CreateUserTicket(c *gin.Context) {
	identity, ok := requireBrowserSession(c)
	if !ok {
		return
	}
	var req ticketCreateRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "请求参数无效")
		return
	}
	subject, ok := model.NormalizeTicketSubject(req.Subject)
	if !ok {
		common.ApiErrorMsg(c, "标题不能为空或过长")
		return
	}
	content, ok := model.NormalizeTicketContent(req.Content)
	if !ok {
		common.ApiErrorMsg(c, "内容不能为空或过长")
		return
	}
	images, ok := normalizeTicketImages(req.Images)
	if !ok {
		common.ApiErrorMsg(c, "附件图片无效")
		return
	}
	username := currentUsername(identity.UserID)
	ticket := &model.SupportTicket{
		UserId:     identity.UserID,
		Username:   username,
		Subject:    subject,
		Category:   model.NormalizeTicketCategory(req.Category),
		Status:     model.TicketStatusOpen,
		RequestId:  req.RequestId,
		OccurredAt: req.OccurredAt,
		Images:     encodeTicketImages(images),
	}
	first := &model.SupportTicketMessage{
		AuthorKind: model.TicketMessageAuthor,
		AuthorId:   identity.UserID,
		AuthorName: username,
		Content:    content,
	}
	if err := model.CreateSupportTicket(ticket, first); err != nil {
		if errors.Is(err, model.ErrTicketLimit) {
			common.ApiErrorMsg(c, "未处理的工单过多，请先关闭部分工单后再提交")
			return
		}
		common.ApiErrorMsg(c, err.Error())
		return
	}
	_ = model.AddSupportTicketUnread(ticket.Id, 0, 1)

	// 机器人可选地先回一条：失败不影响建单本身。
	if req.AskBot {
		appendTicketBotReply(c, ticket, subject+" "+content, ticket.Category)
	}

	messages, err := model.ListSupportTicketMessages(ticket.Id)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, toTicketDetail(ticket, messages))
}

// appendTicketBotReply 让机器人针对问题生成一条回复并落库。
func appendTicketBotReply(c *gin.Context, ticket *model.SupportTicket, question, category string) {
	setting := ticketBotSettingSnapshot()
	if !setting.IsConfigured() {
		return
	}
	answer, err := service.AnswerTicketQuestion(c.Request.Context(), question, category)
	if err != nil {
		common.SysError("ticket bot answer failed: " + err.Error())
		return
	}
	if answer == nil || answer.Content == "" {
		return
	}
	message := &model.SupportTicketMessage{
		TicketId:   ticket.Id,
		AuthorKind: model.TicketMessageBot,
		AuthorName: "客服机器人",
		Content:    answer.Content,
		BotMatched: answer.Matched,
	}
	if err := model.AddSupportTicketMessage(message); err != nil {
		common.SysError("ticket bot message persist failed: " + err.Error())
	}
}

// ReplyUserTicket 用户在工单里追问。
func ReplyUserTicket(c *gin.Context) {
	identity, ok := requireBrowserSession(c)
	if !ok {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	if _, err := model.GetUserSupportTicket(identity.UserID, id); err != nil {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	var req ticketReplyRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "请求参数无效")
		return
	}
	content, ok := model.NormalizeTicketContent(req.Content)
	if !ok {
		common.ApiErrorMsg(c, "回复内容不能为空或过长")
		return
	}
	message := &model.SupportTicketMessage{
		TicketId:   id,
		AuthorKind: model.TicketMessageAuthor,
		AuthorId:   identity.UserID,
		AuthorName: currentUsername(identity.UserID),
		Content:    content,
	}
	if err := model.AddSupportTicketMessage(message); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	_ = model.AddSupportTicketUnread(id, 0, 1)
	common.ApiSuccess(c, nil)
}

// CloseUserTicket 用户关闭自己的工单。
func CloseUserTicket(c *gin.Context) {
	identity, ok := requireBrowserSession(c)
	if !ok {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	if _, err := model.GetUserSupportTicket(identity.UserID, id); err != nil {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	ticket, err := model.UpdateSupportTicketStatus(id, model.TicketStatusClosed)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, ticket)
}

// AskTicketBot 让机器人单独回答一次问题（不落工单），用于"先问问机器人"。
func AskTicketBot(c *gin.Context) {
	if _, ok := requireBrowserSession(c); !ok {
		return
	}
	var req ticketReplyRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "请求参数无效")
		return
	}
	question, ok := model.NormalizeTicketContent(req.Content)
	if !ok {
		common.ApiErrorMsg(c, "问题不能为空或过长")
		return
	}
	if !ticketBotSettingSnapshot().IsConfigured() {
		common.ApiErrorMsg(c, "客服机器人暂未启用")
		return
	}
	answer, err := service.AnswerTicketQuestion(c.Request.Context(), question, "")
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, answer)
}

// ---- 管理端 ----

// AdminListTickets 管理端列出工单。
func AdminListTickets(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", "20"))
	status := c.Query("status")
	keyword := c.Query("keyword")

	tickets, total, err := model.ListSupportTickets(status, keyword, page, size)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, gin.H{
		"items": tickets,
		"total": total,
		"page":  page,
		"size":  size,
	})
}

// AdminGetTicket 管理端查看工单详情。
func AdminGetTicket(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	ticket, err := model.GetSupportTicket(id)
	if errors.Is(err, model.ErrTicketNotFound) {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	messages, err := model.ListSupportTicketMessages(ticket.Id)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	_ = model.ClearSupportTicketUnread(ticket.Id, true)
	common.ApiSuccess(c, toTicketDetail(ticket, messages))
}

// GetTicketUnread 当前用户工单的用户侧未读数（导航消息气泡）。
func GetTicketUnread(c *gin.Context) {
	identity, ok := requireBrowserSession(c)
	if !ok {
		return
	}
	common.ApiSuccess(c, gin.H{"count": model.SumUserTicketUnread(identity.UserID)})
}

// AdminGetTicketUnread 管理员侧工单未读数。
func AdminGetTicketUnread(c *gin.Context) {
	common.ApiSuccess(c, gin.H{"count": model.SumAdminTicketUnread()})
}

// AdminReplyTicket 管理端回复工单。
func AdminReplyTicket(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	if _, err := model.GetSupportTicket(id); err != nil {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	var req ticketReplyRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "请求参数无效")
		return
	}
	content, ok := model.NormalizeTicketContent(req.Content)
	if !ok {
		common.ApiErrorMsg(c, "回复内容不能为空或过长")
		return
	}
	username := c.GetString("username")
	message := &model.SupportTicketMessage{
		TicketId:   id,
		AuthorKind: model.TicketMessageAuthor,
		AuthorId:   c.GetInt("id"),
		AuthorName: username,
		Content:    content,
	}
	if err := model.AddSupportTicketMessage(message); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	_ = model.AddSupportTicketUnread(id, 1, 0)
	_ = model.ClearSupportTicketUnread(id, true)
	// 管理员回复后自动进入"处理中"，避免停留在"待处理"造成遗漏。
	if ticket, err := model.GetSupportTicket(id); err == nil && ticket.Status == model.TicketStatusOpen {
		model.UpdateSupportTicketStatus(id, model.TicketStatusProcessing)
	}
	common.ApiSuccess(c, nil)
}

// AdminUpdateTicketStatus 管理端修改工单状态。
func AdminUpdateTicketStatus(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "工单不存在")
		return
	}
	var req ticketStatusRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "请求参数无效")
		return
	}
	ticket, err := model.UpdateSupportTicketStatus(id, req.Status)
	if errors.Is(err, model.ErrTicketInvalidStatus) {
		common.ApiErrorMsg(c, "工单状态不合法")
		return
	}
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, ticket)
}

// ---- 知识库 ----

type ticketKnowledgePayload struct {
	Id       int    `json:"id"`
	Title    string `json:"title"`
	Content  string `json:"content"`
	Keywords string `json:"keywords"`
	Category string `json:"category"`
	Enabled  bool   `json:"enabled"`
	HitCount int    `json:"hit_count"`
}

// AdminListTicketKnowledge 管理端列出知识库条目。
func AdminListTicketKnowledge(c *gin.Context) {
	entries, err := model.ListTicketKnowledge(c.Query("category"))
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, entries)
}

// AdminCreateTicketKnowledge 管理端新增知识条目。
func AdminCreateTicketKnowledge(c *gin.Context) {
	var req ticketKnowledgePayload
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "请求参数无效")
		return
	}
	title, content, keywords, category, ok := model.NormalizeTicketKnowledge(
		req.Title, req.Content, req.Keywords, req.Category)
	if !ok {
		common.ApiErrorMsg(c, "标题或内容不能为空或过长")
		return
	}
	entry := &model.TicketKnowledge{
		Title:    title,
		Content:  content,
		Keywords: keywords,
		Category: category,
		Enabled:  true,
	}
	if err := model.CreateTicketKnowledge(entry); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, entry)
}

// AdminUpdateTicketKnowledge 管理端更新知识条目。
func AdminUpdateTicketKnowledge(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "知识条目不存在")
		return
	}
	var req ticketKnowledgePayload
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "请求参数无效")
		return
	}
	title, content, keywords, category, ok := model.NormalizeTicketKnowledge(
		req.Title, req.Content, req.Keywords, req.Category)
	if !ok {
		common.ApiErrorMsg(c, "标题或内容不能为空或过长")
		return
	}
	entry, err := model.UpdateTicketKnowledge(id, title, content, keywords, category, req.Enabled)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, entry)
}

// AdminDeleteTicketKnowledge 管理端删除知识条目。
func AdminDeleteTicketKnowledge(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "知识条目不存在")
		return
	}
	if err := model.DeleteTicketKnowledge(id); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, nil)
}

// AdminSearchTicketKnowledge 管理端试跑知识检索。
func AdminSearchTicketKnowledge(c *gin.Context) {
	query := c.Query("query")
	if query == "" {
		common.ApiSuccess(c, []any{})
		return
	}
	entries, err := model.SearchTicketKnowledge(query, c.Query("category"), 5)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, entries)
}
