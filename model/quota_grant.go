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
	"errors"
	"fmt"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// 限时额度批次（spec 329）
//
// 背景：签到奖励需要支持「按发放时刻起算的保质期」。为此引入批次台账：
// 每发放一次奖励就落一条 QuotaGrant，记金额、剩余、发放与到期时刻。
//
// 与主余额的关系（刻意保持单一余额，避免改动扣费主链路）：
//   - users.quota 仍是唯一余额，签到奖励照旧计入其中；
//   - 台账只负责「这批奖励还剩多少没花」；
//   - 不变式：sum(active grants.remaining) <= users.quota。
//   - 消费优先级：先花限时额度、再花长期额度；同一批签到的多张券按「最早到期优先」核销
//     （ConsumeQuotaGrants）。因此 remaining 始终等于这批奖励「还没被用掉」的部分。
//   - 到期时只扣该批 remaining，用户已经在有效期内花掉的部分不会被二次扣走。
//   - ReconcileQuotaGrants 只做兜底：余额不足以覆盖所有批次时，按「最早到期优先」
//     视为已消费，避免 remaining 总和超过真实余额。

const (
	// QuotaGrantSourceCheckin 签到奖励。
	QuotaGrantSourceCheckin = "checkin"

	QuotaGrantStatusActive  = "active"
	QuotaGrantStatusExpired = "expired"
)

// QuotaGrant 一次发放产生的限时额度批次。
type QuotaGrant struct {
	Id     int64 `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId int   `json:"user_id" gorm:"not null;index:idx_quota_grant_user_status_expiry,priority:1"`
	// Source 发放来源，目前只有 checkin；保留字段以便扩展到其它赠送渠道。
	Source string `json:"source" gorm:"type:varchar(32);not null;index:idx_quota_grant_source"`
	// Amount / Remaining 单位为 quota（与 users.quota 同口径）。
	Amount    int64  `json:"amount" gorm:"bigint;not null"`
	Remaining int64  `json:"remaining" gorm:"bigint;not null"`
	GrantedAt int64  `json:"granted_at" gorm:"bigint;not null;default:0"`
	ExpiresAt int64  `json:"expires_at" gorm:"bigint;not null;default:0;index:idx_quota_grant_status_expiry,priority:2;index:idx_quota_grant_user_status_expiry,priority:3"`
	Status    string `json:"status" gorm:"type:varchar(16);not null;default:'active';index:idx_quota_grant_status_expiry,priority:1;index:idx_quota_grant_user_status_expiry,priority:2"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;default:0"`
}

// TableName 固定表名，避免复数化差异。
func (QuotaGrant) TableName() string { return "quota_grants" }

func (g *QuotaGrant) BeforeCreate(_ *gorm.DB) error {
	if g.CreatedAt == 0 {
		g.CreatedAt = common.GetTimestamp()
	}
	if g.GrantedAt == 0 {
		g.GrantedAt = g.CreatedAt
	}
	if g.Source == "" {
		g.Source = QuotaGrantSourceCheckin
	}
	if g.Status == "" {
		g.Status = QuotaGrantStatusActive
	}
	if g.Remaining == 0 {
		g.Remaining = g.Amount
	}
	if g.Amount <= 0 {
		return errors.New("限时额度金额必须大于 0")
	}
	return nil
}

// CreateQuotaGrant 在给定事务中登记一个限时额度批次。
// expiresAt <= 0 表示永不过期，此时不登记批次（调用方应先判断）。
func CreateQuotaGrant(tx *gorm.DB, userId int, source string, amount, expiresAt int64) error {
	if amount <= 0 || expiresAt <= 0 || userId <= 0 {
		return nil
	}
	if err := tx.Create(&QuotaGrant{
		UserId:    userId,
		Source:    source,
		Amount:    amount,
		Remaining: amount,
		GrantedAt: common.GetTimestamp(),
		ExpiresAt: expiresAt,
		Status:    QuotaGrantStatusActive,
	}).Error; err != nil {
		return err
	}
	// 新券入账，下一次扣费必须重新探测，不能沿用「没有批次」的缓存结论。
	invalidateQuotaGrantProbe(userId)
	return nil
}

// ListActiveQuotaGrants 列出某用户仍在有效期内的批次，按「最早到期优先」排序。
// 最早到期的券排在最前，对应消费时先花掉快过期的那张。
func ListActiveQuotaGrants(userId int) ([]*QuotaGrant, error) {
	var grants []*QuotaGrant
	err := DB.Where("user_id = ? AND status = ? AND remaining > 0", userId, QuotaGrantStatusActive).
		Order("expires_at ASC, id ASC").
		Find(&grants).Error
	return grants, err
}

