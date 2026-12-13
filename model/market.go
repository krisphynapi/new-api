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

// Market（卡密市场）—— 站内发卡台。
//
// 设计要点：
//   - 商品、库存、订单、发货明细、管理审计五张表，全部在主库 DB。
//     原因只有一个：扣款要改 users.quota，必须和库存/订单在同一个事务里。
//   - 卡密内容一律 AES-256-GCM 落库，密钥复用 accessTokenKey() 的持久化
//     option（不用 common.CryptoSecret —— 未配置时它是每进程随机 UUID，
//     重启后旧卡密全部解不开）。
//   - 机密字段全部 json:"-"，序列化层拿不到；列表只给 preview（前4…后4）。

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	MarketStatusOff = 0
	MarketStatusOn  = 1

	MarketDeliverText  = "text"
	MarketDeliverQuota = "quota_redemption"
	MarketDeliverFile  = "file"
	// MarketDeliverBundle 是富内容发货：文字 + 图片 + 文件。
	MarketDeliverBundle = "bundle"

	MarketStockPool     = "pool"
	MarketStockCopyable = "copyable"

	MarketItemAvailable = 0
	MarketItemSold      = 1
	MarketItemVoid      = 2

	MarketOrderPaid     = 1
	MarketOrderRefunded = 2
	MarketOrderClosed   = 3

	// 审核状态：官方商品默认通过；用户自售商品需管理员审核后才能上架。
	MarketAuditPending  = 0
	MarketAuditApproved = 1
	MarketAuditRejected = 2

	// MarketOfficialSeller 是官方商品的卖家占位 id（root 建的商品）。
	MarketOfficialSeller = 0

	MarketContentPreviewKeep = 4

	// 售后工单状态：0 待处理、1 处理中、2 已关闭。
	MarketAfterSaleOpen       = 0
	MarketAfterSaleProcessing = 1
	MarketAfterSaleClosed     = 2

	// 售后会话角色。
	MarketAfterSaleRoleBuyer  = "buyer"
	MarketAfterSaleRoleSeller = "seller"
	MarketAfterSaleRoleAdmin  = "admin"
	MarketAfterSaleRoleSystem = "system"

	// 售后消息 / 补货备注长度上限。
	MarketAfterSaleMessageMaxLen = 2000
	MarketRestockNoteMaxLen      = 300

	// 补货请求状态：0 待处理、1 已处理。
	MarketRestockOpen    = 0
	MarketRestockHandled = 1
)

var (
	ErrMarketProductNotFound   = errors.New("商品不存在")
	ErrMarketProductOffShelf   = errors.New("商品已下架")
	ErrMarketGroupDenied       = errors.New("当前分组不可购买该商品")
	ErrMarketInsufficientQuota = errors.New("额度不足")
	ErrMarketOutOfStock        = errors.New("库存不足")
	ErrMarketInvalidQuantity   = errors.New("购买数量不合法")
	ErrMarketInvalidPrice      = errors.New("商品价格未配置")
	ErrMarketPurchaseLimit     = errors.New("超过每人限购数量")
	ErrMarketContentInvalid    = errors.New("内容无效")
	ErrMarketAuditPending      = errors.New("商品待审核，暂不可售")
	ErrMarketForceOff          = errors.New("商品已被管理员下架，请联系管理员恢复")
	ErrMarketAuditRejected     = errors.New("商品审核未通过")
	ErrMarketSellerLimit       = errors.New("自售商品数量已达上限")
	ErrMarketNotYourProduct    = errors.New("只能操作自己的商品")
	ErrMarketSellerDisabled    = errors.New("自售功能已关闭")
)

