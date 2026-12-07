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

// Market 售后：买家对已支付订单发起，统一由站点管理员处理并回复。
// 售后不直接下发给卖家，避免卖家既当被投诉方又当裁决方。

import (
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

type marketAfterSaleRequest struct {
	OrderId int    `json:"order_id"`
	Reason  string `json:"reason"`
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
	if len([]rune(body.Reason)) > 500 {
		common.ApiErrorMsg(c, "售后说明过长")
		return
	}
	var order model.MarketOrder
	if err := model.DB.Where("id = ? AND user_id = ?", body.OrderId, userId).First(&order).Error; err != nil {
		common.ApiErrorMsg(c, "订单不存在")
		return
	}
	if order.Status != 1 {
		common.ApiErrorMsg(c, "只有已支付的订单可以发起售后")
		return
	}
	var openCount int64
	model.DB.Model(&model.MarketAfterSale{}).
		Where("order_id = ? AND status IN (0, 1)", order.Id).Count(&openCount)
	if openCount > 0 {
		common.ApiErrorMsg(c, "该订单已有处理中或已回复的售后")
		return
	}
	now := common.GetTimestamp()
	row := model.MarketAfterSale{
		OrderId:      order.Id,
		UserId:       userId,
		ProductId:    order.ProductId,
		ProductName:  order.ProductName,
		SellerUserId: order.SellerUserId,
		Reason:       body.Reason,
		Status:       0,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	if err := model.DB.Create(&row).Error; err != nil {
		common.ApiError(c, err)
		return
	}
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
	if err := query.Order("id DESC").Limit(200).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

// AdminReplyMarketAfterSale POST /api/market/admin/after-sales/:id/reply {reply}
func AdminReplyMarketAfterSale(c *gin.Context) {
	actor := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "售后记录不存在")
		return
	}
	var body struct {
		Reply string `json:"reply"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || strings.TrimSpace(body.Reply) == "" {
		common.ApiErrorMsg(c, "请填写回复内容")
		return
	}
	if len([]rune(body.Reply)) > 500 {
		common.ApiErrorMsg(c, "回复内容过长")
		return
	}
	now := common.GetTimestamp()
	if err := model.DB.Model(&model.MarketAfterSale{}).Where("id = ?", id).
		Updates(map[string]any{
			"reply":      strings.TrimSpace(body.Reply),
			"status":     1,
			"replied_by": actor,
			"updated_at": now,
		}).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "after_sale.reply", 0, id, body.Reply)
	common.ApiSuccess(c, gin.H{"id": id})
}
