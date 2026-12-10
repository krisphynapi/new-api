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
	"fmt"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// 交易号：MK + 秒级时间 + 6 位随机，唯一索引兜底。
func genMarketTradeNo() string {
	return fmt.Sprintf("MK%s%s", time.Now().Format("20060102150405"), common.GetRandomString(6))
}

// CreateMarketOrder 一次购买一个事务走完：
//
//	幂等查单 → 锁用户 → 锁商品 → 限购校验 → 抢库存 → 条件扣款 → 落单 + 明细
//
// 扣款不用 DecreaseUserQuota：它只做 quota - ?，余额不足会扣成负数。
// 这里用 WHERE quota >= total 的条件更新，RowsAffected != 1 即判余额不足并回滚。
func CreateMarketOrder(userId, productId, quantity int, idemKey string) (*MarketOrder, []MarketOrderItem, error) {
	if quantity <= 0 || quantity > 50 {
		return nil, nil, ErrMarketInvalidQuantity
	}
	if strings.TrimSpace(idemKey) == "" {
		return nil, nil, ErrMarketInvalidQuantity
	}

	var order MarketOrder
	var items []MarketOrderItem
	created := false

	err := DB.Transaction(func(tx *gorm.DB) error {
		// ① 幂等：同 key 直接回原单，不再扣钱
		var existed MarketOrder
		if err := tx.Where("user_id = ? AND idempotency_key = ?", userId, idemKey).
			First(&existed).Error; err == nil {
			order = existed
			tx.Where("order_id = ?", existed.Id).Find(&items)
			return nil
		}

		// ② 锁用户行：同一个人的并发购买在这里天然串行，限购才可靠
		var user User
		if err := lockForUpdate(tx).Select("id", "quota", "group").
			First(&user, userId).Error; err != nil {
			return err
		}

		// ③ 锁商品行
		var p MarketProduct
		if err := lockForUpdate(tx).First(&p, productId).Error; err != nil {
			return ErrMarketProductNotFound
		}
		if p.Status != MarketStatusOn {
			return ErrMarketProductOffShelf
		}
		if p.AuditStatus != MarketAuditApproved {
			if p.AuditStatus == MarketAuditRejected {
				return ErrMarketAuditRejected
			}
			return ErrMarketAuditPending
		}
		if !p.GroupVisibleIn(user.Group) {
			return ErrMarketGroupDenied
		}
		if p.PriceQuota <= 0 {
			return ErrMarketInvalidPrice
		}

		// ④ 限购（只算仍在支付态的单，退款后可以再买）
		if p.PurchaseLimit > 0 {
			var bought int64
			tx.Model(&MarketOrder{}).
				Where("user_id = ? AND product_id = ? AND status = ?", userId, productId, MarketOrderPaid).
				Select("COALESCE(SUM(quantity),0)").Scan(&bought)
			if int(bought)+quantity > p.PurchaseLimit {
				return ErrMarketPurchaseLimit
			}
		}

		total := p.PriceQuota * quantity
		if int64(total) > int64(common.MaxWalletQuota) {
			return ErrMarketInvalidPrice
		}
		// 自售商品在成交时结算给卖家，官方商品（seller=0）全额归站点。
		income, commission := 0, 0
		if p.SellerUserId > 0 {
			income, commission = MarketSplitIncome(total)
		}
		if user.Quota < total {
			return ErrMarketInsufficientQuota
		}

		// ⑤ 抢库存 + 生成发货明细
		newItems, err := reserveMarketStock(tx, &p, quantity)
		if err != nil {
			return err
		}

		// ⑥ 条件扣款
		res := tx.Model(&User{}).
			Where("id = ? AND quota >= ?", userId, total).
			Update("quota", gorm.Expr("quota - ?", total))
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrMarketInsufficientQuota
		}
		// ⑥.0 先花签到额度：同事务核销限时批次，到期就不会再重复扣这部分
		if err := ConsumeQuotaGrantsTx(tx, userId, int64(total)); err != nil {
			return err
		}

		// ⑥.1 卖家结算：与扣款同事务，避免「钱扣了卖家没收到」
		if p.SellerUserId > 0 && income > 0 {
			sellerRes := tx.Model(&User{}).
				Where("id = ? AND quota <= ?", p.SellerUserId, common.MaxWalletQuota-income).
				Update("quota", gorm.Expr("quota + ?", income))
			if sellerRes.Error != nil {
				return sellerRes.Error
			}
			if sellerRes.RowsAffected != 1 {
				return fmt.Errorf("卖家额度结算失败")
			}
		}

		// ⑦ 落单
		now := common.GetTimestamp()
		order = MarketOrder{
			TradeNo:        genMarketTradeNo(),
			UserId:         userId,
			ProductId:      p.Id,
			ProductName:    p.Name,
			Quantity:       quantity,
			UnitPrice:      p.PriceQuota,
			TotalPrice:     total,
			Status:         MarketOrderPaid,
			SellerUserId:   p.SellerUserId,
			SellerIncome:   income,
			Commission:     commission,
			IdempotencyKey: idemKey,
			CreatedAt:      now,
		}
		if err := tx.Create(&order).Error; err != nil {
			return err
		}

		for i := range newItems {
			newItems[i].OrderId = order.Id
			newItems[i].DeliveredAt = now
		}
		if len(newItems) > 0 {
			if err := tx.Create(&newItems).Error; err != nil {
				return err
			}
			// pool 模式下把池中行标记为已售；copyable / quota 模式没有池行
			for _, it := range newItems {
				if it.StockItemId > 0 {
					tx.Model(&MarketStockItem{}).Where("id = ?", it.StockItemId).
						Updates(map[string]any{
							"status":   MarketItemSold,
							"order_id": order.Id,
							"sold_to":  userId,
							"sold_at":  now,
						})
				}
			}
		}
		// pool 商品按「可用池行数」回写剩余库存：导入/售出后前端展示与下单校验才不会失真
		if p.StockMode == MarketStockPool {
			var available int64
			if err := tx.Model(&MarketStockItem{}).
				Where("product_id = ? AND status = ?", p.Id, MarketItemAvailable).
				Count(&available).Error; err != nil {
				return err
			}
			if err := tx.Model(&MarketProduct{}).Where("id = ?", p.Id).
				Update("remain_stock", available).Error; err != nil {
				return err
			}
		}
		items = newItems
		created = true
		return nil
	})
	if err != nil {
		return nil, nil, err
	}

	// 提交后再动 Redis 余额缓存，回滚不会留下幽灵扣款
	if created && order.TotalPrice > 0 {
		if cacheErr := cacheDecrUserQuota(userId, int64(order.TotalPrice)); cacheErr != nil {
			common.SysLog("failed to sync market debit to quota cache: " + cacheErr.Error())
		}
	}
	if created && order.SellerUserId > 0 && order.SellerIncome > 0 {
		if cacheErr := cacheIncrUserQuota(order.SellerUserId, int64(order.SellerIncome)); cacheErr != nil {
			common.SysLog("failed to sync market seller income to quota cache: " + cacheErr.Error())
		}
	}
	return &order, items, nil
}

