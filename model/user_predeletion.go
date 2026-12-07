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
*/
// ----------------------------------------------------------------------------
// 邀请预注销机制（Krisphyn）
//  - 被邀请用户若在 N 天（默认 14）内无任何使用（无登录、无 API 调用），
//    自动进入「预注销」名单（pre_deleted=1）。
//  - 同时把该受邀者注册时所得额度（invitee_quota_at_signup，当时所得快照）
//    从邀请者额度扣回；邀请者额度可被扣成负数。
//  - 预注销用户仍可正常登录；管理员可在用户管理里彻底删除或恢复。
// ----------------------------------------------------------------------------
package model

import (
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// DefaultInactiveGraceDays 默认「两周无使用」判定窗口。
const DefaultInactiveGraceDays = 14

// ScanInactiveInvitees 扫描所有「有邀请者、未被预删除、两周无使用」的被邀请用户，
// 将其标记 pre_deleted=1，并从邀请者扣回受邀者当时所得额度（可扣负）。
// 幂等：已 pre_deleted 或已删除的用户跳过。返回本次新增预删除的用户数。
func ScanInactiveInvitees(graceDays int) (int, error) {
	if graceDays <= 0 {
		graceDays = DefaultInactiveGraceDays
	}
	cutoff := time.Now().Add(-time.Duration(graceDays) * 24 * time.Hour).Unix()

	var targets []User
	// 有邀请者、未预删除、未软删，且注册已满观察窗口（避免新用户当天就被判异常）。
	err := DB.Where("inviter_id > 0 AND pre_deleted = 0 AND deleted_at IS NULL AND created_at <= ?", cutoff).
		Find(&targets).Error
	if err != nil {
		return 0, err
	}
	if len(targets) == 0 {
		return 0, nil
	}

	lastActivity, err := latestActivityByUser(targets, cutoff)
	if err != nil {
		return 0, err
	}

	var affected int
	for _, u := range targets {
		if !userInactiveSince(u, lastActivity, cutoff) {
			continue
		}
		if derr := markInviteePreDeleted(u); derr != nil {
			continue
		}
		affected++
	}
	return affected, nil
}

// latestActivityByUser 一次性取出候选用户「最近一次登录 / 模型调用 / 签到」时间。
// 批量查询避免逐用户 N+1（每日扫描用户量增长后尤其明显）。
func latestActivityByUser(users []User, cutoff int64) (map[int]int64, error) {
	ids := make([]int, 0, len(users))
	result := make(map[int]int64, len(users))
	for _, u := range users {
		ids = append(ids, u.Id)
		if u.LastLoginAt > result[u.Id] {
			result[u.Id] = u.LastLoginAt
		}
	}

	type aggRow struct {
		UserId int   `gorm:"column:user_id"`
		Latest int64 `gorm:"column:latest"`
	}
	var logRows []aggRow
	if err := DB.Table("logs").
		Select("user_id, MAX(created_at) AS latest").
		Where("type = ? AND user_id IN ?", LogTypeConsume, ids).
		Group("user_id").Scan(&logRows).Error; err != nil {
		return nil, err
	}
	for _, r := range logRows {
		if r.Latest > result[r.UserId] {
			result[r.UserId] = r.Latest
		}
	}

	var checkinRows []aggRow
	if err := DB.Table("checkins").
		Select("user_id, MAX(created_at) AS latest").
		Where("user_id IN ?", ids).
		Group("user_id").Scan(&checkinRows).Error; err == nil {
		for _, r := range checkinRows {
			if r.Latest > result[r.UserId] {
				result[r.UserId] = r.Latest
			}
		}
	}
	return result, nil
}

// userInactiveSince 判定用户是否自 cutoff 以来无任何使用。
// 判定口径：最近一次「登录 / 模型调用 / 签到」均早于 cutoff 才算异常。
func userInactiveSince(u User, lastActivity map[int]int64, cutoff int64) bool {
	return lastActivity[u.Id] < cutoff
}

// CountInactiveInvitees 只统计「将被判定为异常」的受邀用户数，不写库（用于自检）。
func CountInactiveInvitees(graceDays int) (int, error) {
	if graceDays <= 0 {
		graceDays = DefaultInactiveGraceDays
	}
	cutoff := time.Now().Add(-time.Duration(graceDays) * 24 * time.Hour).Unix()
	var targets []User
	if err := DB.Where("inviter_id > 0 AND pre_deleted = 0 AND deleted_at IS NULL AND created_at <= ?", cutoff).
		Find(&targets).Error; err != nil {
		return 0, err
	}
	if len(targets) == 0 {
		return 0, nil
	}
	lastActivity, err := latestActivityByUser(targets, cutoff)
	if err != nil {
		return 0, err
	}
	count := 0
	for _, u := range targets {
		if userInactiveSince(u, lastActivity, cutoff) {
			count++
		}
	}
	return count, nil
}

// markInviteePreDeleted 把受邀者标记为预删除，并从邀请者扣回「当时所得」额度。
// 邀请者额度（quota）可被扣成负数（gorm.Expr 直接减，不检查是否足够）。
func markInviteePreDeleted(invitee User) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		now := time.Now().Unix()
		// 标记受邀者预删除
		if err := tx.Model(&User{}).
			Where("id = ? AND pre_deleted = 0", invitee.Id).
			Updates(map[string]any{
				"pre_deleted":   1,
				"pre_delete_at": now,
			}).Error; err != nil {
			return err
		}
		// 从邀请者扣回受邀者当时所得额度（可扣负）
		clawback := invitee.InviteeQuotaAtSignup
		if clawback > 0 {
			if err := tx.Model(&User{}).Where("id = ?", invitee.InviterId).
				Update("quota", gorm.Expr("quota - ?", clawback)).Error; err != nil {
				return err
			}
			RecordLog(invitee.InviterId, LogTypeSystem,
				common.NewMessage("受邀者进入预注销名单，扣回当时赠送额度"))
		}
		// 若邀请者仍有 aff_quota，也同步扣回（邀请者所得快照）
		if invitee.InviteeQuotaAtSignup > 0 {
			if err := tx.Model(&User{}).Where("id = ?", invitee.InviterId).
				Update("aff_quota", gorm.Expr("aff_quota - ?", invitee.InviteeQuotaAtSignup)).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// GetPreDeletedUsers 返回预注销名单（含绑定邀请码所属的邀请者信息）。
func GetPreDeletedUsers() []*User {
	var users []*User
	if err := DB.Where("pre_deleted = 1").
		Order("pre_delete_at desc").
		Find(&users).Error; err != nil {
		return nil
	}
	return users
}

// RestorePreDeletedUser 恢复预注销用户（清除预删除标记）。
func RestorePreDeletedUser(userId int) error {
	if userId <= 0 {
		return errors.New("id 为空！")
	}
	return DB.Model(&User{}).Where("id = ?", userId).
		Updates(map[string]any{"pre_deleted": 0, "pre_delete_at": 0}).Error
}

// HardDeletePreDeletedUser 彻底删除预注销用户（物理删除，不可恢复）。
func HardDeletePreDeletedUser(userId int) error {
	if userId <= 0 {
		return errors.New("id 为空！")
	}
	return DB.Unscoped().Where("id = ? AND pre_deleted = 1", userId).Delete(&User{}).Error
}
