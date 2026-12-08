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

// Market 补货请求与站内未读汇总。
//
// 补货请求不新建通知表，直接以「待处理请求数」驱动红点：
//   - 官方商品 seller_user_id=0：管理员看到全站待处理数
//   - 用户商品：对应卖家看到自己的待处理数，管理员也能看到
//
// 售后未读则按 buyer / seller / admin 三列分别累计，互不清零对方。

import (
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

type marketRestockRequestPayload struct {
	Note string `json:"note"`
}

// CreateMarketRestockRequest POST /api/market/products/:id/restock-requests
// 商品详情页的「补货」按钮：有货没货都能点，重复点只保留一条待处理。
func CreateMarketRestockRequest(c *gin.Context) {
	productID, err := strconv.Atoi(c.Param("id"))
	if err != nil || productID <= 0 {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	var product model.MarketProduct
	if err := model.DB.First(&product, productID).Error; err != nil {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	var body marketRestockRequestPayload
	_ = c.ShouldBindJSON(&body)
	body.Note = strings.TrimSpace(body.Note)
	if len([]rune(body.Note)) > model.MarketRestockNoteMaxLen {
		common.ApiErrorMsg(c, "补货备注过长")
		return
	}
	userId := c.GetInt("id")
	var openCount int64
	model.DB.Model(&model.MarketRestockRequest{}).
		Where("product_id = ? AND user_id = ? AND status = ?", productID, userId, model.MarketRestockOpen).
		Count(&openCount)
	if openCount > 0 {
		common.ApiSuccess(c, gin.H{"id": 0, "duplicate": true})
		return
	}
	now := common.GetTimestamp()
	row := model.MarketRestockRequest{
		ProductId:    product.Id,
		ProductName:  product.Name,
		SellerUserId: product.SellerUserId,
		UserId:       userId,
		Note:         body.Note,
		Status:       model.MarketRestockOpen,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	if err := model.DB.Create(&row).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(userId, "restock.request", product.Id, 0, body.Note)
	common.ApiSuccess(c, row)
}

// ListMyMarketRestockRequests GET /api/market/restock-requests
func ListMyMarketRestockRequests(c *gin.Context) {
	var rows []model.MarketRestockRequest
	if err := model.DB.Where("user_id = ?", c.GetInt("id")).
		Order("id DESC").Limit(50).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

// AdminListMarketRestockRequests GET /api/market/admin/restock-requests?status=
func AdminListMarketRestockRequests(c *gin.Context) {
	status := -1
	if v, err := strconv.Atoi(c.DefaultQuery("status", "-1")); err == nil {
		status = v
	}
	var rows []model.MarketRestockRequest
	q := model.DB.Model(&model.MarketRestockRequest{})
	if status >= 0 {
		q = q.Where("status = ?", status)
	}
	if err := q.Order("status ASC, id DESC").Limit(200).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

// SellerListMarketRestockRequests GET /api/market/seller/restock-requests
func SellerListMarketRestockRequests(c *gin.Context) {
	var rows []model.MarketRestockRequest
	if err := model.DB.Where("seller_user_id = ?", c.GetInt("id")).
		Order("status ASC, id DESC").Limit(100).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

func handleMarketRestockRequest(c *gin.Context, sellerOnly bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "补货请求不存在")
		return
	}
	var row model.MarketRestockRequest
	if err := model.DB.First(&row, id).Error; err != nil {
		common.ApiErrorMsg(c, "补货请求不存在")
		return
	}
	if sellerOnly && row.SellerUserId != c.GetInt("id") {
		common.ApiErrorMsg(c, "无权处理该补货请求")
		return
	}
	if err := model.DB.Model(&model.MarketRestockRequest{}).Where("id = ?", id).
		Updates(map[string]any{
			"status":     model.MarketRestockHandled,
			"handled_by": c.GetInt("id"),
			"handled_at": common.GetTimestamp(),
			"updated_at": common.GetTimestamp(),
		}).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(c.GetInt("id"), "restock.handle", row.ProductId, 0, row.ProductName)
	common.ApiSuccess(c, gin.H{"id": id})
}

// AdminHandleMarketRestockRequest POST /api/market/admin/restock-requests/:id/handle
func AdminHandleMarketRestockRequest(c *gin.Context) {
	handleMarketRestockRequest(c, false)
}

// SellerHandleMarketRestockRequest POST /api/market/seller/restock-requests/:id/handle
func SellerHandleMarketRestockRequest(c *gin.Context) {
	handleMarketRestockRequest(c, true)
}

// MarketInboxSummary GET /api/market/inbox-summary
// 驱动市场页小红点：管理员看全站售后未读 + 全站待补货；
// 卖家看自己的售后未读 + 自己商品的待补货；买家看自己的售后未读。
func MarketInboxSummary(c *gin.Context) {
	userId := c.GetInt("id")
	role := c.GetInt("role")

	adminAfterSale := int64(0)
	adminRestock := int64(0)
	if role >= common.RoleAdminUser {
		adminAfterSale = model.SumMarketAfterSaleUnread(model.MarketAfterSaleRoleAdmin, 0)
		adminRestock = model.CountOpenMarketRestockRequests(-1)
	}
	sellerAfterSale := model.SumMarketAfterSaleUnread(model.MarketAfterSaleRoleSeller, userId)
	sellerRestock := model.CountOpenMarketRestockRequests(userId)
	buyerAfterSale := model.SumMarketAfterSaleUnread(model.MarketAfterSaleRoleBuyer, userId)

	adminCount := adminAfterSale + adminRestock
	sellerCount := sellerAfterSale + sellerRestock
	buyerCount := buyerAfterSale
	total := adminCount + sellerCount + buyerCount
	common.ApiSuccess(c, gin.H{
		"total":             total,
		"admin":             adminCount,
		"admin_after_sales": adminAfterSale,
		"admin_restock":     adminRestock,
		"seller":            sellerCount,
		"buyer":             buyerCount,
	})
}