// ActiveQuotaGrantSummary 汇总某用户的限时额度：总额、最早到期时刻。
func ActiveQuotaGrantSummary(userId int) (total int64, earliestExpiresAt int64, err error) {
	type summary struct {
		Total    int64
		Earliest int64
	}
	var row summary
	err = DB.Model(&QuotaGrant{}).
		Select("COALESCE(SUM(remaining), 0) AS total, COALESCE(MIN(expires_at), 0) AS earliest").
		Where("user_id = ? AND status = ? AND remaining > 0", userId, QuotaGrantStatusActive).
		Scan(&row).Error
	if err != nil {
		return 0, 0, err
	}
	return row.Total, row.Earliest, nil
}

// ReconcileQuotaGrants 把批次剩余收敛到与当前余额一致：
// sum(remaining) 不得超过 users.quota，超出部分按「最早到期优先」从批次里扣掉
// （等价于用户先把快过期的额度花掉）。
// 调用方需保证在事务内执行（会锁用户行）。
func ReconcileQuotaGrants(tx *gorm.DB, userId int) error {
	if userId <= 0 {
		return nil
	}
	var user User
	if err := lockForUpdate(tx).Select("id", "quota").Where("id = ?", userId).First(&user).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return err
	}
	var grants []*QuotaGrant
	if err := lockForUpdate(tx).
		Where("user_id = ? AND status = ? AND remaining > 0", userId, QuotaGrantStatusActive).
		Order("expires_at ASC, id ASC").
		Find(&grants).Error; err != nil {
		return err
	}
	var remainingSum int64
	for _, grant := range grants {
		remainingSum += grant.Remaining
	}
	over := remainingSum - int64(user.Quota)
	if over <= 0 {
		return nil
	}
	// 最早到期优先消耗：先扣 expires_at 最小的批次
	for _, grant := range grants {
		if over <= 0 {
			break
		}
		take := grant.Remaining
		if take > over {
			take = over
		}
		if err := tx.Model(&QuotaGrant{}).Where("id = ?", grant.Id).
			Update("remaining", gorm.Expr("remaining - ?", take)).Error; err != nil {
			return err
		}
		over -= take
	}
	return nil
}

// quotaGrantProbeCache 记录用户「最近一次确认没有有效批次」的时刻，
// 让绝大多数没有签到额度的扣费请求不必查 quota_grants 表。
var quotaGrantProbeCache sync.Map // map[int]int64，值为 0 表示该用户当前确有批次

// quotaGrantProbeTTL 无批次结论的缓存秒数。
const quotaGrantProbeTTL = 120

func invalidateQuotaGrantProbe(userId int) {
	if userId > 0 {
		quotaGrantProbeCache.Delete(userId)
	}
}

func userHasActiveQuotaGrants(userId int) bool {
	return userHasActiveQuotaGrantsIn(DB, userId, true)
}

// userHasActiveQuotaGrantsIn 判断用户是否还有未用完的限时批次。
// useCache=false 用于事务内查询，直接读库，避免跨事务读到旧结论。
func userHasActiveQuotaGrantsIn(db *gorm.DB, userId int, useCache bool) bool {
	if useCache {
		if last, ok := quotaGrantProbeCache.Load(userId); ok {
			if ts, _ := last.(int64); ts > 0 && common.GetTimestamp()-ts < quotaGrantProbeTTL {
				return false
			}
		}
	}
	var count int64
	if err := db.Model(&QuotaGrant{}).
		Where("user_id = ? AND status = ? AND remaining > 0", userId, QuotaGrantStatusActive).
		Count(&count).Error; err != nil {
		return false
	}
	if count > 0 {
		quotaGrantProbeCache.Store(userId, int64(0))
		return true
	}
	if useCache {
		quotaGrantProbeCache.Store(userId, common.GetTimestamp())
	}
	return false
}

// ConsumeQuotaGrants 按「最早到期优先」核销用户的限时额度剩余。
// 扣费主链路扣减 users.quota 之后调用，等价于「先花签到额度、再花长期额度」。
// 批次属于辅助台账：写入失败只记日志，不回滚主链路的扣费结果。
func ConsumeQuotaGrants(userId int, amount int64) {
	_ = consumeQuotaGrants(DB, userId, amount, true)
}