type MarketProduct struct {
	Id            int    `json:"id" gorm:"primaryKey"`
	Name          string `json:"name" gorm:"type:varchar(120);not null"`
	Subtitle      string `json:"subtitle" gorm:"type:varchar(200)"`
	Description   string `json:"description" gorm:"type:text"`
	CoverUrl      string `json:"cover_url" gorm:"type:varchar(500)"`
	Gallery       string `json:"gallery" gorm:"type:text"`
	Specs         string `json:"specs" gorm:"type:text"`
	Faq           string `json:"faq" gorm:"type:text"`
	PurchaseNotes string `json:"purchase_notes" gorm:"type:text"`
	Category      string `json:"category" gorm:"type:varchar(40);index"`
	PriceQuota    int    `json:"price_quota" gorm:"not null;default:0"`
	DeliverType   string `json:"deliver_type" gorm:"type:varchar(20);default:'text'"`
	StockMode     string `json:"stock_mode" gorm:"type:varchar(16);default:'pool'"`
	QuotaPerCode  int    `json:"quota_per_code" gorm:"default:0"`
	ContentCipher string `json:"-" gorm:"type:text"`
	ContentNonce  string `json:"-" gorm:"type:varchar(64)"`
	RemainStock   int    `json:"remain_stock" gorm:"default:0"`
	PurchaseLimit int    `json:"purchase_limit" gorm:"default:0"`
	VisibleGroups string `json:"visible_groups" gorm:"type:varchar(200)"`
	SuccessTips   string `json:"success_tips" gorm:"type:text"`
	FileKey       string `json:"-" gorm:"type:varchar(80)"`
	FileName      string `json:"file_name" gorm:"type:varchar(200)"`
	FileSize      int64  `json:"file_size" gorm:"default:0"`
	// 富内容发货：图片 URL 列表与文件元数据列表（JSON）。
	// 文件 key 只通过订单快照下发，商品公开接口不会序列化这两个字段。
	DeliveryImages string `json:"-" gorm:"type:text"`
	DeliveryFiles  string `json:"-" gorm:"type:text"`
	SortOrder      int    `json:"sort_order" gorm:"default:0"`
	Status         int    `json:"status" gorm:"not null;default:0"`
	// ForceOff=1 表示管理员强制下架：卖家不能自行重新上架，只能联系管理员放行。
	ForceOff int `json:"force_off" gorm:"not null;default:0"`
	// 自售：seller_user_id=0 表示官方商品；审核通过前 status 保持下架。
	SellerUserId int    `json:"seller_user_id" gorm:"index;default:0"`
	AuditStatus  int    `json:"audit_status" gorm:"index;not null;default:0"`
	AuditNote    string `json:"audit_note" gorm:"type:varchar(200)"`
	AuditedBy    int    `json:"audited_by"`
	AuditedAt    int64  `json:"audited_at"`
	TestCipher   string `json:"-" gorm:"type:text"`
	TestNonce    string `json:"-" gorm:"type:varchar(64)"`
	// PendingPatch 保存已上架商品的修改申请（JSON，仅含改动字段）。
	// 审核通过后按字段覆盖旧版；库存与已售卡密永远不进 patch，避免重复发货。
	PendingPatch string         `json:"pending_patch" gorm:"type:text"`
	PendingAt    int64          `json:"pending_at" gorm:"bigint;not null;default:0"`
	CreatedBy    int            `json:"created_by"`
	CreatedAt    int64          `json:"created_at"`
	UpdatedAt    int64          `json:"updated_at"`
	DeletedAt    gorm.DeletedAt `json:"-"`
}

type MarketStockItem struct {
	Id            int    `json:"id" gorm:"primaryKey"`
	ProductId     int    `json:"product_id" gorm:"index:idx_market_pick,priority:1;uniqueIndex:uk_market_item_hash,priority:1"`
	ContentCipher string `json:"-" gorm:"type:text;not null"`
	ContentNonce  string `json:"-" gorm:"type:varchar(64);not null"`
	ContentHash   string `json:"-" gorm:"type:char(64);not null;uniqueIndex:uk_market_item_hash,priority:2"`
	Preview       string `json:"preview" gorm:"type:varchar(40)"`
	Status        int    `json:"status" gorm:"index:idx_market_pick,priority:2;default:0"`
	OrderId       int    `json:"order_id" gorm:"default:0"`
	SoldTo        int    `json:"sold_to" gorm:"default:0"`
	SoldAt        int64  `json:"sold_at" gorm:"default:0"`
	CreatedAt     int64  `json:"created_at"`
}