// reserveMarketStock 按发货类型抢库存并生成明细（OrderId 由调用方回填）。
func reserveMarketStock(tx *gorm.DB, p *MarketProduct, qty int) ([]MarketOrderItem, error) {
	out := make([]MarketOrderItem, 0, qty)
	now := common.GetTimestamp()

	switch {
	case p.DeliverType == MarketDeliverQuota:
		if p.QuotaPerCode <= 0 {
			return nil, ErrMarketInvalidPrice
		}
		name := []rune(p.Name)
		if len(name) > 20 {
			name = name[:20]
		}
		for i := 0; i < qty; i++ {
			code := common.GetUUID()
			// 兑换码落库与订单同一事务，避免「钱扣了码没发」
			if err := tx.Create(&Redemption{
				UserId:      p.CreatedBy,
				Name:        string(name),
				Key:         code,
				CreatedTime: now,
				Quota:       p.QuotaPerCode,
			}).Error; err != nil {
				return nil, err
			}
			cipherText, nonce, _, err := EncryptMarketContent(code)
			if err != nil {
				return nil, err
			}
			out = append(out, MarketOrderItem{
				ProductId:     p.Id,
				ContentCipher: cipherText,
				ContentNonce:  nonce,
			})
		}
		return out, nil

	case p.DeliverType == MarketDeliverBundle:
		res := tx.Model(&MarketProduct{}).
			Where("id = ? AND remain_stock >= ?", p.Id, qty).
			Update("remain_stock", gorm.Expr("remain_stock - ?", qty))
		if res.Error != nil {
			return nil, res.Error
		}
		if res.RowsAffected != 1 {
			return nil, ErrMarketOutOfStock
		}
		snapshot, err := BuildMarketDeliverySnapshot(p)
		if err != nil {
			return nil, ErrMarketContentInvalid
		}
		cipherText, nonce, _, err := EncryptMarketContent(snapshot)
		if err != nil {
			return nil, err
		}
		for i := 0; i < qty; i++ {
			out = append(out, MarketOrderItem{
				ProductId:     p.Id,
				ContentCipher: cipherText,
				ContentNonce:  nonce,
			})
		}
		return out, nil

	case p.StockMode == MarketStockCopyable || p.DeliverType == MarketDeliverFile:
		res := tx.Model(&MarketProduct{}).
			Where("id = ? AND remain_stock >= ?", p.Id, qty).
			Update("remain_stock", gorm.Expr("remain_stock - ?", qty))
		if res.Error != nil {
			return nil, res.Error
		}
		if res.RowsAffected != 1 {
			return nil, ErrMarketOutOfStock
		}
		// copyable 直接复用商品上的密文；file 必须把当前文件固化成快照，
		// 这样卖家后续换文件也不会改变已售订单的交付内容。
		cipherText, nonce := p.ContentCipher, p.ContentNonce
		if p.DeliverType == MarketDeliverFile || cipherText == "" {
			snapshot, err := BuildMarketDeliverySnapshot(p)
			if err != nil {
				return nil, ErrMarketContentInvalid
			}
			cipherText, nonce, _, err = EncryptMarketContent(snapshot)
			if err != nil {
				return nil, err
			}
		}
		for i := 0; i < qty; i++ {
			out = append(out, MarketOrderItem{
				ProductId:     p.Id,
				ContentCipher: cipherText,
				ContentNonce:  nonce,
			})
		}
		if cipherText == "" {
			return nil, ErrMarketContentInvalid
		}
		return out, nil

	default: // pool
		var picked []MarketStockItem
		if err := lockForUpdate(tx).
			Where("product_id = ? AND status = ?", p.Id, MarketItemAvailable).
			Order("id").Limit(qty).Find(&picked).Error; err != nil {
			return nil, err
		}
		if len(picked) < qty {
			return nil, ErrMarketOutOfStock
		}
		for _, it := range picked {
			out = append(out, MarketOrderItem{
				ProductId:     p.Id,
				StockItemId:   it.Id,
				ContentCipher: it.ContentCipher,
				ContentNonce:  it.ContentNonce,
			})
		}
		return out, nil
	}
}

