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

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// UserPassTimeSaving 记录持证用户「相对普通用户省下的时间」。
//
// 口径（spec 239）：
//   - 只统计持证用户在通行证生效区间内的请求
//   - 每个请求与「时间最接近的同模型同分组非持证用户请求」比较
//   - 归一化指标为「输出 token / 秒」（扣除首字时间），因此大/小 prompt 不会直接干扰比较
//   - 累计值与通行证订阅解绑：通行证到期后卡片消失，但累计值永久保留
type UserPassTimeSaving struct {
	Id int `json:"id" gorm:"primaryKey;autoIncrement"`

	UserId int `json:"user_id" gorm:"uniqueIndex;not null"`

	// TotalSavedSeconds 历史累计省时（秒），与订阅生命周期无关，永久保留。
	TotalSavedSeconds float64 `json:"total_saved_seconds" gorm:"not null;default:0"`

	// CurrentPeriodSavedSeconds 当前这段通行证区间内累计省时（秒）。
	CurrentPeriodSavedSeconds float64 `json:"current_period_saved_seconds" gorm:"not null;default:0"`

	// CurrentPeriodStart/CurrentPeriodEnd 当前统计区间的起止（秒级时间戳）。
	CurrentPeriodStart int64 `json:"current_period_start" gorm:"not null;default:0"`
	CurrentPeriodEnd   int64 `json:"current_period_end" gorm:"not null;default:0"`

	// ComparedRequestCount 已参与对比的请求数（仅统计有可比样本的请求）。
	ComparedRequestCount int64 `json:"compared_request_count" gorm:"not null;default:0"`

	// LastComputedAt 增量计算水位：该时间点之前的日志不再重复计算。
	LastComputedAt int64 `json:"last_computed_at" gorm:"not null;default:0"`

	CreatedAt int64 `json:"created_at" gorm:"bigint;not null;default:0"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;not null;default:0"`
}

func (s *UserPassTimeSaving) BeforeCreate(tx *gorm.DB) error {
	_ = tx
	now := common.GetTimestamp()
	if s.CreatedAt == 0 {
		s.CreatedAt = now
	}
	s.UpdatedAt = now
	return nil
}

func (s *UserPassTimeSaving) BeforeUpdate(tx *gorm.DB) error {
	_ = tx
	s.UpdatedAt = common.GetTimestamp()
	return nil
}

// GetUserPassTimeSaving 读取用户的省时统计（不存在时返回 nil）。
func GetUserPassTimeSaving(userId int) (*UserPassTimeSaving, error) {
	if userId <= 0 {
		return nil, errors.New("invalid user id")
	}
	var record UserPassTimeSaving
	err := DB.Where("user_id = ?", userId).First(&record).Error
	if err != nil {
		return nil, err
	}
	return &record, nil
}

// UpsertUserPassTimeSaving 保存用户省时统计。
func UpsertUserPassTimeSaving(record *UserPassTimeSaving) error {
	if record == nil || record.UserId <= 0 {
		return errors.New("invalid record")
	}
	return DB.Save(record).Error
}

// GetActivePassPeriod 返回用户当前生效的优先通行证统计区间。
//
// 区间取自 user_subscriptions（active 且未过期），因此通行证到期后自动返回空，
// 但历史累计值仍保留在 UserPassTimeSaving 里。
func GetActivePassPeriod(userId int) (start int64, end int64, err error) {
	if userId <= 0 {
		return 0, 0, errors.New("invalid user id")
	}
	type row struct {
		StartTime int64
		EndTime   int64
	}
	var rows []row
	err = DB.Model(&UserSubscription{}).
		Select("user_subscriptions.start_time AS start_time, user_subscriptions.end_time AS end_time").
		Joins("JOIN subscription_plans ON subscription_plans.id = user_subscriptions.plan_id").
		Where("user_subscriptions.user_id = ? AND user_subscriptions.status = ? AND user_subscriptions.end_time > ?",
			userId, "active", common.GetTimestamp()).
		Where("subscription_plans.plan_type = ?", SubscriptionPlanTypePriorityPass).
		Where("subscription_plans.priority_enabled IS NOT FALSE").
		Order("user_subscriptions.start_time desc").
		Find(&rows).Error
	if err != nil {
		return 0, 0, err
	}
	if len(rows) == 0 {
		return 0, 0, nil
	}
	return rows[0].StartTime, rows[0].EndTime, nil
}

// GetUserPassHistoryPeriods 返回用户历史上所有通行证区间（用于历史累计与分段统计）。
func GetUserPassHistoryPeriods(userId int) ([][2]int64, error) {
	if userId <= 0 {
		return nil, errors.New("invalid user id")
	}
	type row struct {
		StartTime int64
		EndTime   int64
	}
	var rows []row
	err := DB.Model(&UserSubscription{}).
		Select("user_subscriptions.start_time AS start_time, user_subscriptions.end_time AS end_time").
		Joins("JOIN subscription_plans ON subscription_plans.id = user_subscriptions.plan_id").
		Where("user_subscriptions.user_id = ? AND user_subscriptions.status <> ?", userId, "cancelled").
		Where("subscription_plans.plan_type = ?", SubscriptionPlanTypePriorityPass).
		Order("user_subscriptions.start_time asc").
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	periods := make([][2]int64, 0, len(rows))
	for _, item := range rows {
		periods = append(periods, [2]int64{item.StartTime, item.EndTime})
	}
	return periods, nil
}