type MarketOrder struct {
	Id             int    `json:"id" gorm:"primaryKey"`
	TradeNo        string `json:"trade_no" gorm:"type:varchar(40);uniqueIndex"`
	UserId         int    `json:"user_id" gorm:"index:idx_market_user;uniqueIndex:uk_market_idem,priority:1"`
	ProductId      int    `json:"product_id" gorm:"index"`
	ProductName    string `json:"product_name" gorm:"type:varchar(120)"`
	Quantity       int    `json:"quantity"`
	UnitPrice      int    `json:"unit_price"`
	TotalPrice     int    `json:"total_price"`
	Status         int    `json:"status" gorm:"default:1"`
	IdempotencyKey string `json:"-" gorm:"type:varchar(64);uniqueIndex:uk_market_idem,priority:2"`
	Remark         string `json:"remark" gorm:"type:varchar(200)"`
	// 自售结算：卖家实收额度、平台抽成；退款时按这两列从卖家追回。
	SellerUserId int   `json:"seller_user_id" gorm:"index;default:0"`
	SellerIncome int   `json:"seller_income" gorm:"default:0"`
	Commission   int   `json:"commission" gorm:"default:0"`
	CreatedAt    int64 `json:"created_at" gorm:"index"`
	RefundedAt   int64 `json:"refunded_at" gorm:"default:0"`
}

type MarketOrderItem struct {
	Id            int    `json:"id" gorm:"primaryKey"`
	OrderId       int    `json:"order_id" gorm:"index"`
	ProductId     int    `json:"product_id" gorm:"index"`
	StockItemId   int    `json:"stock_item_id" gorm:"default:0"`
	ContentCipher string `json:"-" gorm:"type:text;not null"`
	ContentNonce  string `json:"-" gorm:"type:varchar(64);not null"`
	DeliveredAt   int64  `json:"delivered_at"`
	Revoked       int    `json:"revoked" gorm:"default:0"`
}

// MarketAfterSale 是订单售后工单：买家对已支付订单发起。
//
// 一条工单是一个三方会话：买家、卖家（官方商品为 0）、站点管理员都可以在
// 同一条消息流里发言；管理员始终能看到全部工单。Reply 保留为最后一条
// 管理员回复的兼容字段，完整对话在 MarketAfterSaleMessage 里。
type MarketAfterSale struct {
	Id           int    `json:"id" gorm:"primaryKey"`
	OrderId      int    `json:"order_id" gorm:"index;not null"`
	UserId       int    `json:"user_id" gorm:"index;not null"`
	ProductId    int    `json:"product_id" gorm:"index;default:0"`
	ProductName  string `json:"product_name" gorm:"type:varchar(120)"`
	SellerUserId int    `json:"seller_user_id" gorm:"index;default:0"`
	Reason       string `json:"reason" gorm:"type:text;not null"`
	Reply        string `json:"reply" gorm:"type:text"`
	// Status 0=待处理 1=处理中/已回复 2=已关闭
	Status    int `json:"status" gorm:"index;not null;default:0"`
	RepliedBy int `json:"replied_by" gorm:"default:0"`
	// 未读计数按角色分开：买家、卖家、管理员各自清零，互不影响。
	UserUnread    int   `json:"user_unread" gorm:"not null;default:0"`
	SellerUnread  int   `json:"seller_unread" gorm:"not null;default:0"`
	AdminUnread   int   `json:"admin_unread" gorm:"not null;default:0"`
	LastMessageAt int64 `json:"last_message_at" gorm:"bigint;not null;default:0"`
	CreatedAt     int64 `json:"created_at" gorm:"bigint;not null;default:0"`
	UpdatedAt     int64 `json:"updated_at" gorm:"bigint;not null;default:0"`

	// Messages 仅在读取详情时填充，不落库。
	Messages []*MarketAfterSaleMessage `json:"messages,omitempty" gorm:"-"`
}

