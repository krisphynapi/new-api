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

// Market 管理端接口。
//
// 校验全部在服务端：价格范围、枚举、图集/参数/FAQ 的 JSON 结构、图片 URL 前缀、
// 文件 key 正则、可见分组长度。前端传来的任何金额字段都不参与定价。
// 退款、补发、导入、看明文四类操作全部落 market_admin_logs。

import (
	"encoding/json"
	"errors"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/gin-gonic/gin"
)

var marketImageURLRe = regexp.MustCompile(`^/api/market-image/[a-f0-9]{32}\.(png|jpg|gif)$`)

// 存量封面早于 /api/market-image 上传接口，直接放在站点静态目录
// /market-assets/ 下。后台只改价格时前端会把整份商品（含旧封面）回传，
// 所以校验必须兼容这批同源静态图，不能只认新上传接口。
var marketAssetPathRe = regexp.MustCompile(`^/market-assets/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(png|jpg|jpeg|webp|gif)$`)

func marketAssetHostAllowed(host string) bool {
	host = strings.ToLower(host)
	if host == "" {
		return false
	}
	if host == "1145.pro" || host == "www.1145.pro" {
		return true
	}
	base, err := url.Parse(strings.TrimSpace(system_setting.ServerAddress))
	return err == nil && strings.ToLower(base.Hostname()) == host
}

// isAllowedMarketImageURL 只放行两种图源：
//  1. 平台自己上传的 /api/market-image/<32hex>.(png|jpg|gif)
//  2. 站点自有静态目录 /market-assets/<安全文件名>，允许相对路径或同源绝对 URL
//
// 绝对 URL 的 host 仅限当前站点 ServerAddress 与历史资产域名 1145.pro，
// 防止把商品封面改成任意外部地址。
func isAllowedMarketImageURL(raw string) bool {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return true
	}
	if marketImageURLRe.MatchString(raw) {
		return true
	}
	if marketAssetPathRe.MatchString(raw) {
		return true
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return false
	}
	if !marketAssetPathRe.MatchString(u.Path) || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	return marketAssetHostAllowed(u.Hostname())
}

// normalizeMarketMediaURL rewrites legacy absolute asset URLs to the
// same-origin static path. Old products were saved with 1145.pro URLs before
// that domain retired; the files now ship under web/public/market-assets.
func normalizeMarketMediaURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || marketAssetPathRe.MatchString(raw) {
		return raw
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return raw
	}
	if u.RawQuery != "" || u.Fragment != "" || !marketAssetPathRe.MatchString(u.Path) {
		return raw
	}
	if !marketAssetHostAllowed(u.Hostname()) {
		return raw
	}
	return u.Path
}

func normalizeMarketGalleryURLs(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return raw
	}
	var items []marketGalleryItem
	if err := common.Unmarshal([]byte(raw), &items); err != nil {
		return raw
	}
	changed := false
	for i := range items {
		next := normalizeMarketMediaURL(items[i].Url)
		if next != items[i].Url {
			items[i].Url = next
			changed = true
		}
	}
	if !changed {
		return raw
	}
	encoded, err := common.Marshal(items)
	if err != nil {
		return raw
	}
	return string(encoded)
}

func normalizeMarketDeliveryImages(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return raw
	}
	var items []string
	if err := common.Unmarshal([]byte(raw), &items); err != nil {
		return raw
	}
	changed := false
	for i := range items {
		next := normalizeMarketMediaURL(items[i])
		if next != items[i] {
			items[i] = next
			changed = true
		}
	}
	if !changed {
		return raw
	}
	encoded, err := common.Marshal(items)
	if err != nil {
		return raw
	}
	return string(encoded)
}

func normalizeMarketProductMedia(p *model.MarketProduct) {
	p.CoverUrl = normalizeMarketMediaURL(p.CoverUrl)
	p.Gallery = normalizeMarketGalleryURLs(p.Gallery)
	p.DeliveryImages = normalizeMarketDeliveryImages(p.DeliveryImages)
}

type marketAdminProductView struct {
	model.MarketProduct
	FileKey        string `json:"file_key"`
	DeliveryImages string `json:"delivery_images"`
	DeliveryFiles  string `json:"delivery_files"`
	DeliveryText   string `json:"delivery_text,omitempty"`
	Remain         int    `json:"remain"`
	Sold           int64  `json:"sold"`
	SoldOut        bool   `json:"sold_out"`
}

func buildMarketAdminView(p model.MarketProduct) marketAdminProductView {
	normalizeMarketProductMedia(&p)
	remain := model.MarketRemainStock(&p)
	view := marketAdminProductView{
		MarketProduct:  p,
		FileKey:        p.FileKey,
		DeliveryImages: p.DeliveryImages,
		DeliveryFiles:  p.DeliveryFiles,
		Remain:         remain,
		Sold:           model.MarketSoldCount(p.Id),
		SoldOut:        remain <= 0,
	}
	if p.DeliverType == model.MarketDeliverBundle && p.ContentCipher != "" {
		if text, err := model.DecryptMarketContent(p.ContentCipher, p.ContentNonce); err == nil {
			view.DeliveryText = text
		}
	}
	return view
}

func marketImageExtAllowed(rawPath string) bool {
	switch strings.ToLower(path.Ext(rawPath)) {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp":
		return true
	}
	return false
}

// marketImageURLAllowed 允许站内上传图，也允许站长维护的外部封面/图集。
// 只做展示 URL 校验，不做服务端抓取，因此不存在 SSRF。
func marketImageURLAllowed(raw string) bool {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return true
	}
	if marketImageURLRe.MatchString(raw) {
		return true
	}
	if strings.HasPrefix(raw, "/market-assets/") {
		return marketImageExtAllowed(raw)
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	return marketImageExtAllowed(u.Path)
}

