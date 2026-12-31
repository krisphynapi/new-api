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
	"net/url"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// 资源对接（个人中心「资源对接」页面）
//
// 用户提交上游/下游/路人身份的资源对接信息，管理员在页面「对接管理」页签或
// 通过 /api/resource-match/admin/* 查看并更新处理状态。所有读写均为参数化 SQL；
// 内容按纯文本存储，前端只用文本节点渲染（不使用 innerHTML），避免 XSS。

const (
	resourceMatchMaxContentRunes = 2000
	resourceMatchMaxRegionRunes  = 64
	resourceMatchMaxURLLength    = 500
)

type resourceMatchCreatePayload struct {
	Role        string `json:"role"`
	Region      string `json:"region"`
	ResourceUrl string `json:"resource_url"`
	Content     string `json:"content"`
	Anonymous   bool   `json:"anonymous"`
}

type resourceMatchStatusPayload struct {
	Status string `json:"status"`
}

type resourceMatchMessagePayload struct {
	Content string `json:"content"`
}

// normalizeResourceMatchText 清理控制字符（保留换行与 Tab）并去除首尾空白。
func normalizeResourceMatchText(raw string) string {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	var b strings.Builder
	b.Grow(len(raw))
	for _, r := range raw {
		if r == '\n' || r == '\t' {
			b.WriteRune(r)
			continue
		}
		if r == '\u00a0' {
			b.WriteRune(' ')
			continue
		}
		if unicode.IsControl(r) {
			continue
		}
		b.WriteRune(r)
	}
	return strings.TrimSpace(b.String())
}

// validateResourceMatchURL 校验选填的资源地址：只接受 http/https 绝对 URL，拒绝 javascript: 等危险协议。
func validateResourceMatchURL(raw string) (string, string) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", ""
	}
	if len(raw) > resourceMatchMaxURLLength {
		return "", "资源地址过长（最多 500 个字符）"
	}
	if strings.ContainsAny(raw, "\r\n\t ") {
		return "", "资源地址格式不正确"
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", "资源地址格式不正确"
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", "资源地址仅支持 http:// 或 https:// 链接"
	}
	if u.Host == "" || u.Hostname() == "" {
		return "", "资源地址格式不正确"
	}
	return u.String(), ""
}

// CreateResourceMatch POST /api/resource-match/submissions
func CreateResourceMatch(c *gin.Context) {
	userId := c.GetInt("id")
	var req resourceMatchCreatePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}

	role := strings.TrimSpace(req.Role)
	if !model.IsValidResourceMatchRole(role) {
		common.ApiErrorMsg(c, "请选择你的身份")
		return
	}
	region := normalizeResourceMatchText(req.Region)
	if region == "" {
		common.ApiErrorMsg(c, "请填写所在区域")
		return
	}
	if utf8.RuneCountInString(region) > resourceMatchMaxRegionRunes {
		common.ApiErrorMsg(c, "所在区域过长")
		return
	}
	content := normalizeResourceMatchText(req.Content)
	if content == "" {
		common.ApiErrorMsg(c, "请填写对接内容")
		return
	}
	if utf8.RuneCountInString(content) > resourceMatchMaxContentRunes {
		common.ApiErrorMsg(c, "对接内容过长（最多 2000 个字符）")
		return
	}
	resourceUrl, urlErr := validateResourceMatchURL(req.ResourceUrl)
	if urlErr != "" {
		common.ApiErrorMsg(c, urlErr)
		return
	}

	// 同一用户 60 秒内提交完全相同内容视为重复提交，防止连点/误提交。
	dup, err := model.FindRecentDuplicateResourceMatch(userId, role, region, resourceUrl, content, 60)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if dup != nil {
		common.ApiErrorMsg(c, "请勿重复提交相同内容")
		return
	}

	row := &model.ResourceMatch{
		UserId:      userId,
		Role:        role,
		Region:      region,
		ResourceUrl: resourceUrl,
		Content:     content,
		Anonymous:   req.Anonymous,
		Status:      model.ResourceMatchStatusNew,
	}
	if err := model.CreateResourceMatch(row); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, row)
}

// GetMyResourceMatches GET /api/resource-match/mine
func GetMyResourceMatches(c *gin.Context) {
	userId := c.GetInt("id")
	limit := 30
	if v, err := strconv.Atoi(c.DefaultQuery("limit", "30")); err == nil && v > 0 && v <= 100 {
		limit = v
	}
	rows, err := model.ListResourceMatchesByUser(userId, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if rows == nil {
		rows = []model.ResourceMatch{}
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

// AdminListResourceMatches GET /api/resource-match/admin/submissions
func AdminListResourceMatches(c *gin.Context) {
	status := strings.TrimSpace(c.Query("status"))
	if status != "" && !model.IsValidResourceMatchStatus(status) {
		common.ApiErrorMsg(c, "状态参数不合法")
		return
	}
	keyword := strings.TrimSpace(c.Query("keyword"))
	if utf8.RuneCountInString(keyword) > 60 {
		keyword = ""
	}
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "50"))
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > 200 {
		pageSize = 50
	}
	rows, total, err := model.AdminListResourceMatches(status, keyword, page, pageSize)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	counts, err := model.CountResourceMatchByStatus()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if rows == nil {
		rows = []model.ResourceMatch{}
	}
	common.ApiSuccess(c, gin.H{
		"items":     rows,
		"total":     total,
		"page":      page,
		"page_size": pageSize,
		"counts":    counts,
	})
}

// AdminUpdateResourceMatchStatus PATCH /api/resource-match/admin/submissions/:id/status
func AdminUpdateResourceMatchStatus(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "参数不合法")
		return
	}
	var req resourceMatchStatusPayload
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	status := strings.TrimSpace(req.Status)
	if !model.IsValidResourceMatchStatus(status) {
		common.ApiErrorMsg(c, "状态不合法")
		return
	}
	ok, err := model.UpdateResourceMatchStatus(id, status)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !ok {
		common.ApiErrorMsg(c, "记录不存在")
		return
	}
	row, err := model.GetResourceMatch(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, row)
}

