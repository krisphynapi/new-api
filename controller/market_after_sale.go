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

// Market 售后：买家对已支付订单发起。
//
// 一条售后就是一条三方会话：买家、卖家（官方商品 seller_user_id=0）、
// 站点管理员都能在同一条消息流里发言；管理员始终能看到全部工单。
// 旧版只有单个 Reply 字段，这里保留它作为最后一条管理员回复的兼容字段，
// 完整对话写入 market_after_sale_messages。

import (
	"errors"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type marketAfterSaleRequest struct {
	OrderId int    `json:"order_id"`
	Reason  string `json:"reason"`
}

type marketAfterSaleMessageRequest struct {
	Content string `json:"content"`
	Reply   string `json:"reply"`
}

func marketAfterSaleViewerRole(c *gin.Context, row *model.MarketAfterSale) (string, bool) {
	userId := c.GetInt("id")
	role := c.GetInt("role")
	if role >= common.RoleAdminUser {
		return model.MarketAfterSaleRoleAdmin, true
	}
	if row.SellerUserId > 0 && userId == row.SellerUserId {
		return model.MarketAfterSaleRoleSeller, true
	}
	if userId == row.UserId {
		return model.MarketAfterSaleRoleBuyer, true
	}
	return "", false
}

func marketAfterSaleAuthorName(userId int) string {
	name, err := model.GetUsernameById(userId, true)
	if err == nil && strings.TrimSpace(name) != "" {
		return name
	}
	return strconv.Itoa(userId)
}

func marketAfterSaleUnreadDelta(authorRole string, sellerUserId int) (userDelta, sellerDelta, adminDelta int) {
	switch authorRole {
	case model.MarketAfterSaleRoleBuyer:
		if sellerUserId > 0 {
			sellerDelta = 1
		}
		adminDelta = 1
	case model.MarketAfterSaleRoleSeller:
		userDelta = 1
		adminDelta = 1
	case model.MarketAfterSaleRoleAdmin:
		userDelta = 1
		if sellerUserId > 0 {
			sellerDelta = 1
		}
	}
	return
}

func appendMarketAfterSaleMessage(tx *gorm.DB, row *model.MarketAfterSale, authorId int, authorRole, content string) (*model.MarketAfterSaleMessage, error) {
	content = strings.TrimSpace(content)
	if content == "" {
		return nil, errors.New("消息内容不能为空")
	}
	if len([]rune(content)) > model.MarketAfterSaleMessageMaxLen {
		return nil, errors.New("消息内容过长")
	}
	now := common.GetTimestamp()
	msg := &model.MarketAfterSaleMessage{
		AfterSaleId: row.Id,
		AuthorId:    authorId,
		AuthorName:  marketAfterSaleAuthorName(authorId),
		AuthorRole:  authorRole,
		Content:     content,
		CreatedAt:   now,
	}
	if err := tx.Create(msg).Error; err != nil {
		return nil, err
	}
	updates := map[string]any{
		"last_message_at": now,
		"updated_at":      now,
	}
	// 买家首条消息保持「待处理」，等卖家/管理员接手后再进入「处理中」。
	if authorRole != model.MarketAfterSaleRoleBuyer || row.Status != model.MarketAfterSaleOpen {
		updates["status"] = model.MarketAfterSaleProcessing
	}
	if authorRole == model.MarketAfterSaleRoleAdmin {
		updates["reply"] = content
		updates["replied_by"] = authorId
	}
	if err := tx.Model(&model.MarketAfterSale{}).Where("id = ?", row.Id).Updates(updates).Error; err != nil {
		return nil, err
	}
	userDelta, sellerDelta, adminDelta := marketAfterSaleUnreadDelta(authorRole, row.SellerUserId)
	if userDelta != 0 || sellerDelta != 0 || adminDelta != 0 {
		unread := map[string]any{}
		if userDelta != 0 {
			unread["user_unread"] = gorm.Expr("user_unread + ?", userDelta)
		}
		if sellerDelta != 0 {
			unread["seller_unread"] = gorm.Expr("seller_unread + ?", sellerDelta)
		}
		if adminDelta != 0 {
			unread["admin_unread"] = gorm.Expr("admin_unread + ?", adminDelta)
		}
		if err := tx.Model(&model.MarketAfterSale{}).Where("id = ?", row.Id).Updates(unread).Error; err != nil {
			return nil, err
		}
	}
	return msg, nil
}

// CreateMarketAfterSale POST /api/market/after-sales
func CreateMarketAfterSale(c *gin.Context) {
	userId := c.GetInt("id")
	var body marketAfterSaleRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	body.Reason = strings.TrimSpace(body.Reason)
	if body.OrderId <= 0 || body.Reason == "" {
		common.ApiErrorMsg(c, "请填写售后原因")
		return
	}
	if len([]rune(body.Reason)) > 2000 {
		common.ApiErrorMsg(c, "售后说明过长")
		return
	}
	var order model.MarketOrder
	if err := model.DB.Where("id = ? AND user_id = ?", body.OrderId, userId).First(&order).Error; err != nil {
		common.ApiErrorMsg(c, "订单不存在")
		return
	}
	if order.Status != model.MarketOrderPaid {
		common.ApiErrorMsg(c, "只有已支付的订单可以发起售后")
		return
	}
	var openCount int64
	model.DB.Model(&model.MarketAfterSale{}).
		Where("order_id = ? AND status IN ?", order.Id, []int{model.MarketAfterSaleOpen, model.MarketAfterSaleProcessing}).
		Count(&openCount)
	if openCount > 0 {
		common.ApiErrorMsg(c, "该订单已有处理中或已回复的售后")
		return
	}
	now := common.GetTimestamp()
	row := model.MarketAfterSale{
		OrderId:       order.Id,
		UserId:        userId,
		ProductId:     order.ProductId,
		ProductName:   order.ProductName,
		SellerUserId:  order.SellerUserId,
		Reason:        body.Reason,
		Status:        model.MarketAfterSaleOpen,
		LastMessageAt: now,
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		_, err := appendMarketAfterSaleMessage(tx, &row, userId, model.MarketAfterSaleRoleBuyer, body.Reason)
		return err
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// 事务内累加的未读不会回写到内存对象，重新读一次，保证新建响应里的计数准确。
	_ = model.DB.First(&row, row.Id).Error
	common.ApiSuccess(c, row)
}

// ListMyMarketAfterSales GET /api/market/after-sales
func ListMyMarketAfterSales(c *gin.Context) {
	userId := c.GetInt("id")
	var rows []model.MarketAfterSale
	if err := model.DB.Where("user_id = ?", userId).
		Order("id DESC").Limit(100).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

// ListSellerMarketAfterSales GET /api/market/seller/after-sales
func ListSellerMarketAfterSales(c *gin.Context) {
	userId := c.GetInt("id")
	var rows []model.MarketAfterSale
	if err := model.DB.Where("seller_user_id = ?", userId).
		Order("id DESC").Limit(100).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

// GetMarketAfterSale GET /api/market/after-sales/:id
// 买家、卖家、管理员共用；打开即清零当前角色的未读。
func GetMarketAfterSale(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "售后记录不存在")
		return
	}
	var row model.MarketAfterSale
	if err := model.DB.First(&row, id).Error; err != nil {
		common.ApiErrorMsg(c, "售后记录不存在")
		return
	}
	role, ok := marketAfterSaleViewerRole(c, &row)
	if !ok {
		common.ApiErrorMsg(c, "无权查看该售后")
		return
	}
	model.ClearMarketAfterSaleUnread(row.Id, role)
	switch role {
	case model.MarketAfterSaleRoleBuyer:
		row.UserUnread = 0
	case model.MarketAfterSaleRoleSeller:
		row.SellerUnread = 0
	case model.MarketAfterSaleRoleAdmin:
		row.AdminUnread = 0
	}

	var messages []*model.MarketAfterSaleMessage
	if err := model.DB.Where("after_sale_id = ?", row.Id).Order("id ASC").Find(&messages).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	if len(messages) == 0 && strings.TrimSpace(row.Reason) != "" {
		// 兼容升级前的单条售后：把 Reason 作为首条消息返回，不重复落库。
		messages = []*model.MarketAfterSaleMessage{{
			AfterSaleId: row.Id,
			AuthorId:    row.UserId,
			AuthorRole:  model.MarketAfterSaleRoleBuyer,
			Content:     row.Reason,
			CreatedAt:   row.CreatedAt,
		}}
	}
	row.Messages = messages
	common.ApiSuccess(c, row)
}

// PostMarketAfterSaleMessage POST /api/market/after-sales/:id/messages
func PostMarketAfterSaleMessage(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "售后记录不存在")
		return
	}
	var row model.MarketAfterSale
	if err := model.DB.First(&row, id).Error; err != nil {
		common.ApiErrorMsg(c, "售后记录不存在")
		return
	}
	role, ok := marketAfterSaleViewerRole(c, &row)
	if !ok {
		common.ApiErrorMsg(c, "无权回复该售后")
		return
	}
	var body marketAfterSaleMessageRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	content := body.Content
	if strings.TrimSpace(content) == "" {
		content = body.Reply
	}
	var msg *model.MarketAfterSaleMessage
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var err error
		msg, err = appendMarketAfterSaleMessage(tx, &row, c.GetInt("id"), role, content)
		return err
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if role == model.MarketAfterSaleRoleAdmin {
		model.WriteMarketAdminLog(c.GetInt("id"), "after_sale.reply", 0, id, content)
	}
	common.ApiSuccess(c, gin.H{"message": msg})
}