// MarketAfterSaleMessage 是售后会话里的一条消息。
type MarketAfterSaleMessage struct {
	Id          int    `json:"id" gorm:"primaryKey"`
	AfterSaleId int    `json:"after_sale_id" gorm:"index;not null"`
	AuthorId    int    `json:"author_id" gorm:"not null;default:0"`
	AuthorName  string `json:"author_name" gorm:"type:varchar(64)"`
	// AuthorRole: buyer / seller / admin / system
	AuthorRole string `json:"author_role" gorm:"type:varchar(16);not null;default:'buyer'"`
	Content    string `json:"content" gorm:"type:text;not null"`
	CreatedAt  int64  `json:"created_at" gorm:"bigint;not null;default:0"`
}

// MarketRestockRequest 是商品详情页的「补货」请求。
// 官方商品 seller_user_id=0，只通知管理员；用户商品同时通知卖家和管理员。
type MarketRestockRequest struct {
	Id           int    `json:"id" gorm:"primaryKey"`
	ProductId    int    `json:"product_id" gorm:"index;not null"`
	ProductName  string `json:"product_name" gorm:"type:varchar(120)"`
	SellerUserId int    `json:"seller_user_id" gorm:"index;not null;default:0"`
	UserId       int    `json:"user_id" gorm:"index;not null;default:0"`
	Note         string `json:"note" gorm:"type:varchar(300)"`
	// Status 0=待处理 1=已处理
	Status    int   `json:"status" gorm:"index;not null;default:0"`
	HandledBy int   `json:"handled_by" gorm:"not null;default:0"`
	HandledAt int64 `json:"handled_at" gorm:"bigint;not null;default:0"`
	CreatedAt int64 `json:"created_at" gorm:"bigint;not null;default:0"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;not null;default:0"`
}

type MarketAdminLog struct {
	Id        int    `json:"id" gorm:"primaryKey"`
	Actor     int    `json:"actor" gorm:"index"`
	Action    string `json:"action" gorm:"type:varchar(40);index"`
	ProductId int    `json:"product_id" gorm:"default:0"`
	OrderId   int    `json:"order_id" gorm:"default:0"`
	Detail    string `json:"detail" gorm:"type:varchar(500)"`
	CreatedAt int64  `json:"created_at" gorm:"index"`
}

// MarketDeliveryFile 是富内容发货里的一个附件。
type MarketDeliveryFile struct {
	Key  string `json:"key"`
	Name string `json:"name"`
	Size int64  `json:"size"`
}

// MarketLedgerEntry 是市场后台的手动记账条目：支付回调之外的收入/支出
// （线下收款、采购成本等），统计页单列展示，不混入订单 GMV 口径。
// Direction 0=收入 1=支出；Amount 为额度（quota），支出记正数。
type MarketLedgerEntry struct {
	Id        int    `json:"id" gorm:"primaryKey"`
	Direction int    `json:"direction" gorm:"index;not null;default:0"`
	Amount    int64  `json:"amount" gorm:"not null"`
	Note      string `json:"note" gorm:"type:varchar(300)"`
	CreatedBy int    `json:"created_by" gorm:"not null;default:0"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;index;not null;default:0"`
}

func (MarketLedgerEntry) TableName() string {
	return "market_ledger_entries"
}

// MarketDeliverySnapshot 是下单时固化到订单明细里的发货快照。
// Version 必须为 1，避免把普通 JSON 卡密误判成富内容。
type MarketDeliverySnapshot struct {
	Version int                  `json:"v"`
	Text    string               `json:"text,omitempty"`
	Images  []string             `json:"images,omitempty"`
	Files   []MarketDeliveryFile `json:"files,omitempty"`
}