type marketGalleryItem struct {
	Url     string `json:"url"`
	Caption string `json:"caption"`
}

type marketSpecItem struct {
	K string `json:"k"`
	V string `json:"v"`
}

type marketFaqItem struct {
	Q string `json:"q"`
	A string `json:"a"`
}

type marketProductPayload struct {
	Name           string `json:"name"`
	Subtitle       string `json:"subtitle"`
	Description    string `json:"description"`
	CoverUrl       string `json:"cover_url"`
	Gallery        string `json:"gallery"`
	Specs          string `json:"specs"`
	Faq            string `json:"faq"`
	PurchaseNotes  string `json:"purchase_notes"`
	Category       string `json:"category"`
	PriceQuota     int    `json:"price_quota"`
	DeliverType    string `json:"deliver_type"`
	StockMode      string `json:"stock_mode"`
	QuotaPerCode   int    `json:"quota_per_code"`
	Content        string `json:"content"`
	PurchaseLimit  int    `json:"purchase_limit"`
	VisibleGroups  string `json:"visible_groups"`
	SuccessTips    string `json:"success_tips"`
	FileKey        string `json:"file_key"`
	FileName       string `json:"file_name"`
	DeliveryImages string `json:"delivery_images"`
	DeliveryFiles  string `json:"delivery_files"`
	RemainStock    int    `json:"remain_stock"`
	SortOrder      int    `json:"sort_order"`
	Status         int    `json:"status"`
	// TestContent 仅自售商品使用：审核时管理员核验的测试卡密，落库加密。
	TestContent string `json:"test_content"`
	// OfflineOnUpdate 卖家修改已上架商品时是否立即下架旧版。
	// 默认 false：旧版保持上架，审核通过后按补丁覆盖。
	OfflineOnUpdate bool `json:"offline_on_update"`
}

func validateMarketGallery(raw string) error {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var items []marketGalleryItem
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return errors.New("图集格式不合法")
	}
	if len(items) > 9 {
		return errors.New("图集最多 9 张")
	}
	for _, it := range items {
		if !isAllowedMarketImageURL(it.Url) {
			return errors.New("图集图片地址不合法")
		}
		if len([]rune(it.Caption)) > 60 {
			return errors.New("图注最长 60 字")
		}
	}
	return nil
}

func validateMarketDeliveryImages(raw string) error {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var items []string
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return errors.New("发货图片格式不合法")
	}
	if len(items) > 9 {
		return errors.New("发货图片最多 9 张")
	}
	for _, item := range items {
		if !marketImageURLAllowed(item) {
			return errors.New("发货图片地址不合法")
		}
	}
	return nil
}

func validateMarketDeliveryFiles(raw string) error {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var items []model.MarketDeliveryFile
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return errors.New("发货文件格式不合法")
	}
	if len(items) > 5 {
		return errors.New("发货文件最多 5 个")
	}
	for _, item := range items {
		if !marketFileNameRe.MatchString(item.Key) {
			return errors.New("发货文件地址不合法")
		}
		if len([]rune(item.Name)) > 200 {
			return errors.New("文件名过长")
		}
		if item.Size < 0 || item.Size > marketFileMaxBytes {
			return errors.New("发货文件大小不合法")
		}
	}
	return nil
}

func validateMarketSpecs(raw string) error {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var items []marketSpecItem
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return errors.New("参数格式不合法")
	}
	if len(items) > 20 {
		return errors.New("参数最多 20 行")
	}
	for _, it := range items {
		if len([]rune(it.K)) == 0 || len([]rune(it.K)) > 40 || len([]rune(it.V)) > 200 {
			return errors.New("参数键值长度不合法")
		}
	}
	return nil
}

func validateMarketFaq(raw string) error {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var items []marketFaqItem
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		return errors.New("FAQ 格式不合法")
	}
	if len(items) > 20 {
		return errors.New("FAQ 最多 20 条")
	}
	for _, it := range items {
		if len([]rune(it.Q)) == 0 || len([]rune(it.Q)) > 120 || len([]rune(it.A)) > 500 {
			return errors.New("FAQ 问答题长度不合法")
		}
	}
	return nil
}

