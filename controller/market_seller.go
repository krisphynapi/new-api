/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package controller

import (
	"encoding/json"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// marketSellerProductLimit 单个用户可自售的商品数量上限，防止刷屏与审核队列被打爆。
const marketSellerProductLimit = 20

// marketSellerValidateDeliver 允许文字/卡密与富内容（bundle）。
// 旧版单文件（file）仍只对官方开放；卖家发文件请用 bundle，由订单快照签发下载。
func marketSellerValidateDeliver(payload *marketProductPayload) error {
	if payload.DeliverType == model.MarketDeliverFile {
		return model.ErrMarketContentInvalid
	}
	if payload.TestContent == "" {
		return model.ErrMarketContentInvalid
	}
	if len([]rune(payload.TestContent)) > 200 {
		return model.ErrMarketContentInvalid
	}
	return nil
}

// SellerCreateMarketProduct POST /api/market/seller/products
// 用户提交自售商品：强制待审 + 下架，测试卡密加密落库，管理员审核后才会上架。
func SellerCreateMarketProduct(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 {
		common.ApiErrorMsg(c, "未登录")
		return
	}
	if model.MarketSellerDepositQuota() > 0 {
		if _, paid := model.MarketSellerDepositPaid(userId); !paid {
			common.ApiError(c, model.ErrMarketDepositRequired)
			return
		}
	}
	var payload marketProductPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	payload.Status = model.MarketStatusOff
	payload.RemainStock = clampMarketInt(payload.RemainStock, 0, 100000)
	if payload.DeliverType == model.MarketDeliverBundle {
		payload.StockMode = model.MarketStockCopyable
	}
	if err := validateMarketProductPayload(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := marketSellerValidateDeliver(&payload); err != nil {
		common.ApiError(c, err)
		return
	}

	var count int64
	model.DB.Model(&model.MarketProduct{}).
		Where("seller_user_id = ?", userId).Count(&count)
	if count >= marketSellerProductLimit {
		common.ApiError(c, model.ErrMarketSellerLimit)
		return
	}

	cipherText, nonce, _, err := model.EncryptMarketContent(payload.TestContent)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	p := model.MarketProduct{
		Name:          payload.Name,
		Subtitle:      payload.Subtitle,
		Description:   payload.Description,
		CoverUrl:      payload.CoverUrl,
		Gallery:       payload.Gallery,
		Specs:         payload.Specs,
		Faq:           payload.Faq,
		PurchaseNotes: payload.PurchaseNotes,
		Category:      payload.Category,
		PriceQuota:    payload.PriceQuota,
		DeliverType:   payload.DeliverType,
		StockMode:     payload.StockMode,
		QuotaPerCode:  payload.QuotaPerCode,
		PurchaseLimit: payload.PurchaseLimit,
		VisibleGroups: payload.VisibleGroups,
		SuccessTips:   payload.SuccessTips,
		RemainStock:   payload.RemainStock,
		DeliveryImages: payload.DeliveryImages,
		DeliveryFiles:  payload.DeliveryFiles,
		SortOrder:     payload.SortOrder,
		Status:        model.MarketStatusOff,
		SellerUserId:  userId,
		AuditStatus:   model.MarketAuditPending,
		TestCipher:    cipherText,
		TestNonce:     nonce,
		CreatedBy:     userId,
		CreatedAt:     common.GetTimestamp(),
		UpdatedAt:     common.GetTimestamp(),
	}
	switch payload.DeliverType {
	case model.MarketDeliverBundle:
		if strings.TrimSpace(payload.Content) == "" &&
			strings.TrimSpace(payload.DeliveryImages) == "" &&
			strings.TrimSpace(payload.DeliveryFiles) == "" {
			common.ApiErrorMsg(c, "发货内容至少填写文字、图片或文件中的一项")
			return
		}
		if strings.TrimSpace(payload.Content) != "" {
			cc, cn, _, err := model.EncryptMarketContent(payload.Content)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			p.ContentCipher, p.ContentNonce = cc, cn
		}
	case model.MarketDeliverText:
		if payload.StockMode == model.MarketStockCopyable {
			cc, cn, _, err := model.EncryptMarketContent(payload.Content)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			p.ContentCipher, p.ContentNonce = cc, cn
		}
	}
	if err := model.DB.Create(&p).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(userId, "seller.create", p.Id, 0, p.Name)
	common.ApiSuccess(c, buildMarketAdminView(p))
}

// SellerUpdateMarketProduct PUT /api/market/seller/products/:id
// 编辑后回到待审、强制下架：改内容必须重新过一遍审核。
func SellerUpdateMarketProduct(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	var payload marketProductPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.SellerUserId != userId {
		common.ApiError(c, model.ErrMarketNotYourProduct)
		return
	}
	payload.RemainStock = clampMarketInt(payload.RemainStock, 0, 100000)
	if payload.DeliverType == model.MarketDeliverBundle {
		payload.StockMode = model.MarketStockCopyable
	}
	if err := validateMarketProductPayload(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	if payload.DeliverType == model.MarketDeliverFile {
		common.ApiError(c, model.ErrMarketContentInvalid)
		return
	}

	now := common.GetTimestamp()

	// 从未通过审核的商品没有「旧版」可保留：沿用首次提交，直接覆盖并排队。
	if p.AuditStatus != model.MarketAuditApproved {
		updates := map[string]any{
			"name":           payload.Name,
			"subtitle":       payload.Subtitle,
			"description":    payload.Description,
			"cover_url":      payload.CoverUrl,
			"gallery":        payload.Gallery,
			"specs":          payload.Specs,
			"faq":            payload.Faq,
			"purchase_notes": payload.PurchaseNotes,
			"category":       payload.Category,
			"price_quota":    payload.PriceQuota,
			"deliver_type":   payload.DeliverType,
			"stock_mode":     payload.StockMode,
			"quota_per_code": payload.QuotaPerCode,
			"purchase_limit": payload.PurchaseLimit,
			"visible_groups": payload.VisibleGroups,
			"success_tips":   payload.SuccessTips,
			"remain_stock":   payload.RemainStock,
			"delivery_images": payload.DeliveryImages,
			"delivery_files":  payload.DeliveryFiles,
			"sort_order":     payload.SortOrder,
			"status":         model.MarketStatusOff,
			"audit_status":   model.MarketAuditPending,
			"audit_note":     "",
			"updated_at":     now,
		}
		if strings.TrimSpace(payload.TestContent) != "" {
			cipherText, nonce, _, err := model.EncryptMarketContent(payload.TestContent)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			updates["test_cipher"] = cipherText
			updates["test_nonce"] = nonce
		}
		switch payload.DeliverType {
		case model.MarketDeliverBundle:
			updates["stock_mode"] = model.MarketStockCopyable
			if strings.TrimSpace(payload.Content) == "" &&
				strings.TrimSpace(payload.DeliveryImages) == "" &&
				strings.TrimSpace(payload.DeliveryFiles) == "" && p.ContentCipher == "" {
				common.ApiErrorMsg(c, "发货内容至少填写文字、图片或文件中的一项")
				return
			}
			if strings.TrimSpace(payload.Content) != "" {
				cc, cn, _, err := model.EncryptMarketContent(payload.Content)
				if err != nil {
					common.ApiError(c, err)
					return
				}
				updates["content_cipher"] = cc
				updates["content_nonce"] = cn
			}
		case model.MarketDeliverText:
			if payload.StockMode == model.MarketStockCopyable && strings.TrimSpace(payload.Content) != "" {
				cc, cn, _, err := model.EncryptMarketContent(payload.Content)
				if err != nil {
					common.ApiError(c, err)
					return
				}
				updates["content_cipher"] = cc
				updates["content_nonce"] = cn
			}
		}
		if err := model.DB.Model(&model.MarketProduct{}).Where("id = ?", p.Id).Updates(updates).Error; err != nil {
			common.ApiError(c, err)
			return
		}
		model.WriteMarketAdminLog(userId, "seller.update", p.Id, 0, payload.Name)
		updated, _ := model.GetMarketProduct(p.Id)
		common.ApiSuccess(c, buildMarketAdminView(*updated))
		return
	}

	// 已经上架过的商品：只把「真正改动的字段」存成待审补丁。
	// 审核通过后按字段覆盖旧版；库存行与已售卡密永远不进补丁，
	// 所以不会出现「改一次商品把用过的卡密又放回去卖」的情况。
	// pool 模式的 remain_stock 由池内可用行数派生，也不进补丁；
	// 但 copyable（同一份内容卖 N 份）与 bundle 的 remain_stock 是卖家直接设置
	// 的可售份数，必须进补丁，否则卖家改库存永远不会生效。
	patch := marketPatchDiff(p, &payload)
	if len(patch) == 0 {
		common.ApiErrorMsg(c, "没有需要提交的修改")
		return
	}
	patchBytes, err := json.Marshal(patch)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	updates := map[string]any{
		"pending_patch": string(patchBytes),
		"pending_at":    now,
		"audit_note":    "",
		"updated_at":    now,
	}
	// 默认保留旧版在架，卖家勾选「立即下架旧版」时才会把 status 置 0。
	if payload.OfflineOnUpdate {
		updates["status"] = model.MarketStatusOff
	}
	if err := model.DB.Model(&model.MarketProduct{}).Where("id = ?", p.Id).Updates(updates).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(userId, "seller.update.pending", p.Id, 0, payload.Name)
	updated, _ := model.GetMarketProduct(p.Id)
	common.ApiSuccess(c, buildMarketAdminView(*updated))
}

// marketPatchDiff 只返回与旧版不同的字段；键名直接对应的数据库列名，
// 审核通过时按白名单原样写入，实现「改了啥覆盖啥」。
func marketPatchDiff(p *model.MarketProduct, payload *marketProductPayload) map[string]any {
	diff := map[string]any{}
	if payload.Name != p.Name {
		diff["name"] = payload.Name
	}
	if payload.Subtitle != p.Subtitle {
		diff["subtitle"] = payload.Subtitle
	}
	if payload.Description != p.Description {
		diff["description"] = payload.Description
	}
	if payload.CoverUrl != p.CoverUrl {
		diff["cover_url"] = payload.CoverUrl
	}
	if payload.Gallery != p.Gallery {
		diff["gallery"] = payload.Gallery
	}
	if payload.DeliveryImages != p.DeliveryImages {
		diff["delivery_images"] = payload.DeliveryImages
	}
	if payload.DeliveryFiles != p.DeliveryFiles {
		diff["delivery_files"] = payload.DeliveryFiles
	}
	if payload.Specs != p.Specs {
		diff["specs"] = payload.Specs
	}
	if payload.Faq != p.Faq {
		diff["faq"] = payload.Faq
	}
	if payload.PurchaseNotes != p.PurchaseNotes {
		diff["purchase_notes"] = payload.PurchaseNotes
	}
	if payload.Category != p.Category {
		diff["category"] = payload.Category
	}
	if payload.PriceQuota != p.PriceQuota {
		diff["price_quota"] = payload.PriceQuota
	}
	if payload.DeliverType != p.DeliverType {
		diff["deliver_type"] = payload.DeliverType
	}
	if payload.StockMode != p.StockMode {
		diff["stock_mode"] = payload.StockMode
	}
	if payload.QuotaPerCode != p.QuotaPerCode {
		diff["quota_per_code"] = payload.QuotaPerCode
	}
	if payload.PurchaseLimit != p.PurchaseLimit {
		diff["purchase_limit"] = payload.PurchaseLimit
	}
	if payload.VisibleGroups != p.VisibleGroups {
		diff["visible_groups"] = payload.VisibleGroups
	}
	if payload.SuccessTips != p.SuccessTips {
		diff["success_tips"] = payload.SuccessTips
	}
	if payload.SortOrder != p.SortOrder {
		diff["sort_order"] = payload.SortOrder
	}
	if (payload.DeliverType == model.MarketDeliverBundle ||
		(payload.DeliverType == model.MarketDeliverText && payload.StockMode == model.MarketStockCopyable)) &&
		payload.RemainStock != p.RemainStock {
		diff["remain_stock"] = payload.RemainStock
	}
	if strings.TrimSpace(payload.TestContent) != "" {
		if cc, cn, _, err := model.EncryptMarketContent(payload.TestContent); err == nil {
			diff["test_cipher"] = cc
			diff["test_nonce"] = cn
		}
	}
	if payload.DeliverType == model.MarketDeliverBundle && strings.TrimSpace(payload.Content) != "" {
		if cc, cn, _, err := model.EncryptMarketContent(payload.Content); err == nil {
			diff["content_cipher"] = cc
			diff["content_nonce"] = cn
		}
	}
	if payload.DeliverType == model.MarketDeliverText && payload.StockMode == model.MarketStockCopyable &&
		strings.TrimSpace(payload.Content) != "" {
		if cc, cn, _, err := model.EncryptMarketContent(payload.Content); err == nil {
			diff["content_cipher"] = cc
			diff["content_nonce"] = cn
		}
	}
	return diff
}

// SellerListMarketProducts GET /api/market/seller/products
func SellerListMarketProducts(c *gin.Context) {
	userId := c.GetInt("id")
	var rows []model.MarketProduct
	if err := model.DB.Where("seller_user_id = ?", userId).
		Order("id DESC").Limit(100).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]gin.H, 0, len(rows))
	for _, p := range rows {
		view := buildMarketAdminView(p)
		items = append(items, gin.H{
			"id":            view.Id,
			"name":          view.Name,
			"subtitle":      view.Subtitle,
			"cover_url":     view.CoverUrl,
			"category":      view.Category,
			"price_quota":   view.PriceQuota,
			"deliver_type":  view.DeliverType,
			"delivery_images": view.DeliveryImages,
			"delivery_files":  view.DeliveryFiles,
			"delivery_text":   view.DeliveryText,
			"file_name":     view.FileName,
			"file_size":     view.FileSize,
			"stock_mode":    view.StockMode,
			"remain_stock":  view.RemainStock,
			"remain":        view.Remain,
			"sold":          view.Sold,
			"status":        view.Status,
			"audit_status":  view.AuditStatus,
			"audit_note":    view.AuditNote,
			"created_at":    view.CreatedAt,
			"updated_at":    view.UpdatedAt,
			"purchase_limit": view.PurchaseLimit,
			"pending_patch": view.PendingPatch,
			"pending_at":    view.PendingAt,
		})
	}
	common.ApiSuccess(c, gin.H{"items": items, "limit": marketSellerProductLimit})
}

// SellerSetStatus PATCH /api/market/seller/products/:id/status
// 只有审核通过的商品能上架；下架随时生效。
func SellerSetStatus(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	var body struct {
		Status int `json:"status"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || id <= 0 {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	if body.Status != model.MarketStatusOn && body.Status != model.MarketStatusOff {
		common.ApiErrorMsg(c, "状态不合法")
		return
	}
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.SellerUserId != userId {
		common.ApiError(c, model.ErrMarketNotYourProduct)
		return
	}
	if body.Status == model.MarketStatusOn && p.AuditStatus != model.MarketAuditApproved {
		common.ApiErrorMsg(c, "商品未通过审核，不能上架")
		return
	}
	if body.Status == model.MarketStatusOn && p.ForceOff != 0 {
		common.ApiError(c, model.ErrMarketForceOff)
		return
	}
	if err := model.DB.Model(&model.MarketProduct{}).Where("id = ?", id).
		Updates(map[string]any{"status": body.Status, "updated_at": common.GetTimestamp()}).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(userId, "seller.status", id, 0, "status="+strconv.Itoa(body.Status))
	common.ApiSuccess(c, gin.H{"id": id, "status": body.Status})
}

// SellerDeleteMarketProduct DELETE /api/market/seller/products/:id
// 有已支付订单的商品不允许删，避免买家订单里的商品信息丢失。
func SellerDeleteMarketProduct(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.SellerUserId != userId {
		common.ApiError(c, model.ErrMarketNotYourProduct)
		return
	}
	var paid int64
	model.DB.Model(&model.MarketOrder{}).
		Where("product_id = ? AND status = ?", id, model.MarketOrderPaid).Count(&paid)
	if paid > 0 {
		common.ApiErrorMsg(c, "已有成交订单，不能删除，只能下架")
		return
	}
	if err := model.DB.Where("id = ?", id).Delete(&model.MarketProduct{}).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(userId, "seller.delete", id, 0, p.Name)
	common.ApiSuccess(c, gin.H{"id": id})
}

// SellerImportStock POST /api/market/seller/products/:id/stock
func SellerImportStock(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	var body struct {
		Lines []string `json:"lines"`
		Text  string   `json:"text"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || id <= 0 {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.SellerUserId != userId {
		common.ApiError(c, model.ErrMarketNotYourProduct)
		return
	}
	if p.DeliverType != model.MarketDeliverText || p.StockMode != model.MarketStockPool {
		common.ApiErrorMsg(c, "该商品不支持导入卡密")
		return
	}
	lines := body.Lines
	if body.Text != "" {
		lines = append(lines, strings.Split(body.Text, "\n")...)
	}
	if len(lines) == 0 {
		common.ApiErrorMsg(c, "没有可导入的内容")
		return
	}
	if len(lines) > 2000 {
		lines = lines[:2000]
	}
	imported, duplicated, empty, err := model.ImportMarketStock(userId, id, lines)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"imported": imported, "duplicated": duplicated, "empty": empty})
}

// SellerStats GET /api/market/seller/stats
func SellerStats(c *gin.Context) {
	userId := c.GetInt("id")
	var selling, pending, rejected, paidOrders int64
	model.DB.Model(&model.MarketProduct{}).Where("seller_user_id = ? AND status = ?", userId, model.MarketStatusOn).Count(&selling)
	model.DB.Model(&model.MarketProduct{}).Where("seller_user_id = ? AND audit_status = ?", userId, model.MarketAuditPending).Count(&pending)
	model.DB.Model(&model.MarketProduct{}).Where("seller_user_id = ? AND audit_status = ?", userId, model.MarketAuditRejected).Count(&rejected)
	model.DB.Model(&model.MarketOrder{}).Where("seller_user_id = ? AND status = ?", userId, model.MarketOrderPaid).Count(&paidOrders)

	var income, commission int64
	model.DB.Model(&model.MarketOrder{}).
		Where("seller_user_id = ? AND status = ?", userId, model.MarketOrderPaid).
		Select("COALESCE(SUM(seller_income),0)").Scan(&income)
	model.DB.Model(&model.MarketOrder{}).
		Where("seller_user_id = ? AND status = ?", userId, model.MarketOrderPaid).
		Select("COALESCE(SUM(commission),0)").Scan(&commission)

	_, depositPaid := model.MarketSellerDepositPaid(userId)
	common.ApiSuccess(c, gin.H{
		"selling":        selling,
		"pending":        pending,
		"rejected":       rejected,
		"paid_orders":    paidOrders,
		"income":         income,
		"commission":     commission,
		"commission_pct": model.MarketCommissionPercent(),
		"deposit_paid":   depositPaid,
		"deposit_quota":  model.MarketSellerDepositQuota(),
	})
}

// SellerTestContent GET /api/market/seller/products/:id/test-content
// 卖家自己回看提交的测试卡密，方便核对。
func SellerTestContent(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.SellerUserId != userId {
		common.ApiError(c, model.ErrMarketNotYourProduct)
		return
	}
	if p.TestCipher == "" {
		common.ApiSuccess(c, gin.H{"content": ""})
		return
	}
	plain, err := model.DecryptMarketContent(p.TestCipher, p.TestNonce)
	if err != nil {
		common.ApiErrorMsg(c, "测试卡密解密失败")
		return
	}
	common.ApiSuccess(c, gin.H{"content": plain})
}

func clampMarketInt(v, min, max int) int {
	if v < min {
		return min
	}
	if v > max {
		return max
	}
	return v
}
// SellerGetMarketProduct GET /api/market/seller/products/:id
// 卖家编辑前回显完整字段（含图集 / 规格 / FAQ / 详情），待审商品不上公开详情页。
func SellerGetMarketProduct(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.SellerUserId != userId {
		common.ApiError(c, model.ErrMarketNotYourProduct)
		return
	}
	common.ApiSuccess(c, buildMarketAdminView(*p))
}

// SellerPreviewMarketProduct GET /api/market/seller/products/:id/preview
//
// 卖家预览自己的商品：不受上下架与审核状态限制，返回结构跟用户端详情一模一样
//（发货内容仍然脱敏），前端直接拿它渲染「买家看到的样子」。
func SellerPreviewMarketProduct(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.SellerUserId != userId {
		common.ApiError(c, model.ErrMarketNotYourProduct)
		return
	}
	common.ApiSuccess(c, buildMarketProductView(*p))
}


// SellerDepositInfo GET /api/market/seller/deposit
// 返回保证金金额与是否已缴，前端据此决定能否点"发布商品"。
func SellerDepositInfo(c *gin.Context) {
	userId := c.GetInt("id")
	paidQuota, paid := model.MarketSellerDepositPaid(userId)
	common.ApiSuccess(c, gin.H{
		"amount":     model.MarketSellerDepositQuota(),
		"paid":       paid,
		"paid_quota": paidQuota,
	})
}

// SellerPayDeposit POST /api/market/seller/deposit
func SellerPayDeposit(c *gin.Context) {
	userId := c.GetInt("id")
	paidQuota, err := model.PayMarketSellerDeposit(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"paid":       true,
		"paid_quota": paidQuota,
		"amount":     model.MarketSellerDepositQuota(),
	})
}