// BuildMarketDeliverySnapshot 把商品当前的文字/图片/文件拼成可加密的快照 JSON。
func BuildMarketDeliverySnapshot(p *MarketProduct) (string, error) {
	snap := MarketDeliverySnapshot{Version: 1}
	if p.DeliverType == MarketDeliverFile {
		if p.FileKey != "" {
			snap.Files = []MarketDeliveryFile{{Key: p.FileKey, Name: p.FileName, Size: p.FileSize}}
		}
		buf, err := json.Marshal(snap)
		if err != nil {
			return "", err
		}
		return string(buf), nil
	}
	if p.ContentCipher != "" {
		text, err := DecryptMarketContent(p.ContentCipher, p.ContentNonce)
		if err != nil {
			return "", err
		}
		snap.Text = text
	}
	if strings.TrimSpace(p.DeliveryImages) != "" {
		if err := json.Unmarshal([]byte(p.DeliveryImages), &snap.Images); err != nil {
			return "", err
		}
	}
	if strings.TrimSpace(p.DeliveryFiles) != "" {
		if err := json.Unmarshal([]byte(p.DeliveryFiles), &snap.Files); err != nil {
			return "", err
		}
	}
	buf, err := json.Marshal(snap)
	if err != nil {
		return "", err
	}
	return string(buf), nil
}

// ParseMarketDeliverySnapshot 尝试解析发货快照；不是快照时返回 nil, false。
func ParseMarketDeliverySnapshot(plain string) (*MarketDeliverySnapshot, bool) {
	if !strings.HasPrefix(strings.TrimSpace(plain), "{") {
		return nil, false
	}
	var snap MarketDeliverySnapshot
	if err := json.Unmarshal([]byte(plain), &snap); err != nil || snap.Version != 1 {
		return nil, false
	}
	if snap.Text == "" && len(snap.Images) == 0 && len(snap.Files) == 0 {
		return nil, false
	}
	return &snap, true
}

// ---------------------------------------------------------------------------
// 售后会话与补货通知
// ---------------------------------------------------------------------------

// AddMarketAfterSaleUnread 原子累加售后工单未读；delta 可为负，最低为 0。
func AddMarketAfterSaleUnread(afterSaleID, userDelta, sellerDelta, adminDelta int) error {
	updates := map[string]any{}
	if userDelta != 0 {
		updates["user_unread"] = gorm.Expr("CASE WHEN user_unread + ? < 0 THEN 0 ELSE user_unread + ? END", userDelta, userDelta)
	}
	if sellerDelta != 0 {
		updates["seller_unread"] = gorm.Expr("CASE WHEN seller_unread + ? < 0 THEN 0 ELSE seller_unread + ? END", sellerDelta, sellerDelta)
	}
	if adminDelta != 0 {
		updates["admin_unread"] = gorm.Expr("CASE WHEN admin_unread + ? < 0 THEN 0 ELSE admin_unread + ? END", adminDelta, adminDelta)
	}
	if len(updates) == 0 {
		return nil
	}
	return DB.Model(&MarketAfterSale{}).Where("id = ?", afterSaleID).Updates(updates).Error
}

// ClearMarketAfterSaleUnread 清零当前角色看到的未读，role 取 buyer/seller/admin。
func ClearMarketAfterSaleUnread(afterSaleID int, role string) error {
	column := ""
	switch role {
	case MarketAfterSaleRoleBuyer:
		column = "user_unread"
	case MarketAfterSaleRoleSeller:
		column = "seller_unread"
	case MarketAfterSaleRoleAdmin:
		column = "admin_unread"
	default:
		return nil
	}
	return DB.Model(&MarketAfterSale{}).Where("id = ?", afterSaleID).UpdateColumn(column, 0).Error
}

// SumMarketAfterSaleUnread 返回指定角色/对象的未读总数。
func SumMarketAfterSaleUnread(role string, userId int) int64 {
	var total int64
	q := DB.Model(&MarketAfterSale{}).Where("status <> ?", MarketAfterSaleClosed)
	switch role {
	case MarketAfterSaleRoleBuyer:
		q = q.Where("user_id = ?", userId)
		q.Select("COALESCE(SUM(user_unread),0)").Scan(&total)
	case MarketAfterSaleRoleSeller:
		q = q.Where("seller_user_id = ?", userId)
		q.Select("COALESCE(SUM(seller_unread),0)").Scan(&total)
	case MarketAfterSaleRoleAdmin:
		q.Select("COALESCE(SUM(admin_unread),0)").Scan(&total)
	}
	return total
}