func validateMarketProductPayload(p *marketProductPayload) error {
	p.Name = strings.TrimSpace(p.Name)
	p.CoverUrl = normalizeMarketMediaURL(p.CoverUrl)
	p.Gallery = normalizeMarketGalleryURLs(p.Gallery)
	p.DeliveryImages = normalizeMarketDeliveryImages(p.DeliveryImages)
	if len([]rune(p.Name)) == 0 || len([]rune(p.Name)) > 120 {
		return errors.New("商品名需在 1 到 120 字之间")
	}
	if len([]rune(p.Subtitle)) > 200 || len([]rune(p.Category)) > 40 {
		return errors.New("副标题或分类过长")
	}
	if len([]rune(p.Description)) > 20000 {
		return errors.New("详情正文最长 20000 字")
	}
	if len([]rune(p.PurchaseNotes)) > 2000 || len([]rune(p.SuccessTips)) > 500 {
		return errors.New("购买须知或成功提示过长")
	}
	if p.PriceQuota <= 0 || int64(p.PriceQuota) > int64(common.MaxWalletQuota) {
		return errors.New("价格必须大于 0")
	}
	switch p.DeliverType {
	case model.MarketDeliverText, model.MarketDeliverQuota, model.MarketDeliverFile, model.MarketDeliverBundle:
	default:
		return errors.New("发货类型不合法")
	}
	switch p.StockMode {
	case model.MarketStockPool, model.MarketStockCopyable:
	default:
		return errors.New("库存模式不合法")
	}
	if p.PurchaseLimit < 0 || p.PurchaseLimit > 1000 {
		return errors.New("限购数量不合法")
	}
	if p.SortOrder < -1000 || p.SortOrder > 1000 {
		return errors.New("排序值不合法")
	}
	if p.Status != model.MarketStatusOn && p.Status != model.MarketStatusOff {
		return errors.New("状态不合法")
	}
	if p.RemainStock < 0 || p.RemainStock > 100000 {
		return errors.New("库存数量不合法")
	}
	if p.QuotaPerCode < 0 {
		return errors.New("兑换额度不合法")
	}
	if p.DeliverType == model.MarketDeliverQuota && p.QuotaPerCode <= 0 {
		return errors.New("额度兑换码必须设置每个码的额度")
	}
	if p.DeliverType == model.MarketDeliverFile && !marketFileNameRe.MatchString(p.FileKey) {
		return errors.New("请先上传发货文件")
	}
	if err := validateMarketDeliveryImages(p.DeliveryImages); err != nil {
		return err
	}
	if err := validateMarketDeliveryFiles(p.DeliveryFiles); err != nil {
		return err
	}
	if p.CoverUrl != "" && !isAllowedMarketImageURL(p.CoverUrl) {
		return errors.New("封面地址不合法，请重新上传图片")
	}
	if err := validateMarketGallery(p.Gallery); err != nil {
		return err
	}
	if err := validateMarketSpecs(p.Specs); err != nil {
		return err
	}
	if err := validateMarketFaq(p.Faq); err != nil {
		return err
	}
	groups := 0
	for _, g := range strings.Split(p.VisibleGroups, ",") {
		g = strings.TrimSpace(g)
		if g == "" {
			continue
		}
		groups++
		if len([]rune(g)) > 64 {
			return errors.New("分组名过长")
		}
	}
	if groups > 20 {
		return errors.New("可见分组最多 20 个")
	}
	return nil
}

// AdminListMarketProducts GET /api/market/admin/products
func AdminListMarketProducts(c *gin.Context) {
	var list []model.MarketProduct
	if err := model.DB.Order("sort_order DESC, id DESC").Limit(300).Find(&list).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	views := make([]marketAdminProductView, 0, len(list))
	for _, p := range list {
		views = append(views, buildMarketAdminView(p))
	}
	common.ApiSuccess(c, gin.H{"items": views})
}

// AdminCreateMarketProduct POST /api/market/admin/products
func AdminCreateMarketProduct(c *gin.Context) {
	actor := c.GetInt("id")
	var payload marketProductPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	if err := validateMarketProductPayload(&payload); err != nil {
		common.ApiError(c, err)
		return
	}

	p := model.MarketProduct{
		Name:           payload.Name,
		Subtitle:       payload.Subtitle,
		Description:    payload.Description,
		CoverUrl:       payload.CoverUrl,
		Gallery:        payload.Gallery,
		Specs:          payload.Specs,
		Faq:            payload.Faq,
		PurchaseNotes:  payload.PurchaseNotes,
		Category:       payload.Category,
		PriceQuota:     payload.PriceQuota,
		DeliverType:    payload.DeliverType,
		StockMode:      payload.StockMode,
		QuotaPerCode:   payload.QuotaPerCode,
		RemainStock:    payload.RemainStock,
		PurchaseLimit:  payload.PurchaseLimit,
		VisibleGroups:  payload.VisibleGroups,
		SuccessTips:    payload.SuccessTips,
		FileKey:        payload.FileKey,
		FileName:       payload.FileName,
		DeliveryImages: payload.DeliveryImages,
		DeliveryFiles:  payload.DeliveryFiles,
		SortOrder:      payload.SortOrder,
		Status:         model.MarketStatusOn,
		SellerUserId:   model.MarketOfficialSeller,
		AuditStatus:    model.MarketAuditApproved,
		CreatedBy:      actor,
		CreatedAt:      common.GetTimestamp(),
		UpdatedAt:      common.GetTimestamp(),
	}
	switch p.DeliverType {
	case model.MarketDeliverBundle:
		p.StockMode = model.MarketStockCopyable
		if strings.TrimSpace(payload.Content) == "" &&
			strings.TrimSpace(payload.DeliveryImages) == "" &&
			strings.TrimSpace(payload.DeliveryFiles) == "" {
			common.ApiErrorMsg(c, "发货内容至少填写文字、图片或文件中的一项")
			return
		}
		if strings.TrimSpace(payload.Content) != "" {
			cipherText, nonce, _, err := model.EncryptMarketContent(payload.Content)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			p.ContentCipher, p.ContentNonce = cipherText, nonce
		}
	case model.MarketDeliverFile:
		files, _ := json.Marshal([]model.MarketDeliveryFile{{
			Key: payload.FileKey, Name: payload.FileName,
		}})
		p.DeliveryFiles = string(files)
		snapshot, err := model.BuildMarketDeliverySnapshot(&p)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		cipherText, nonce, _, err := model.EncryptMarketContent(snapshot)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		p.ContentCipher, p.ContentNonce = cipherText, nonce
	default:
		if payload.StockMode == model.MarketStockCopyable && strings.TrimSpace(payload.Content) != "" {
			cipherText, nonce, _, err := model.EncryptMarketContent(payload.Content)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			p.ContentCipher, p.ContentNonce = cipherText, nonce
		}
	}
	if err := model.DB.Create(&p).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "product.create", p.Id, 0, p.Name+" / "+strconv.Itoa(p.PriceQuota))
	common.ApiSuccess(c, buildMarketAdminView(p))
}

