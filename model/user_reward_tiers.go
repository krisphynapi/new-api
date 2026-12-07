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
// 邀请/受邀梯度奖励（Krisphyn）
// 按受邀者完成绑定的 OAuth 数量（1/2/3）分档发放奖励。
//  - InviteeRewardTiers：发给受邀者本人（额度 quota）
//  - InviterRewardTiers：发给邀请者（aff_quota）
// JSON 格式示例：
//   [{"completed":1,"quota":1000},{"completed":2,"quota":2000},{"completed":3,"quota":3000}]
// ----------------------------------------------------------------------------
package model

import (
	"encoding/json"
	"errors"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"

	"gorm.io/gorm"
)

// RewardTier 一档梯度奖励。
type RewardTier struct {
	Completed int `json:"completed"` // 完成绑定的 OAuth 数量
	Quota     int `json:"quota"`     // 发放额度
}

// ParseRewardTiers 解析梯度奖励 JSON。
func ParseRewardTiers(raw string) ([]RewardTier, error) {
	if raw == "" {
		return nil, nil
	}
	var tiers []RewardTier
	if err := json.Unmarshal([]byte(raw), &tiers); err != nil {
		return nil, err
	}
	return tiers, nil
}

// userOAuthBindingCount 返回用户绑定的 OAuth 数量（内置列 + 自定义绑定表，去重 provider）。
func userOAuthBindingCount(userId int) (int, error) {
	if userId <= 0 {
		return 0, errors.New("id 为空！")
	}
	return GetUserOAuthBindingCount(userId)
}

// GrantInviteeRewardByOAuthCount 根据受邀者绑定 OAuth 数量发放梯度奖励。
// 受邀者每次新增绑定都可能达到更高档位；幂等：受邀者当前绑定数对应的
// 那一档，只发一次（记录到 users.reward_tiers_issued，避免重复发放）。
func GrantInviteeRewardByOAuthCount(userId int) error {
	if !common.InviteRewardEnabled {
		return nil
	}
	count, err := userOAuthBindingCount(userId)
	if err != nil || count <= 0 {
		return err
	}
	tiers, err := ParseRewardTiers(common.InviteeRewardTiers)
	if err != nil || len(tiers) == 0 {
		return err
	}
	var u User
	if err := DB.First(&u, "id = ?", userId).Error; err != nil {
		return err
	}
	// 该用户是受邀用户且当前档位尚未发放
	for _, tier := range tiers {
		if tier.Completed != count {
			continue
		}
		if u.RewardTiersIssued >= count {
			return nil // 已发过该档
		}
		if tier.Quota > 0 {
			if err := IncreaseUserQuota(userId, tier.Quota, true); err != nil {
				return err
			}
			RecordLog(userId, LogTypeSystem,
				common.NewMessage("完成 "+logger.LogQuota(tier.Quota)+" 档邀请梯度奖励"))
		}
		return DB.Model(&User{}).Where("id = ?", userId).
			Update("reward_tiers_issued", count).Error
	}
	return nil
}

// GrantInviterRewardByOAuthCount 根据受邀者绑定 OAuth 数量给邀请者发梯度奖励。
// 邀请者 aff_quota 增加对应档位额度。
func GrantInviterRewardByOAuthCount(inviterId, inviteeUserId int) error {
	if !common.InviteRewardEnabled {
		return nil
	}
	if inviterId <= 0 {
		return nil
	}
	count, err := userOAuthBindingCount(inviteeUserId)
	if err != nil || count <= 0 {
		return err
	}
	tiers, err := ParseRewardTiers(common.InviterRewardTiers)
	if err != nil || len(tiers) == 0 {
		return err
	}
	for _, tier := range tiers {
		if tier.Completed != count || tier.Quota <= 0 {
			continue
		}
		return DB.Model(&User{}).Where("id = ?", inviterId).
			Update("aff_quota", gorm.Expr("aff_quota + ?", tier.Quota)).Error
	}
	return nil
}