// CountOpenMarketRestockRequests 统计待处理补货请求；sellerUserId<0 表示全站。
func CountOpenMarketRestockRequests(sellerUserId int) int64 {
	var total int64
	q := DB.Model(&MarketRestockRequest{}).Where("status = ?", MarketRestockOpen)
	if sellerUserId >= 0 {
		q = q.Where("seller_user_id = ?", sellerUserId)
	}
	q.Count(&total)
	return total
}

// ---------------------------------------------------------------------------
// 内容加密
// ---------------------------------------------------------------------------

// EncryptMarketContent 加密一段发货内容，返回密文、nonce 与明文哈希。
// 哈希用于同商品内去重：导入时 duplicate 直接跳过，不重复占用库存行。
func EncryptMarketContent(plain string) (cipherText, nonce, hash string, err error) {
	plain = strings.TrimSpace(plain)
	if plain == "" {
		return "", "", "", ErrMarketContentInvalid
	}
	key, err := accessTokenKey()
	if err != nil {
		return "", "", "", err
	}
	aead, err := newAccessTokenGCM(key)
	if err != nil {
		return "", "", "", err
	}
	n := make([]byte, aead.NonceSize())
	if _, err = io.ReadFull(rand.Reader, n); err != nil {
		return "", "", "", err
	}
	sealed := aead.Seal(nil, n, []byte(plain), nil)
	sum := sha256.Sum256([]byte(plain))
	return base64.StdEncoding.EncodeToString(sealed),
		base64.StdEncoding.EncodeToString(n),
		hex.EncodeToString(sum[:]),
		nil
}

// DecryptMarketContent 解密发货内容。
func DecryptMarketContent(cipherText, nonce string) (string, error) {
	key, err := accessTokenKey()
	if err != nil {
		return "", err
	}
	aead, err := newAccessTokenGCM(key)
	if err != nil {
		return "", err
	}
	sealed, err := base64.StdEncoding.DecodeString(cipherText)
	if err != nil {
		return "", ErrMarketContentInvalid
	}
	n, err := base64.StdEncoding.DecodeString(nonce)
	if err != nil || len(n) != aead.NonceSize() {
		return "", ErrMarketContentInvalid
	}
	plain, err := aead.Open(nil, n, sealed, nil)
	if err != nil {
		return "", ErrMarketContentInvalid
	}
	return string(plain), nil
}

// MarketContentPreview 生成「前4…后4」的脱敏预览，给管理员认货用。
// 长度不足 8 位时只给前 2 位加省略号，绝不整段回显。
func MarketContentPreview(plain string) string {
	plain = strings.TrimSpace(plain)
	r := []rune(plain)
	if len(r) == 0 {
		return ""
	}
	if len(r) <= MarketContentPreviewKeep*2 {
		if len(r) <= 2 {
			return "…"
		}
		return string(r[:2]) + "…"
	}
	return string(r[:MarketContentPreviewKeep]) + "…" + string(r[len(r)-MarketContentPreviewKeep:])
}

// ---------------------------------------------------------------------------
// 查询
// ---------------------------------------------------------------------------

// GroupVisibleIn 判断商品对某个分组是否可见；VisibleGroups 为空 = 全部可见。
func (p *MarketProduct) GroupVisibleIn(group string) bool {
	raw := strings.TrimSpace(p.VisibleGroups)
	if raw == "" {
		return true
	}
	for _, g := range strings.Split(raw, ",") {
		if strings.TrimSpace(g) == group {
			return true
		}
	}
	return false
}