// AdminUpdateMarketProduct PUT /api/market/admin/products/:id
func AdminUpdateMarketProduct(c *gin.Context) {
	actor := c.GetInt("id")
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
	if err := validateMarketProductPayload(&payload); err != nil {
		common.ApiError(c, err)
		return
	}
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	updates := map[string]any{
		"name":            payload.Name,
		"subtitle":        payload.Subtitle,
		"description":     payload.Description,
		"cover_url":       payload.CoverUrl,
		"gallery":         payload.Gallery,
		"specs":           payload.Specs,
		"faq":             payload.Faq,
		"purchase_notes":  payload.PurchaseNotes,
		"category":        payload.Category,
		"price_quota":     payload.PriceQuota,
		"deliver_type":    payload.DeliverType,
		"stock_mode":      payload.StockMode,
		"quota_per_code":  payload.QuotaPerCode,
		"purchase_limit":  payload.PurchaseLimit,
		"visible_groups":  payload.VisibleGroups,
		"success_tips":    payload.SuccessTips,
		"file_key":        payload.FileKey,
		"file_name":       payload.FileName,
		"delivery_images": payload.DeliveryImages,
		"delivery_files":  payload.DeliveryFiles,
		"sort_order":      payload.SortOrder,
		"status":          payload.Status,
		"updated_at":      common.GetTimestamp(),
	}
	if payload.DeliverType == model.MarketDeliverBundle {
		updates["stock_mode"] = model.MarketStockCopyable
		updates["remain_stock"] = payload.RemainStock
	}
	if payload.DeliverType == model.MarketDeliverFile || payload.StockMode == model.MarketStockCopyable {
		updates["remain_stock"] = payload.RemainStock
	}
	switch payload.DeliverType {
	case model.MarketDeliverBundle:
		if strings.TrimSpace(payload.Content) == "" &&
			strings.TrimSpace(payload.DeliveryImages) == "" &&
			strings.TrimSpace(payload.DeliveryFiles) == "" && p.ContentCipher == "" {
			common.ApiErrorMsg(c, "发货内容至少填写文字、图片或文件中的一项")
			return
		}
		if strings.TrimSpace(payload.Content) != "" {
			cipherText, nonce, _, err := model.EncryptMarketContent(payload.Content)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			updates["content_cipher"] = cipherText
			updates["content_nonce"] = nonce
		}
	case model.MarketDeliverFile:
		files, _ := json.Marshal([]model.MarketDeliveryFile{{
			Key: payload.FileKey, Name: payload.FileName,
		}})
		updates["delivery_files"] = string(files)
		sp := *p
		sp.FileKey, sp.FileName = payload.FileKey, payload.FileName
		sp.DeliveryFiles = string(files)
		snapshot, err := model.BuildMarketDeliverySnapshot(&sp)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		cipherText, nonce, _, err := model.EncryptMarketContent(snapshot)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		updates["content_cipher"] = cipherText
		updates["content_nonce"] = nonce
	default:
		if payload.StockMode == model.MarketStockCopyable && strings.TrimSpace(payload.Content) != "" {
			cipherText, nonce, _, err := model.EncryptMarketContent(payload.Content)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			updates["content_cipher"] = cipherText
			updates["content_nonce"] = nonce
		}
	}
	if err := model.DB.Model(&model.MarketProduct{}).Where("id = ?", p.Id).Updates(updates).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "product.update", p.Id, 0, payload.Name)
	updated, _ := model.GetMarketProduct(p.Id)
	common.ApiSuccess(c, buildMarketAdminView(*updated))
}

// AdminMarketProductStatus PATCH /api/market/admin/products/:id/status
func AdminMarketProductStatus(c *gin.Context) {
	actor := c.GetInt("id")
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
	updates := map[string]any{"status": body.Status, "updated_at": common.GetTimestamp()}
	// 管理员对用户自售商品下架 = 强制下架，卖家不能再自己上架；重新上架则放行。
	if p.SellerUserId != model.MarketOfficialSeller {
		if body.Status == model.MarketStatusOff {
			updates["force_off"] = 1
		} else {
			updates["force_off"] = 0
		}
	}
	if err := model.DB.Model(&model.MarketProduct{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "product.status", id, 0, strconv.Itoa(body.Status))
	common.ApiSuccess(c, gin.H{"id": id, "status": body.Status, "force_off": updates["force_off"]})
}

// AdminDeleteMarketProduct DELETE /api/market/admin/products/:id
func AdminDeleteMarketProduct(c *gin.Context) {
	actor := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	if err := model.DB.Delete(&model.MarketProduct{}, id).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "product.delete", id, 0, "")
	common.ApiSuccess(c, gin.H{"id": id})
}