// AdminListMarketAfterSales GET /api/market/admin/after-sales?status=
func AdminListMarketAfterSales(c *gin.Context) {
	status := -1
	if v, err := strconv.Atoi(c.DefaultQuery("status", "-1")); err == nil {
		status = v
	}
	var rows []model.MarketAfterSale
	query := model.DB.Model(&model.MarketAfterSale{})
	if status >= 0 {
		query = query.Where("status = ?", status)
	}
	if err := query.Order("last_message_at DESC, id DESC").Limit(200).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

// AdminReplyMarketAfterSale POST /api/market/admin/after-sales/:id/reply
// 兼容旧前端：等价于管理员发一条消息。
func AdminReplyMarketAfterSale(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "售后记录不存在")
		return
	}
	var row model.MarketAfterSale
	if err := model.DB.First(&row, id).Error; err != nil {
		common.ApiErrorMsg(c, "售后记录不存在")
		return
	}
	var body marketAfterSaleMessageRequest
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	content := body.Reply
	if strings.TrimSpace(content) == "" {
		content = body.Content
	}
	var msg *model.MarketAfterSaleMessage
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		var err error
		msg, err = appendMarketAfterSaleMessage(tx, &row, c.GetInt("id"), model.MarketAfterSaleRoleAdmin, content)
		return err
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(c.GetInt("id"), "after_sale.reply", 0, id, content)
	common.ApiSuccess(c, gin.H{"id": id, "message": msg})
}

// AdminCloseMarketAfterSale POST /api/market/admin/after-sales/:id/close
func AdminCloseMarketAfterSale(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "售后记录不存在")
		return
	}
	if err := model.DB.Model(&model.MarketAfterSale{}).Where("id = ?", id).
		Updates(map[string]any{
			"status":     model.MarketAfterSaleClosed,
			"updated_at": common.GetTimestamp(),
		}).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(c.GetInt("id"), "after_sale.close", 0, id, "")
	common.ApiSuccess(c, gin.H{"id": id})
}