// resourceMatchViewerRole 判定当前登录用户对该记录的可见身份：
// 管理员可查看全部记录，提交者只能查看自己的记录。
func resourceMatchViewerRole(c *gin.Context, row *model.ResourceMatch) (string, bool) {
	userId := c.GetInt("id")
	role := c.GetInt("role")
	if role >= common.RoleAdminUser {
		return model.ResourceMatchAuthorAdmin, true
	}
	if userId == row.UserId {
		return model.ResourceMatchAuthorUser, true
	}
	return "", false
}

func resourceMatchAuthorName(userId int) string {
	name, err := model.GetUsernameById(userId, true)
	if err == nil && strings.TrimSpace(name) != "" {
		return name
	}
	return strconv.Itoa(userId)
}

// appendResourceMatchMessage 在事务里写入一条会话消息，并维护最后消息时间与双方未读计数。
func appendResourceMatchMessage(tx *gorm.DB, row *model.ResourceMatch, authorId int, authorRole, content string) (*model.ResourceMatchMessage, error) {
	now := common.GetTimestamp()
	msg := &model.ResourceMatchMessage{
		MatchId:    row.Id,
		AuthorId:   authorId,
		AuthorName: resourceMatchAuthorName(authorId),
		AuthorRole: authorRole,
		Content:    content,
		CreatedAt:  now,
	}
	if err := tx.Create(msg).Error; err != nil {
		return nil, err
	}
	updates := map[string]any{
		"last_message_at": now,
		"updated_at":      now,
	}
	// 管理员首次回复即视为已跟进；已归档的记录不自动改状态。
	if authorRole == model.ResourceMatchAuthorAdmin && row.Status == model.ResourceMatchStatusNew {
		updates["status"] = model.ResourceMatchStatusFollowed
	}
	if authorRole == model.ResourceMatchAuthorAdmin {
		updates["user_unread"] = gorm.Expr("user_unread + 1")
	} else {
		updates["admin_unread"] = gorm.Expr("admin_unread + 1")
	}
	if err := tx.Model(&model.ResourceMatch{}).Where("id = ?", row.Id).Updates(updates).Error; err != nil {
		return nil, err
	}
	return msg, nil
}

// GetResourceMatchMessages GET /api/resource-match/submissions/:id/messages
// 返回该记录的会话消息，并把查看者一侧的未读数清零。
func GetResourceMatchMessages(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "记录不存在")
		return
	}
	row, err := model.GetResourceMatch(id)
	if err != nil {
		common.ApiErrorMsg(c, "记录不存在")
		return
	}
	role, ok := resourceMatchViewerRole(c, row)
	if !ok {
		common.ApiErrorMsg(c, "无权查看该记录")
		return
	}
	if err := model.ClearResourceMatchUnread(id, role); err != nil {
		common.ApiError(c, err)
		return
	}
	switch role {
	case model.ResourceMatchAuthorUser:
		row.UserUnread = 0
	case model.ResourceMatchAuthorAdmin:
		row.AdminUnread = 0
	}
	messages, err := model.ListResourceMatchMessages(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	row.MessageCount = int64(len(messages))
	common.ApiSuccess(c, gin.H{"match": row, "messages": messages})
}

// PostResourceMatchMessage POST /api/resource-match/submissions/:id/messages
func PostResourceMatchMessage(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "记录不存在")
		return
	}
	row, err := model.GetResourceMatch(id)
	if err != nil {
		common.ApiErrorMsg(c, "记录不存在")
		return
	}
	role, ok := resourceMatchViewerRole(c, row)
	if !ok {
		common.ApiErrorMsg(c, "无权回复该记录")
		return
	}
	var req resourceMatchMessagePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	content := normalizeResourceMatchText(req.Content)
	if content == "" {
		common.ApiErrorMsg(c, "消息内容不能为空")
		return
	}
	if utf8.RuneCountInString(content) > model.ResourceMatchMessageMaxLen {
		common.ApiErrorMsg(c, "消息内容过长（最多 2000 个字符）")
		return
	}
	var msg *model.ResourceMatchMessage
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var txErr error
		msg, txErr = appendResourceMatchMessage(tx, row, c.GetInt("id"), role, content)
		return txErr
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"message": msg})
}

// GetResourceMatchUnread GET /api/resource-match/unread
// 驱动侧边栏红点与页签计数：提交者看自己记录的未读，管理员额外看全站未读。
func GetResourceMatchUnread(c *gin.Context) {
	userId := c.GetInt("id")
	role := c.GetInt("role")
	userUnread := model.SumResourceMatchUnread(model.ResourceMatchAuthorUser, userId)
	adminUnread := int64(0)
	if role >= common.RoleAdminUser {
		adminUnread = model.SumResourceMatchUnread(model.ResourceMatchAuthorAdmin, 0)
	}
	common.ApiSuccess(c, gin.H{
		"user":  userUnread,
		"admin": adminUnread,
		"total": userUnread + adminUnread,
	})
}