// AdminImportMarketStock POST /api/market/admin/products/:id/stock
func AdminImportMarketStock(c *gin.Context) {
	actor := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	var body struct {
		Lines []string `json:"lines"`
		Text  string   `json:"text"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || id <= 0 {
		common.ApiErrorMsg(c, "请求参数不合法")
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
	if len(lines) > marketStockImportMax {
		lines = lines[:marketStockImportMax]
	}
	imported, duplicated, empty, err := model.ImportMarketStock(actor, id, lines)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "stock.import", id, 0,
		"imported="+strconv.Itoa(imported)+" dup="+strconv.Itoa(duplicated))
	common.ApiSuccess(c, gin.H{
		"imported":   imported,
		"duplicated": duplicated,
		"empty":      empty,
	})
}

// AdminSetMarketCopyableStock POST /api/market/admin/products/:id/stock-quantity
// 调整「同一份内容卖 N 份」(copyable) 文本商品的可售份数。
// pool 模式库存来自卡密池（走导入/作废），bundle/file 走商品编辑，这里只接受 text+copyable，
// 且只更新 remain_stock，不触碰发货内容、价格或其他字段。
func AdminSetMarketCopyableStock(c *gin.Context) {
	actor := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	var body struct {
		RemainStock int `json:"remain_stock"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || id <= 0 {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	if body.RemainStock < 0 || body.RemainStock > 100000 {
		common.ApiErrorMsg(c, "库存数量不合法")
		return
	}
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.DeliverType != model.MarketDeliverText || p.StockMode != model.MarketStockCopyable {
		common.ApiErrorMsg(c, "该商品不支持直接设置库存数量")
		return
	}
	old := p.RemainStock
	now := common.GetTimestamp()
	res := model.DB.Model(&model.MarketProduct{}).
		Where("id = ? AND deliver_type = ? AND stock_mode = ?", id, model.MarketDeliverText, model.MarketStockCopyable).
		Updates(map[string]any{"remain_stock": body.RemainStock, "updated_at": now})
	if res.Error != nil {
		common.ApiError(c, res.Error)
		return
	}
	if res.RowsAffected != 1 {
		common.ApiErrorMsg(c, "商品状态已变化，请刷新后重试")
		return
	}
	model.WriteMarketAdminLog(actor, "stock.set", id, 0,
		"remain_stock "+strconv.Itoa(old)+" -> "+strconv.Itoa(body.RemainStock))
	updated, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, buildMarketAdminView(*updated))
}

// AdminListMarketStock GET /api/market/admin/products/:id/stock
func AdminListMarketStock(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	var rows []model.MarketStockItem
	if err := model.DB.Where("product_id = ?", id).Order("status ASC, id ASC").Limit(500).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]gin.H, 0, len(rows))
	for _, r := range rows {
		items = append(items, gin.H{
			"id":         r.Id,
			"preview":    r.Preview,
			"status":     r.Status,
			"order_id":   r.OrderId,
			"sold_to":    r.SoldTo,
			"sold_at":    r.SoldAt,
			"created_at": r.CreatedAt,
		})
	}
	common.ApiSuccess(c, gin.H{"items": items})
}

// AdminVoidMarketStock DELETE /api/market/admin/stock/:id
func AdminVoidMarketStock(c *gin.Context) {
	actor := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "库存不存在")
		return
	}
	var item model.MarketStockItem
	if err := model.DB.First(&item, id).Error; err != nil {
		common.ApiErrorMsg(c, "库存不存在")
		return
	}
	if item.Status != model.MarketItemAvailable {
		common.ApiErrorMsg(c, "只有未售出的内容可以作废")
		return
	}
	if err := model.DB.Model(&model.MarketStockItem{}).Where("id = ?", id).
		Update("status", model.MarketItemVoid).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "stock.void", item.ProductId, 0, "item="+strconv.Itoa(id))
	common.ApiSuccess(c, gin.H{"id": id})
}

// marketAdminOrderView 在订单行上补买家/卖家用户名，管理端不必再靠 id 认人。
type marketAdminOrderView struct {
	model.MarketOrder
	BuyerName  string `json:"buyer_name"`
	SellerName string `json:"seller_name"`
}

// marketUsernames 批量取用户名，避免订单列表逐行查询。
func marketUsernames(ids []int) map[int]string {
	uniq := make([]int, 0, len(ids))
	seen := make(map[int]bool, len(ids))
	for _, id := range ids {
		if id > 0 && !seen[id] {
			seen[id] = true
			uniq = append(uniq, id)
		}
	}
	out := make(map[int]string, len(uniq))
	if len(uniq) == 0 {
		return out
	}
	type userRow struct {
		Id       int
		Username string
	}
	var rows []userRow
	_ = model.DB.Table("users").Select("id, username").Where("id IN ?", uniq).Scan(&rows).Error
	for _, r := range rows {
		out[r.Id] = r.Username
	}
	return out
}

func marketOrderDisplayName(names map[int]string, id int) string {
	if id <= 0 {
		return ""
	}
	if name := strings.TrimSpace(names[id]); name != "" {
		return name
	}
	return "#" + strconv.Itoa(id)
}

// AdminListMarketOrders GET /api/market/admin/orders
// keyword 同时匹配交易号、商品名、买家用户名、卖家用户名。
func AdminListMarketOrders(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	if page < 1 {
		page = 1
	}
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}
	q := model.DB.Model(&model.MarketOrder{})
	if v, err := strconv.Atoi(c.Query("status")); err == nil && v > 0 {
		q = q.Where("status = ?", v)
	}
	if v, err := strconv.Atoi(c.Query("product_id")); err == nil && v > 0 {
		q = q.Where("product_id = ?", v)
	}
	if v, err := strconv.Atoi(c.Query("user_id")); err == nil && v > 0 {
		q = q.Where("user_id = ?", v)
	}
	if keyword := strings.TrimSpace(c.Query("keyword")); keyword != "" && len([]rune(keyword)) <= 40 {
		like := "%" + keyword + "%"
		var matched []int
		_ = model.DB.Table("users").Where("username LIKE ?", like).Limit(50).Pluck("id", &matched).Error
		if len(matched) > 0 {
			q = q.Where("(trade_no LIKE ? OR product_name LIKE ? OR user_id IN ? OR seller_user_id IN ?)",
				like, like, matched, matched)
		} else {
			q = q.Where("(trade_no LIKE ? OR product_name LIKE ?)", like, like)
		}
	}
	var total int64
	q.Count(&total)
	var orders []model.MarketOrder
	if err := q.Order("id DESC").Offset((page - 1) * pageSize).Limit(pageSize).Find(&orders).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	ids := make([]int, 0, len(orders)*2)
	for _, o := range orders {
		ids = append(ids, o.UserId, o.SellerUserId)
	}
	names := marketUsernames(ids)
	items := make([]marketAdminOrderView, 0, len(orders))
	for _, o := range orders {
		items = append(items, marketAdminOrderView{
			MarketOrder: o,
			BuyerName:   marketOrderDisplayName(names, o.UserId),
			SellerName:  marketOrderDisplayName(names, o.SellerUserId),
		})
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": total, "page": page, "page_size": pageSize})
}