// MarketRemainStock 返回商品的可售数量：
// pool 模式数池里 available 的行；copyable/file/quota 模式读 remain_stock。
func MarketRemainStock(p *MarketProduct) int {
	if p.DeliverType == MarketDeliverQuota || p.StockMode == MarketStockCopyable {
		return p.RemainStock
	}
	var count int64
	DB.Model(&MarketStockItem{}).
		Where("product_id = ? AND status = ?", p.Id, MarketItemAvailable).
		Count(&count)
	return int(count)
}

// MarketSoldCount 返回商品已售份数（含已退款，退款不退量，作废后仍计入销量）。
func MarketSoldCount(productId int) int64 {
	var sum int64
	DB.Model(&MarketOrder{}).
		Where("product_id = ? AND status <> ?", productId, MarketOrderClosed).
		Select("COALESCE(SUM(quantity),0)").Scan(&sum)
	return sum
}

// GetMarketProduct 取一个未删除的商品。
func GetMarketProduct(id int) (*MarketProduct, error) {
	var p MarketProduct
	if err := DB.First(&p, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrMarketProductNotFound
		}
		return nil, err
	}
	return &p, nil
}

// ListMarketProducts 用户侧商品列表：只回上架、且当前分组可见的。
func ListMarketProducts(group, keyword, category string) ([]MarketProduct, error) {
	var list []MarketProduct
	q := DB.Where("status = ? AND audit_status = ?", MarketStatusOn, MarketAuditApproved).
		Order("sort_order DESC, id DESC").
		Limit(200)
	if keyword != "" {
		q = q.Where("name LIKE ?", "%"+keyword+"%")
	}
	if category != "" {
		q = q.Where("category = ?", category)
	}
	if err := q.Find(&list).Error; err != nil {
		return nil, err
	}
	out := make([]MarketProduct, 0, len(list))
	for _, p := range list {
		if p.GroupVisibleIn(group) {
			out = append(out, p)
		}
	}
	return out, nil
}

// WriteMarketAdminLog 记一条管理审计。Detail 里绝不写卡密明文。
func WriteMarketAdminLog(actor int, action string, productId, orderId int, detail string) {
	if len([]rune(detail)) > 480 {
		detail = string([]rune(detail)[:480])
	}
	_ = DB.Create(&MarketAdminLog{
		Actor:     actor,
		Action:    action,
		ProductId: productId,
		OrderId:   orderId,
		Detail:    detail,
		CreatedAt: common.GetTimestamp(),
	}).Error
}

// MarketCommissionPercent 返回平台抽成百分比（0-50），未配置时默认 10。
// 值存在 options 表 key=market_commission_percent，管理员可在市场管理里调整。
func MarketCommissionPercent() int {
	raw := strings.TrimSpace(common.OptionMap["market_commission_percent"])
	if raw == "" {
		return 10
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return 10
	}
	if v < 0 {
		return 0
	}
	if v > 50 {
		return 50
	}
	return v
}

// MarketSplitIncome 按当前抽成把成交额拆成卖家收入与平台抽成。
// 抽成按整数向上取整，保证平台不亏、卖家收入不为负。
func MarketSplitIncome(total int) (income int, commission int) {
	if total <= 0 {
		return 0, 0
	}
	pct := MarketCommissionPercent()
	commission = (total*pct + 99) / 100
	income = total - commission
	if income < 0 {
		income = 0
	}
	return income, commission
}

// MarketAuditStatusText 供前端/日志展示审核状态。
func MarketAuditStatusText(status int) string {
	switch status {
	case MarketAuditPending:
		return "pending"
	case MarketAuditApproved:
		return "approved"
	case MarketAuditRejected:
		return "rejected"
	default:
		return "unknown"
	}
}

// ===== 卖家保证金 =====

// MarketSellerDepositDefaultQuota 保证金默认额度：按站点 1 USD=7 折算，约合 ¥5。
// 管理员可用 options 的 market_seller_deposit 覆盖（额度单位），填 0 表示免收。
const MarketSellerDepositDefaultQuota int64 = 350000

var ErrMarketDepositRequired = errors.New("发布商品前需先缴纳卖家保证金")

