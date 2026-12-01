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
// 预注销名单管理接口（Krisphyn，仅管理员/超管）
//  - GET  /api/pre-deleted-users     列出预注销名单（含绑定邀请者）
//  - POST /api/pre-deleted-users/:id/restore   恢复
//  - POST /api/pre-deleted-users/:id/hard-delete 彻底删除
//  - POST /api/pre-deleted-users/scan          手动触发扫描（root）
// ----------------------------------------------------------------------------
package controller

import (
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// ListPreDeletedUsers 返回预注销名单。为每个用户附带其绑定邀请码（邀请者）信息。
func ListPreDeletedUsers(c *gin.Context) {
	users := model.GetPreDeletedUsers()
	type item struct {
		Id              int    `json:"id"`
		Username        string `json:"username"`
		Email           string `json:"email"`
		InviterId       int    `json:"inviter_id"`
		InviterUsername string `json:"inviter_username"`
		InviterAffCode  string `json:"inviter_aff_code"`
		InviteeQuota    int    `json:"invitee_quota_at_signup"`
		PreDeleteAt     int64  `json:"pre_delete_at"`
		LastLoginAt     int64  `json:"last_login_at"`
	}
	res := make([]item, 0, len(users))
	for _, u := range users {
		it := item{
			Id:           u.Id,
			Username:     u.Username,
			Email:        u.Email,
			InviterId:    u.InviterId,
			InviteeQuota: u.InviteeQuotaAtSignup,
			PreDeleteAt:  u.PreDeleteAt,
			LastLoginAt:  u.LastLoginAt,
		}
		if u.InviterId > 0 {
			if inv, err := model.GetUserById(u.InviterId, false); err == nil && inv != nil {
				it.InviterUsername = inv.Username
				it.InviterAffCode = inv.AffCode
			}
		}
		res = append(res, it)
	}
	common.ApiSuccess(c, gin.H{"users": res})
}

// RestorePreDeletedUser 恢复预注销用户。
func RestorePreDeletedUser(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.RestorePreDeletedUser(id); err != nil {
		common.ApiError(c, err)
		return
	}
	recordUserOperationAudit(c, c.GetInt("id"), "user.pre_delete_restore", map[string]any{"target_user_id": id})
	common.ApiSuccess(c, gin.H{"success": true})
}

// HardDeletePreDeletedUser 彻底删除预注销用户。
func HardDeletePreDeletedUser(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.HardDeletePreDeletedUser(id); err != nil {
		common.ApiError(c, err)
		return
	}
	recordUserOperationAudit(c, c.GetInt("id"), "user.pre_delete_hard", map[string]any{"target_user_id": id})
	common.ApiSuccess(c, gin.H{"success": true})
}

// ScanPreDeletedUsers 手动触发一次预注销扫描（两周无使用判定），返回新增数。
func ScanPreDeletedUsers(c *gin.Context) {
	affected, err := model.ScanInactiveInvitees(model.DefaultInactiveGraceDays)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordUserOperationAudit(c, c.GetInt("id"), "user.pre_delete_scan", map[string]any{"affected": affected})
	common.ApiSuccess(c, gin.H{"affected": affected})
}