// AdminResendMarketOrder POST /api/market/admin/orders/:id/resend
func AdminResendMarketOrder(c *gin.Context) {
	actor := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	var body struct {
		Reason string `json:"reason"`
	}
	_ = c.ShouldBindJSON(&body)
	if id <= 0 {
		common.ApiErrorMsg(c, "订单不存在")
		return
	}
	if strings.TrimSpace(body.Reason) == "" {
		common.ApiErrorMsg(c, "补发必须填写原因")
		return
	}
	items, err := model.ResendMarketOrder(actor, id, body.Reason)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "order.resend", 0, id, body.Reason)
	common.ApiSuccess(c, gin.H{"items": items})
}

// AdminRefundMarketOrder POST /api/market/admin/orders/:id/refund
func AdminRefundMarketOrder(c *gin.Context) {
	actor := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	var body struct {
		Reason string `json:"reason"`
	}
	_ = c.ShouldBindJSON(&body)
	if id <= 0 {
		common.ApiErrorMsg(c, "订单不存在")
		return
	}
	if strings.TrimSpace(body.Reason) == "" {
		common.ApiErrorMsg(c, "退款必须填写原因")
		return
	}
	if err := model.RefundMarketOrder(actor, id, body.Reason); err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "order.refund", 0, id, body.Reason)
	common.ApiSuccess(c, gin.H{"id": id})
}

// AdminRevealMarketOrderContent GET /api/market/admin/orders/:id/content
// 需要 market:content_read，且每次读取都留痕。
func AdminRevealMarketOrderContent(c *gin.Context) {
	actor := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "订单不存在")
		return
	}
	var order model.MarketOrder
	if err := model.DB.First(&order, id).Error; err != nil {
		common.ApiErrorMsg(c, "订单不存在")
		return
	}
	items, err := model.RevealMarketOrderItems(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "content.view", order.ProductId, id, "count="+strconv.Itoa(len(items)))
	c.Header("Cache-Control", "no-store")
	common.ApiSuccess(c, gin.H{"items": items})
}

// AdminMarketStats GET /api/market/admin/stats
func AdminMarketStats(c *gin.Context) {
	now := time.Now()
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Unix()

	var todayOrders, todayQuota, totalOrders, totalQuota int64
	model.DB.Model(&model.MarketOrder{}).
		Where("status = ? AND created_at >= ?", model.MarketOrderPaid, start).
		Select("COUNT(*)").Scan(&todayOrders)
	model.DB.Model(&model.MarketOrder{}).
		Where("status = ? AND created_at >= ?", model.MarketOrderPaid, start).
		Select("COALESCE(SUM(total_price),0)").Scan(&todayQuota)
	model.DB.Model(&model.MarketOrder{}).
		Where("status = ?", model.MarketOrderPaid).
		Select("COUNT(*)").Scan(&totalOrders)
	model.DB.Model(&model.MarketOrder{}).
		Where("status = ?", model.MarketOrderPaid).
		Select("COALESCE(SUM(total_price),0)").Scan(&totalQuota)

	var stockAvailable int64
	model.DB.Model(&model.MarketStockItem{}).
		Where("status = ?", model.MarketItemAvailable).Count(&stockAvailable)
	var copyableRemain int64
	model.DB.Model(&model.MarketProduct{}).
		Where("deliver_type = ? OR stock_mode = ?", model.MarketDeliverFile, model.MarketStockCopyable).
		Select("COALESCE(SUM(remain_stock),0)").Scan(&copyableRemain)

	var lowStock []gin.H
	var products []model.MarketProduct
	model.DB.Where("status = ?", model.MarketStatusOn).Limit(300).Find(&products)
	for _, p := range products {
		remain := model.MarketRemainStock(&p)
		if remain <= 3 {
			lowStock = append(lowStock, gin.H{"id": p.Id, "name": p.Name, "remain": remain})
		}
	}

	var pendingAudits int64
	model.DB.Model(&model.MarketProduct{}).
		Where("audit_status = ?", model.MarketAuditPending).Count(&pendingAudits)

	var commissionTotal, sellerPayout int64
	model.DB.Model(&model.MarketOrder{}).
		Where("status = ?", model.MarketOrderPaid).
		Select("COALESCE(SUM(commission),0)").Scan(&commissionTotal)
	model.DB.Model(&model.MarketOrder{}).
		Where("status = ?", model.MarketOrderPaid).
		Select("COALESCE(SUM(seller_income),0)").Scan(&sellerPayout)

	// 近 7 天日序列，供前端画销售曲线
	days := make([]gin.H, 0, 7)
	for i := 6; i >= 0; i-- {
		from := start - int64(i)*86400
		to := from + 86400
		var orders, gmv int64
		model.DB.Model(&model.MarketOrder{}).
			Where("status = ? AND created_at >= ? AND created_at < ?", model.MarketOrderPaid, from, to).
			Select("COUNT(*)").Scan(&orders)
		model.DB.Model(&model.MarketOrder{}).
			Where("status = ? AND created_at >= ? AND created_at < ?", model.MarketOrderPaid, from, to).
			Select("COALESCE(SUM(total_price),0)").Scan(&gmv)
		days = append(days, gin.H{
			"date":   time.Unix(from, 0).Format("01-02"),
			"orders": orders,
			"quota":  gmv,
		})
	}

	type topRow struct {
		ProductId   int
		ProductName string
		Quantity    int64
		Amount      int64
	}
	var top []topRow
	model.DB.Model(&model.MarketOrder{}).
		Where("status = ?", model.MarketOrderPaid).
		Select("product_id, MAX(product_name) AS product_name, COALESCE(SUM(quantity),0) AS quantity, COALESCE(SUM(total_price),0) AS amount").
		Group("product_id").
		Order("amount DESC").
		Limit(5).Scan(&top)
	topProducts := make([]gin.H, 0, len(top))
	for _, row := range top {
		topProducts = append(topProducts, gin.H{
			"id":       row.ProductId,
			"name":     row.ProductName,
			"quantity": row.Quantity,
			"amount":   row.Amount,
		})
	}

	// 手动记账：支付回调之外的收入/支出，单列展示不混 GMV。
	manual, err := readMarketLedgerTotals(start)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	common.ApiSuccess(c, gin.H{
		"today_orders":         todayOrders,
		"today_quota":          todayQuota,
		"total_orders":         totalOrders,
		"total_quota":          totalQuota,
		"stock_available":      stockAvailable + copyableRemain,
		"low_stock":            lowStock,
		"pending_audits":       pendingAudits,
		"commission_total":     commissionTotal,
		"seller_payout":        sellerPayout,
		"daily":                days,
		"top_products":         topProducts,
		"commission_pct":       model.MarketCommissionPercent(),
		"manual_income_today":  manual.IncomeToday,
		"manual_expense_today": manual.ExpenseToday,
		"manual_income_all":    manual.IncomeAll,
		"manual_expense_all":   manual.ExpenseAll,
	})
}

