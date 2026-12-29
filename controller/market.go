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

// Market 用户侧接口。
//
// 安全口径（每一条都写死在代码里，不靠前端）：
//   - 订单查询一律带 user_id 条件，越权拿不到任何字段；
//   - 商品与订单响应都不含 content_cipher / nonce / hash（结构体已 json:"-"）；
//   - 只有「订单详情」会解密发货内容，且只对订单归属人；
//   - 文件下载走 10 分钟 HMAC 签名 + 登录态双重校验。

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

type marketProductView struct {
	model.MarketProduct
	Remain     int   `json:"remain"`
	Sold       int64 `json:"sold"`
	SoldOut    bool  `json:"sold_out"`
	IsOfficial bool  `json:"is_official"`
}

// marketSellerIsOfficial 判定商品是否官方自营。
//
// seller_user_id=0 的老官方商品直接算官方；除此以外，卖家本人是 root/管理员
// 也按官方展示——管理员用自己的账号挂到市场卖，买家看到的不能是「用户自售」。
// 角色几乎不变，进程内缓存 60 秒，避免商品列表每条都查一次库。
var marketOfficialCache sync.Map // sellerUserId -> marketOfficialFlag

type marketOfficialFlag struct {
	official bool
	at       int64
}

func marketSellerIsOfficial(sellerUserId int) bool {
	if sellerUserId <= 0 {
		return true
	}
	now := time.Now().Unix()
	if v, ok := marketOfficialCache.Load(sellerUserId); ok {
		if flag, valid := v.(marketOfficialFlag); valid && now-flag.at < 60 {
			return flag.official
		}
	}
	official := false
	if user, err := model.GetUserById(sellerUserId, false); err == nil {
		official = user.Role >= common.RoleAdminUser
	}
	marketOfficialCache.Store(sellerUserId, marketOfficialFlag{official: official, at: now})
	return official
}

func buildMarketProductView(p model.MarketProduct) marketProductView {
	normalizeMarketProductMedia(&p)
	remain := model.MarketRemainStock(&p)
	return marketProductView{
		MarketProduct: p,
		Remain:        remain,
		Sold:          model.MarketSoldCount(p.Id),
		SoldOut:       remain <= 0,
		IsOfficial:    marketSellerIsOfficial(p.SellerUserId),
	}
}

// ListMarketProducts GET /api/market/products
// stock=all 返回全部在架商品；默认（stock=in 或缺省）只返回有货商品，
// 与市场前台「默认仅看有货」口径一致。缺货商品仍可通过 stock=all 或详情页访问。
func ListMarketProducts(c *gin.Context) {
	group := c.GetString("group")
	keyword := strings.TrimSpace(c.Query("keyword"))
	category := strings.TrimSpace(c.Query("category"))
	if len([]rune(keyword)) > 40 {
		keyword = ""
	}
	onlyInStock := !strings.EqualFold(strings.TrimSpace(c.Query("stock")), "all")
	list, err := model.ListMarketProducts(group, keyword, category)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	views := make([]marketProductView, 0, len(list))
	for _, p := range list {
		view := buildMarketProductView(p)
		if onlyInStock && view.SoldOut {
			continue
		}
		views = append(views, view)
	}
	common.ApiSuccess(c, gin.H{"items": views})
}