// GetMarketOrderForUser 强制 user_id 条件的查询：越权在这里就断了，
// 拿不到单号后面的信息，也不泄露订单是否存在。
func GetMarketOrderForUser(orderId, userId int) (*MarketOrder, error) {
	var o MarketOrder
	if err := DB.Where("id = ? AND user_id = ?", orderId, userId).First(&o).Error; err != nil {
		return nil, ErrMarketProductNotFound
	}
	return &o, nil
}

// RevealMarketOrderItems 解密该订单的发货内容，附带库存行 id 用于文件下载签名。
func RevealMarketOrderItems(orderId int) ([]MarketDeliveredItem, error) {
	var rows []MarketOrderItem
	if err := DB.Where("order_id = ? AND revoked = ?", orderId, 0).Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]MarketDeliveredItem, 0, len(rows))
	for _, r := range rows {
		plain, err := DecryptMarketContent(r.ContentCipher, r.ContentNonce)
		if err != nil {
			plain = "[内容解密失败，请联系管理员补发]"
		}
		item := MarketDeliveredItem{
			Id:      r.Id,
			Content: plain,
			Revoked: r.Revoked == 1,
		}
		if snap, ok := ParseMarketDeliverySnapshot(plain); ok {
			item.Content = snap.Text
			item.Images = snap.Images
			for _, f := range snap.Files {
				item.Files = append(item.Files, MarketDeliveredFile{
					Key: f.Key, Name: f.Name, Size: f.Size,
				})
			}
		}
		out = append(out, item)
	}
	return out, nil
}