// MarketSellerProfile 卖家入驻保证金台账；PayMarketSellerDeposit 幂等，一个账号只收一次。
type MarketSellerProfile struct {
	UserId        int   `json:"user_id" gorm:"primaryKey"`
	DepositQuota  int64 `json:"deposit_quota" gorm:"not null;default:0"`
	DepositPaidAt int64 `json:"deposit_paid_at" gorm:"not null;default:0"`
	CreatedAt     int64 `json:"created_at"`
	UpdatedAt     int64 `json:"updated_at"`
}

// MarketSellerDepositQuota 读保证金金额（额度单位）。
func MarketSellerDepositQuota() int64 {
	// 以数据库为准，多实例（test/生产共库）改完立即一致；读不到再回退内存/default。
	raw := ""
	var opt Option
	if err := DB.Where(commonKeyCol+" = ?", "market_seller_deposit").First(&opt).Error; err == nil {
		raw = strings.TrimSpace(opt.Value)
	} else {
		common.OptionMapRWMutex.RLock()
		raw = strings.TrimSpace(common.OptionMap["market_seller_deposit"])
		common.OptionMapRWMutex.RUnlock()
	}
	if raw == "" {
		return MarketSellerDepositDefaultQuota
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v < 0 {
		return MarketSellerDepositDefaultQuota
	}
	if v > int64(common.MaxWalletQuota) {
		return int64(common.MaxWalletQuota)
	}
	return v
}

// MarketSellerDepositPaid 返回已缴额度与是否已缴。
func MarketSellerDepositPaid(userId int) (int64, bool) {
	var profile MarketSellerProfile
	if err := DB.Where("user_id = ?", userId).First(&profile).Error; err != nil {
		return 0, false
	}
	return profile.DepositQuota, true
}

// PayMarketSellerDeposit 扣一次保证金：锁用户行后再查台账，保证同一账号并发也只扣一次。
func PayMarketSellerDeposit(userId int) (int64, error) {
	amount := MarketSellerDepositQuota()
	paid := amount
	deducted := false
	err := DB.Transaction(func(tx *gorm.DB) error {
		var u User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id", "quota").First(&u, userId).Error; err != nil {
			return err
		}
		var existing MarketSellerProfile
		findErr := tx.Where("user_id = ?", userId).First(&existing).Error
		if findErr == nil {
			paid = existing.DepositQuota
			return nil
		}
		if !errors.Is(findErr, gorm.ErrRecordNotFound) {
			return findErr
		}
		if amount > 0 {
			res := tx.Model(&User{}).Where("id = ? AND quota >= ?", userId, amount).
				Update("quota", gorm.Expr("quota - ?", amount))
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 1 {
				return ErrMarketInsufficientQuota
			}
			// 保证金同样先花限时额度
			if err := ConsumeQuotaGrantsTx(tx, userId, int64(amount)); err != nil {
				return err
			}
			deducted = true
		}
		now := common.GetTimestamp()
		return tx.Create(&MarketSellerProfile{
			UserId:        userId,
			DepositQuota:  amount,
			DepositPaidAt: now,
			CreatedAt:     now,
			UpdatedAt:     now,
		}).Error
	})
	if err != nil {
		return 0, err
	}
	if deducted {
		if cacheErr := cacheDecrUserQuota(userId, paid); cacheErr != nil {
			common.SysLog("failed to sync market deposit to quota cache: " + cacheErr.Error())
		}
	}
	return paid, nil
}

// SetMarketSellerDepositQuota 管理员调整保证金金额；OptionMap 同步由 UpdateOption 负责。
func SetMarketSellerDepositQuota(amount int64) error {
	if amount < 0 {
		amount = 0
	}
	if amount > int64(common.MaxWalletQuota) {
		amount = int64(common.MaxWalletQuota)
	}
	value := strconv.FormatInt(amount, 10)
	if err := UpdateOption("market_seller_deposit", value); err != nil {
		return err
	}
	common.OptionMapRWMutex.Lock()
	common.OptionMap["market_seller_deposit"] = value
	common.OptionMapRWMutex.Unlock()
	return nil
}