// GetMarketProduct GET /api/market/products/:id
func GetMarketProduct(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.Status != model.MarketStatusOn {
		common.ApiErrorMsg(c, "商品已下架")
		return
	}
	if p.AuditStatus != model.MarketAuditApproved {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	if !p.GroupVisibleIn(c.GetString("group")) {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	common.ApiSuccess(c, buildMarketProductView(*p))
}

type marketPurchaseRequest struct {
	ProductId      int    `json:"product_id"`
	Quantity       int    `json:"quantity"`
	IdempotencyKey string `json:"idempotency_key"`
}

// CreateMarketOrder POST /api/market/orders
//
// 前端只传商品 id、数量、幂等键；价格与总额全部由服务端算。
func CreateMarketOrder(c *gin.Context) {
	userId := c.GetInt("id")
	var req marketPurchaseRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	if req.ProductId <= 0 || req.Quantity <= 0 || req.Quantity > 50 {
		common.ApiErrorMsg(c, "购买数量不合法")
		return
	}
	if len(req.IdempotencyKey) == 0 || len(req.IdempotencyKey) > 64 {
		common.ApiErrorMsg(c, "缺少幂等键")
		return
	}

	order, _, err := model.CreateMarketOrder(userId, req.ProductId, req.Quantity, req.IdempotencyKey)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	delivered, revealErr := model.RevealMarketOrderItems(order.Id)
	if revealErr != nil {
		delivered = nil
	}
	views := buildMarketOrderItemViews(order.Id, userId, delivered)
	content := make([]string, 0, len(views))
	for _, it := range views {
		if it.Content != "" {
			content = append(content, it.Content)
		}
	}

	common.ApiSuccess(c, gin.H{
		"order":   order,
		"content": content,
		"items":   views,
	})
}

// ListMyMarketOrders GET /api/market/orders
func ListMyMarketOrders(c *gin.Context) {
	userId := c.GetInt("id")
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	if page < 1 {
		page = 1
	}
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	if pageSize < 1 || pageSize > 50 {
		pageSize = 20
	}

	q := model.DB.Model(&model.MarketOrder{}).Where("user_id = ?", userId)
	if status := c.Query("status"); status != "" {
		if v, err := strconv.Atoi(status); err == nil {
			q = q.Where("status = ?", v)
		}
	}
	var total int64
	q.Count(&total)
	var orders []model.MarketOrder
	if err := q.Order("id DESC").Offset((page - 1) * pageSize).Limit(pageSize).Find(&orders).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": orders, "total": total, "page": page, "page_size": pageSize})
}

// GetMyMarketOrder GET /api/market/orders/:id
// 订单详情是唯一会吐明文的地方；文件下载链接也在这里现签。
func GetMyMarketOrder(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "订单不存在")
		return
	}
	order, err := model.GetMarketOrderForUser(id, userId)
	if err != nil {
		common.ApiErrorMsg(c, "订单不存在")
		return
	}
	items, err := model.RevealMarketOrderItems(order.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	out := buildMarketOrderItemViews(order.Id, userId, items)

	product, _ := model.GetMarketProduct(order.ProductId)
	deliverType := model.MarketDeliverText
	fileName := ""
	if product != nil {
		deliverType = product.DeliverType
		fileName = product.FileName
	}

	c.Header("Cache-Control", "no-store")
	c.Header("X-Frame-Options", "DENY")
	c.Header("Referrer-Policy", "no-referrer")
	common.ApiSuccess(c, gin.H{
		"order":        order,
		"items":        out,
		"deliver_type": deliverType,
		"file_name":    fileName,
	})
}

type marketOrderItemView struct {
	Id          int              `json:"id"`
	Content     string           `json:"content"`
	Images      []string         `json:"images,omitempty"`
	Files       []marketFileView `json:"files,omitempty"`
	Revoked     bool             `json:"revoked"`
	DownloadUrl string           `json:"download_url,omitempty"`
}

type marketFileView struct {
	Name        string `json:"name"`
	Size        int64  `json:"size"`
	DownloadUrl string `json:"download_url"`
}

func buildMarketOrderItemViews(orderId, userId int, items []model.MarketDeliveredItem) []marketOrderItemView {
	out := make([]marketOrderItemView, 0, len(items))
	for _, it := range items {
		view := marketOrderItemView{
			Id:      it.Id,
			Content: it.Content,
			Images:  it.Images,
			Revoked: it.Revoked,
		}
		for idx, f := range it.Files {
			sig, exp := model.SignMarketDownload(orderId, it.Id, userId, 10*time.Minute)
			url := fmt.Sprintf(
				"/api/market/download?order=%d&item=%d&user=%d&exp=%d&sig=%s&file=%d",
				orderId, it.Id, userId, exp, sig, idx,
			)
			view.Files = append(view.Files, marketFileView{Name: f.Name, Size: f.Size, DownloadUrl: url})
		}
		if view.Revoked {
			view.Images = nil
			view.Files = nil
		}
		out = append(out, view)
	}
	return out
}

// DownloadMarketFile GET /api/market/download?order=&item=&user=&exp=&sig=
func DownloadMarketFile(c *gin.Context) {
	userId := c.GetInt("id")
	orderId, _ := strconv.Atoi(c.Query("order"))
	itemId, _ := strconv.Atoi(c.Query("item"))
	queryUser, _ := strconv.Atoi(c.Query("user"))
	exp, _ := strconv.ParseInt(c.Query("exp"), 10, 64)
	sig := c.Query("sig")

	if orderId <= 0 || itemId <= 0 || queryUser <= 0 || queryUser != userId {
		c.Status(http.StatusNotFound)
		return
	}
	if !model.VerifyMarketDownload(orderId, itemId, queryUser, exp, sig) {
		c.Status(http.StatusForbidden)
		return
	}

	order, err := model.GetMarketOrderForUser(orderId, userId)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	var item model.MarketOrderItem
	if err := model.DB.Where("id = ? AND order_id = ? AND revoked = ?", itemId, order.Id, 0).
		First(&item).Error; err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	product, err := model.GetMarketProduct(order.ProductId)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	// 富内容/多文件：文件 key 来自订单明细里的加密快照，不接受客户端传 key。
	if fileIndexRaw := c.Query("file"); fileIndexRaw != "" {
		fileIndex, convErr := strconv.Atoi(fileIndexRaw)
		if convErr != nil || fileIndex < 0 {
			c.Status(http.StatusNotFound)
			return
		}
		plain, decErr := model.DecryptMarketContent(item.ContentCipher, item.ContentNonce)
		if decErr != nil {
			c.Status(http.StatusNotFound)
			return
		}
		snap, ok := model.ParseMarketDeliverySnapshot(plain)
		if !ok || fileIndex >= len(snap.Files) {
			c.Status(http.StatusNotFound)
			return
		}
		file := snap.Files[fileIndex]
		if !marketFileNameRe.MatchString(file.Key) {
			c.Status(http.StatusNotFound)
			return
		}
		name := file.Name
		if name == "" {
			name = file.Key
		}
		c.Header("Cache-Control", "no-store")
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Referrer-Policy", "no-referrer")
		c.FileAttachment(marketFilePath(file.Key), name)
		return
	}
	// 兼容旧版单文件商品：文件挂在商品上而不是订单快照里。
	if product.DeliverType != model.MarketDeliverFile || product.FileKey == "" {
		c.Status(http.StatusNotFound)
		return
	}
	if !marketFileNameRe.MatchString(product.FileKey) {
		c.Status(http.StatusNotFound)
		return
	}
	name := product.FileName
	if name == "" {
		name = product.FileKey
	}
	c.Header("Cache-Control", "no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Referrer-Policy", "no-referrer")
	c.FileAttachment(marketFilePath(product.FileKey), name)
}