// MarketDeliveredItem 是给前端的发货内容视图，不含密文与哈希。
type MarketDeliveredItem struct {
	Id      int                 `json:"id"`
	Content string              `json:"content"`
	Images  []string            `json:"images,omitempty"`
	Files   []MarketDeliveredFile `json:"files,omitempty"`
	Revoked bool                `json:"revoked"`
}

// MarketDeliveredFile 是给买家的附件视图，不暴露存储 key。
type MarketDeliveredFile struct {
	Key         string `json:"-"`
	Name        string `json:"name"`
	Size        int64  `json:"size"`
	DownloadUrl string `json:"download_url,omitempty"`
}

// RefundMarketOrder 管理员整单退款：回补额度、订单转退款态、明细撤销、池行作废。
// 已发货不退量：卡密作废但不放回，防一码两卖。
func RefundMarketOrder(actor, orderId int, reason string) error {
	var order MarketOrder
	clawed := 0
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).First(&order, orderId).Error; err != nil {
			return ErrMarketProductNotFound
		}
		if order.Status == MarketOrderRefunded {
			return fmt.Errorf("订单已退款")
		}
		if order.Status != MarketOrderPaid {
			return fmt.Errorf("订单状态不可退款")
		}
		// 回补额度，带上限保护
		res := tx.Model(&User{}).
			Where("id = ? AND quota <= ?", order.UserId, common.MaxWalletQuota-order.TotalPrice).
			Update("quota", gorm.Expr("quota + ?", order.TotalPrice))
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return fmt.Errorf("回补额度失败（用户不存在或超出额度上限）")
		}
	 if err := tx.Model(&MarketOrder{}).Where("id = ?", orderId).
			Updates(map[string]any{
				"status":      MarketOrderRefunded,
				"refunded_at": common.GetTimestamp(),
				"remark":      reason,
			}).Error; err != nil {
			return err
		}
		// 自售订单从卖家追回收入；卖家余额不足时只记日志，买家退款优先。
		if order.SellerUserId > 0 && order.SellerIncome > 0 {
			res := tx.Model(&User{}).
				Where("id = ? AND quota >= ?", order.SellerUserId, order.SellerIncome).
				Update("quota", gorm.Expr("quota - ?", order.SellerIncome))
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected == 1 {
				clawed = order.SellerIncome
			} else {
				common.SysLog(fmt.Sprintf("market refund: seller %d has insufficient quota to claw back order %d (%d)", order.SellerUserId, orderId, order.SellerIncome))
			}
		}
		if err := tx.Model(&MarketOrderItem{}).Where("order_id = ?", orderId).
			Update("revoked", 1).Error; err != nil {
			return err
		}
		if err := tx.Model(&MarketStockItem{}).Where("order_id = ?", orderId).
			Update("status", MarketItemVoid).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return err
	}
	if cacheErr := cacheIncrUserQuota(order.UserId, int64(order.TotalPrice)); cacheErr != nil {
		common.SysLog("failed to sync market refund to quota cache: " + cacheErr.Error())
	}
	if clawed > 0 {
		if cacheErr := cacheDecrUserQuota(order.SellerUserId, int64(clawed)); cacheErr != nil {
			common.SysLog("failed to sync market seller clawback to quota cache: " + cacheErr.Error())
		}
	}
	return nil
}