// AdminListMarketLogs GET /api/market/admin/logs
func AdminListMarketLogs(c *gin.Context) {
	var logs []model.MarketAdminLog
	if err := model.DB.Order("id DESC").Limit(100).Find(&logs).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": logs})
}

// AdminListMarketAudits GET /api/market/admin/audits?status=0
// 默认列待审；status=1 已通过，status=2 已驳回。
// marketPatchColumns 是卖家修改申请允许写入的列白名单。
// 库存、发货内容之外的发货表字段不在此列，审核时会被丢弃。
var marketPatchColumns = map[string]string{
	"name": "string", "subtitle": "string", "description": "string", "cover_url": "string",
	"gallery": "string", "specs": "string", "faq": "string", "purchase_notes": "string",
	"category": "string", "deliver_type": "string", "stock_mode": "string",
	"visible_groups": "string", "success_tips": "string",
	"delivery_images": "string", "delivery_files": "string",
	"content_cipher": "string", "content_nonce": "string",
	"test_cipher": "string", "test_nonce": "string",
	"price_quota": "int", "quota_per_code": "int", "purchase_limit": "int", "sort_order": "int",
	"remain_stock": "int",
}

// buildMarketPatchUpdates 把待审补丁 JSON 还原成只含白名单字段的 Updates map。
func buildMarketPatchUpdates(raw string) (map[string]any, error) {
	var patch map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &patch); err != nil {
		return nil, err
	}
	out := make(map[string]any, len(patch))
	for key, value := range patch {
		kind, allowed := marketPatchColumns[key]
		if !allowed {
			continue
		}
		if kind == "int" {
			var n int
			if err := json.Unmarshal(value, &n); err != nil {
				return nil, err
			}
			if key == "remain_stock" {
				if n < 0 {
					n = 0
				}
				if n > 100000 {
					n = 100000
				}
			}
			out[key] = n
			continue
		}
		var str string
		if err := json.Unmarshal(value, &str); err != nil {
			return nil, err
		}
		switch key {
		case "cover_url":
			str = normalizeMarketMediaURL(str)
		case "gallery":
			str = normalizeMarketGalleryURLs(str)
		case "delivery_images":
			str = normalizeMarketDeliveryImages(str)
		}
		out[key] = str
	}
	return out, nil
}

func AdminListMarketAudits(c *gin.Context) {
	status := 0
	if v, err := strconv.Atoi(c.DefaultQuery("status", "0")); err == nil {
		status = v
	}
	var rows []model.MarketProduct
	query := model.DB.Where("seller_user_id > 0")
	if status == model.MarketAuditPending {
		// 首次提交（audit_status=0）与「已上架商品的修改申请」（pending_patch 非空）都进审核队列。
		query = query.Where("audit_status = ? OR pending_patch <> ''", status)
	} else {
		query = query.Where("audit_status = ?", status)
	}
	if err := query.Order("id DESC").Limit(200).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]gin.H, 0, len(rows))
	for _, p := range rows {
		view := buildMarketAdminView(p)
		items = append(items, gin.H{
			"id":              view.Id,
			"name":            view.Name,
			"subtitle":        view.Subtitle,
			"description":     view.Description,
			"cover_url":       view.CoverUrl,
			"gallery":         view.Gallery,
			"category":        view.Category,
			"price_quota":     view.PriceQuota,
			"deliver_type":    view.DeliverType,
			"stock_mode":      view.StockMode,
			"delivery_images": view.DeliveryImages,
			"delivery_files":  view.DeliveryFiles,
			"delivery_text":   view.DeliveryText,
			"quota_per_code":  view.QuotaPerCode,
			"remain_stock":    view.RemainStock,
			"remain":          view.Remain,
			"status":          view.Status,
			"audit_status":    view.AuditStatus,
			"audit_note":      view.AuditNote,
			"seller_user_id":  view.SellerUserId,
			"pending_patch":   view.PendingPatch,
			"pending_at":      view.PendingAt,
			"created_at":      view.CreatedAt,
			"updated_at":      view.UpdatedAt,
		})
	}
	common.ApiSuccess(c, gin.H{"items": items})
}