// ConsumeQuotaGrantsTx 在给定事务内核销限时额度，失败返回错误由调用方回滚，
// 用于市场扣款这类「余额与批次必须同生共死」的场景。
func ConsumeQuotaGrantsTx(tx *gorm.DB, userId int, amount int64) error {
	return consumeQuotaGrants(tx, userId, amount, false)
}

func consumeQuotaGrants(db *gorm.DB, userId int, amount int64, useCache bool) error {
	if userId <= 0 || amount <= 0 {
		return nil
	}
	if !userHasActiveQuotaGrantsIn(db, userId, useCache) {
		return nil
	}
	grants, err := ListActiveQuotaGrants(userId)
	if err != nil {
		common.SysLog("failed to list quota grants while consuming: " + err.Error())
		return nil
	}
	for _, grant := range grants {
		if amount <= 0 {
			break
		}
		take := grant.Remaining
		if take > amount {
			take = amount
		}
		if take <= 0 {
			continue
		}
		// 条件更新：并发下不会把 remaining 扣成负数
		res := db.Model(&QuotaGrant{}).
			Where("id = ? AND status = ? AND remaining >= ?", grant.Id, QuotaGrantStatusActive, take).
			Update("remaining", gorm.Expr("remaining - ?", take))
		if res.Error != nil {
			common.SysLog("failed to consume quota grant: " + res.Error.Error())
			return nil
		}
		if res.RowsAffected == 0 {
			// 被并发请求先扣走了一部分，继续尝试下一批
			continue
		}
		amount -= take
	}
	if amount > 0 {
		// 批次可能已被并发核销完，让下一次扣费重新探测
		invalidateQuotaGrantProbe(userId)
	}
	return nil
}

// QuotaExpiryDetail 单条过期扣减结果，用于写日志与审计。
type QuotaExpiryDetail struct {
	UserId    int
	Amount    int64
	GrantedAt int64
	ExpiresAt int64
	Source    string
	Deducted  int64
}

// ExpireDueQuotaGrants 处理已到期批次：先对账，再只扣该批未用完的部分。
// 返回每条处理的明细，调用方负责写用户可见日志。
func ExpireDueQuotaGrants(now int64, limit int) ([]QuotaExpiryDetail, error) {
	if limit <= 0 {
		limit = 200
	}
	var due []*QuotaGrant
	if err := DB.Where("status = ? AND expires_at > 0 AND expires_at <= ?", QuotaGrantStatusActive, now).
		Order("expires_at ASC").Limit(limit).Find(&due).Error; err != nil {
		return nil, err
	}
	if len(due) == 0 {
		return nil, nil
	}

	details := make([]QuotaExpiryDetail, 0, len(due))
	for _, grant := range due {
		detail := QuotaExpiryDetail{
			UserId:    grant.UserId,
			Amount:    grant.Amount,
			GrantedAt: grant.GrantedAt,
			ExpiresAt: grant.ExpiresAt,
			Source:    grant.Source,
		}
		err := DB.Transaction(func(tx *gorm.DB) error {
			// 先对账，保证扣减不超过实际余额（用户可能已经把额度花掉了）
			if err := ReconcileQuotaGrants(tx, grant.UserId); err != nil {
				return err
			}
			var fresh QuotaGrant
			if err := lockForUpdate(tx).Where("id = ?", grant.Id).First(&fresh).Error; err != nil {
				return err
			}
			if fresh.Status != QuotaGrantStatusActive {
				return nil
			}
			// 只扣该批未用完的部分；不足时按余额上限扣（不会产生负余额）
			deduct := fresh.Remaining
			if deduct < 0 {
				deduct = 0
			}
			if deduct > 0 {
				// CASE WHEN 在 SQLite / MySQL / PostgreSQL 下语义一致
				if err := tx.Model(&User{}).Where("id = ?", fresh.UserId).
					Update("quota", gorm.Expr("CASE WHEN quota >= ? THEN quota - ? ELSE 0 END", deduct, deduct)).
					Error; err != nil {
					return err
				}
			}
			detail.Deducted = deduct
			return tx.Model(&QuotaGrant{}).Where("id = ?", fresh.Id).
				Updates(map[string]any{
					"status":    QuotaGrantStatusExpired,
					"remaining": 0,
				}).Error
		})
		if err != nil {
			return details, fmt.Errorf("expire quota grant %d: %w", grant.Id, err)
		}
		// 同步余额缓存
		if detail.Deducted > 0 {
			if cacheErr := cacheDecrUserQuota(detail.UserId, detail.Deducted); cacheErr != nil {
				common.SysLog("failed to sync quota cache after grant expiry: " + cacheErr.Error())
			}
		}
		details = append(details, detail)
	}
	return details, nil
}