// ResendMarketOrder 管理员补发：池里再取一条（copyable/file 直接重发原内容）。
func ResendMarketOrder(actor, orderId int, reason string) ([]MarketDeliveredItem, error) {
	var order MarketOrder
	var p MarketProduct
	var created []MarketDeliveredItem
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).First(&order, orderId).Error; err != nil {
			return ErrMarketProductNotFound
		}
		if err := lockForUpdate(tx).First(&p, order.ProductId).Error; err != nil {
			return ErrMarketProductNotFound
			}
		now := common.GetTimestamp()
		switch {
		case p.DeliverType == MarketDeliverQuota:
			return fmt.Errorf("额度兑换码订单不支持补发，请走退款")
		case p.DeliverType == MarketDeliverBundle || p.DeliverType == MarketDeliverFile:
			snapshot, err := BuildMarketDeliverySnapshot(&p)
			if err != nil {
				return err
			}
			cipherText, nonce, _, err := EncryptMarketContent(snapshot)
			if err != nil {
				return err
			}
			item := MarketOrderItem{
				OrderId:       orderId,
				ProductId:     p.Id,
				ContentCipher: cipherText,
				ContentNonce:  nonce,
				DeliveredAt:   now,
			}
			if err := tx.Create(&item).Error; err != nil {
				return err
			}
			created = append(created, MarketDeliveredItem{Id: item.Id, Content: snapshot})
			return nil
		case p.StockMode == MarketStockCopyable:
			plain, err := DecryptMarketContent(p.ContentCipher, p.ContentNonce)
			if err != nil {
				return err
			}
			item := MarketOrderItem{
				OrderId:       orderId,
				ProductId:     p.Id,
				ContentCipher: p.ContentCipher,
				ContentNonce:  p.ContentNonce,
				DeliveredAt:   now,
			}
			if err := tx.Create(&item).Error; err != nil {
				return err
			}
			created = append(created, MarketDeliveredItem{Id: item.Id, Content: plain})
		default:
			var it MarketStockItem
			if err := lockForUpdate(tx).
				Where("product_id = ? AND status = ?", p.Id, MarketItemAvailable).
				Order("id").First(&it).Error; err != nil {
				return ErrMarketOutOfStock
			}
			if err := tx.Model(&MarketStockItem{}).Where("id = ?", it.Id).
				Updates(map[string]any{
					"status":   MarketItemSold,
					"order_id": orderId,
					"sold_to":  order.UserId,
					"sold_at":  now,
				}).Error; err != nil {
				return err
			}
			item := MarketOrderItem{
				OrderId:       orderId,
				ProductId:     p.Id,
				StockItemId:   it.Id,
				ContentCipher: it.ContentCipher,
				ContentNonce:  it.ContentNonce,
				DeliveredAt:   now,
			}
			if err := tx.Create(&item).Error; err != nil {
				return err
			}
			plain, err := DecryptMarketContent(it.ContentCipher, it.ContentNonce)
			if err != nil {
				plain = "[解密失败]"
			}
			created = append(created, MarketDeliveredItem{Id: item.Id, Content: plain})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return created, nil
}

// ImportMarketStock 批量导入卡密：逐条加密入库，同商品重复内容跳过。
func ImportMarketStock(actor, productId int, lines []string) (imported, duplicated, empty int, err error) {
	if len(lines) > 2000 {
		lines = lines[:2000]
	}
	err = DB.Transaction(func(tx *gorm.DB) error {
		now := common.GetTimestamp()
		for _, line := range lines {
			line = strings.TrimSpace(line)
			if line == "" {
				empty++
				continue
			}
			cipherText, nonce, hash, encErr := EncryptMarketContent(line)
			if encErr != nil {
				empty++
				continue
			}
			var count int64
			tx.Model(&MarketStockItem{}).
				Where("product_id = ? AND content_hash = ?", productId, hash).
				Count(&count)
			if count > 0 {
				duplicated++
				continue
			}
			item := MarketStockItem{
				ProductId:     productId,
				ContentCipher: cipherText,
				ContentNonce:  nonce,
				ContentHash:   hash,
				Preview:       MarketContentPreview(line),
				Status:        MarketItemAvailable,
				CreatedAt:     now,
			}
			if createErr := tx.Create(&item).Error; createErr != nil {
				// 并发导入撞唯一索引，按重复处理
				if strings.Contains(strings.ToLower(createErr.Error()), "duplicate") ||
					strings.Contains(strings.ToLower(createErr.Error()), "unique") {
					duplicated++
					continue
				}
				return createErr
			}
			imported++
		}
		var available int64
		if err := tx.Model(&MarketStockItem{}).
			Where("product_id = ? AND status = ?", productId, MarketItemAvailable).
			Count(&available).Error; err != nil {
			return err
		}
		if err := tx.Model(&MarketProduct{}).Where("id = ?", productId).
			Update("remain_stock", available).Error; err != nil {
			return err
		}
		return nil
	})
	return
}