// AdminAuditMarketProduct POST /api/market/admin/products/:id/audit
// action=approve 通过并上架；action=reject 驳回并强制下架（必须写原因）。
func AdminAuditMarketProduct(c *gin.Context) {
	actor := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	var body struct {
		Action string `json:"action"`
		Note   string `json:"note"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || id <= 0 {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	if len([]rune(body.Note)) > 200 {
		common.ApiErrorMsg(c, "审核备注过长")
		return
	}
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if p.SellerUserId == model.MarketOfficialSeller {
		common.ApiErrorMsg(c, "官方商品不需要审核")
		return
	}
	now := common.GetTimestamp()
	hasPatch := strings.TrimSpace(p.PendingPatch) != ""
	switch body.Action {
	case "approve":
		if hasPatch {
			// 修改申请通过：只覆盖补丁里的字段，未改动的库存款/卡密保持原样
			// （copyable/bundle 的 remain_stock 属于卖家显式改动，只会在补丁里显式出现时覆盖）。
			updates, err := buildMarketPatchUpdates(p.PendingPatch)
			if err != nil {
				common.ApiErrorMsg(c, "修改内容解析失败")
				return
			}
			updates["pending_patch"] = ""
			updates["pending_at"] = int64(0)
			updates["audit_note"] = body.Note
			updates["audited_by"] = actor
			updates["audited_at"] = now
			updates["updated_at"] = now
			if p.Status != model.MarketStatusOn {
				updates["status"] = model.MarketStatusOn
			}
			if err := model.DB.Model(&model.MarketProduct{}).Where("id = ?", id).Updates(updates).Error; err != nil {
				common.ApiError(c, err)
				return
			}
			model.WriteMarketAdminLog(actor, "product.audit.approve.patch", id, 0, p.Name)
			break
		}
		if err := model.DB.Model(&model.MarketProduct{}).Where("id = ?", id).
			Updates(map[string]any{
				"audit_status": model.MarketAuditApproved,
				"audit_note":   body.Note,
				"audited_by":   actor,
				"audited_at":   now,
				"status":       model.MarketStatusOn,
				"force_off":    0,
				"updated_at":   now,
			}).Error; err != nil {
			common.ApiError(c, err)
			return
		}
		model.WriteMarketAdminLog(actor, "product.audit.approve", id, 0, p.Name)
	case "reject":
		if strings.TrimSpace(body.Note) == "" {
			common.ApiErrorMsg(c, "驳回必须填写原因")
			return
		}
		if hasPatch {
			// 驳回修改申请：丢弃补丁，旧版保持原状（含上下架状态）。
			if err := model.DB.Model(&model.MarketProduct{}).Where("id = ?", id).
				Updates(map[string]any{
					"pending_patch": "",
					"pending_at":    int64(0),
					"audit_note":    body.Note,
					"audited_by":    actor,
					"audited_at":    now,
					"updated_at":    now,
				}).Error; err != nil {
				common.ApiError(c, err)
				return
			}
			model.WriteMarketAdminLog(actor, "product.audit.reject.patch", id, 0, body.Note)
			break
		}
		if err := model.DB.Model(&model.MarketProduct{}).Where("id = ?", id).
			Updates(map[string]any{
				"audit_status": model.MarketAuditRejected,
				"audit_note":   body.Note,
				"audited_by":   actor,
				"audited_at":   now,
				"status":       model.MarketStatusOff,
				"updated_at":   now,
			}).Error; err != nil {
			common.ApiError(c, err)
			return
		}
		model.WriteMarketAdminLog(actor, "product.audit.reject", id, 0, body.Note)
	default:
		common.ApiErrorMsg(c, "action 不合法")
		return
	}
	updated, _ := model.GetMarketProduct(id)
	common.ApiSuccess(c, buildMarketAdminView(*updated))
}

// AdminMarketTestContent GET /api/market/admin/products/:id/test-content
// 管理员查看卖家提交的测试卡密，用于审核核验；每次查看写审计。
func AdminMarketTestContent(c *gin.Context) {
	actor := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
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
	model.WriteMarketAdminLog(actor, "product.test_view", id, 0, "test content revealed")
	common.ApiSuccess(c, gin.H{"content": plain})
}

// AdminMarketDepositInfo GET /api/market/admin/deposit
func AdminMarketDepositInfo(c *gin.Context) {
	common.ApiSuccess(c, gin.H{
		"amount":         model.MarketSellerDepositQuota(),
		"default_amount": model.MarketSellerDepositDefaultQuota,
	})
}

// AdminMarketDeposit PATCH /api/market/admin/deposit
// 调卖家保证金金额（额度单位），0 表示免收。
func AdminMarketDeposit(c *gin.Context) {
	actor := c.GetInt("id")
	var body struct {
		Amount int64 `json:"amount"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.Amount < 0 {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	if err := model.SetMarketSellerDepositQuota(body.Amount); err != nil {
		common.ApiError(c, err)
		return
	}
	model.WriteMarketAdminLog(actor, "deposit.update", 0, 0, strconv.FormatInt(body.Amount, 10))
	common.ApiSuccess(c, gin.H{"amount": body.Amount})
}

// AdminGetMarketProduct GET /api/market/admin/products/:id
// 审核/管理时看完整商品信息（含未脱敏的描述、规格、FAQ、图集）。
func AdminGetMarketProduct(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, buildMarketAdminView(*p))
}

// AdminPreviewMarketProduct GET /api/market/admin/products/:id/preview
//
// 管理员预览任意商品：不受上下架 / 审核状态限制，返回结构与买家详情一致
// （发货内容脱敏），前端用它渲染「用户看到啥样」。
func AdminPreviewMarketProduct(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "商品不存在")
		return
	}
	p, err := model.GetMarketProduct(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, buildMarketProductView(*p))
}
