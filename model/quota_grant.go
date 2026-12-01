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
//     用户消费后余额下降，由 ReconcileQuotaGrants 惰性收敛（按「最晚到期优先」扣减
//     批次剩余），因此**不需要**在扣费主链路上挂钩子。
//   - 到期时只扣该批未用完的部分（remaining），不会动到用户永久额度。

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
	return tx.Create(&QuotaGrant{
		UserId:    userId,
		Source:    source,
		Amount:    amount,
		Remaining: amount,
		GrantedAt: common.GetTimestamp(),
		ExpiresAt: expiresAt,
		Status:    QuotaGrantStatusActive,
	}).Error
}

// ListActiveQuotaGrants 列出某用户仍在有效期内的批次，按「最晚到期优先」排序。
func ListActiveQuotaGrants(userId int) ([]*QuotaGrant, error) {
	var grants []*QuotaGrant
	err := DB.Where("user_id = ? AND status = ? AND remaining > 0", userId, QuotaGrantStatusActive).
		Order("expires_at DESC, id DESC").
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
// sum(remaining) 不得超过 users.quota，超出部分按「最晚到期优先」从批次里扣掉。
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
		Order("expires_at DESC, id DESC").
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
	// 最晚到期优先消耗：先扣 expires_at 最大的批次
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
