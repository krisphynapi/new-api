package model

import (
	"github.com/QuantumNous/new-api/common"
)

// ReferralStats 推荐计划统计（邀请奖励与充值返佣共用一个声明、共享邀请数据）。
type ReferralStats struct {
	// 共享数据
	AffCount         int     `json:"aff_count"`          // 一共邀请了多少人
	PaidInviteeCount int64   `json:"paid_invitee_count"` // 其中多少人充值成功
	PaidAmount       float64 `json:"paid_amount"`        // 这些人的充值总金额（实付）

	// 两套机制的开关（前端据此决定显示哪一块）
	InviteEnabled bool `json:"invite_enabled"`
	RebateEnabled bool `json:"rebate_enabled"`

	// 邀请奖励
	InvitePending int `json:"invite_pending"` // 待转额度
	InviteHistory int `json:"invite_history"` // 累计获得

	// 充值返佣
	RebatePending int `json:"rebate_pending"` // 待转额度
	RebateHistory int `json:"rebate_history"` // 累计获得
}

// GetReferralStats 返回指定用户的推荐计划统计。
func GetReferralStats(userId int) (*ReferralStats, error) {
	if userId <= 0 {
		return nil, nil
	}
	var u User
	if err := DB.Select("id, aff_count, aff_quota, aff_history, rebate_quota, rebate_history").
		First(&u, "id = ?", userId).Error; err != nil {
		return nil, err
	}

	stats := &ReferralStats{
		AffCount:      u.AffCount,
		InviteEnabled: common.InviteRewardEnabled,
		RebateEnabled: common.ReferralRebateEnabled,
		InvitePending: u.AffQuota,
		InviteHistory: u.AffHistoryQuota,
		RebatePending: u.RebateQuota,
		RebateHistory: u.RebateHistory,
	}

	// 受邀者中充值成功的人数与实付总额（与返佣是否开启无关，只看充值记录）。
	var agg struct {
		Cnt int64
		Sum float64
	}
	err := DB.Model(&TopUp{}).
		Joins("JOIN users AS u ON u.id = top_ups.user_id").
		Where("u.inviter_id = ? AND top_ups.status = ?", userId, common.TopUpStatusSuccess).
		Select("COUNT(DISTINCT top_ups.user_id) AS cnt, COALESCE(SUM(top_ups.money), 0) AS sum").
		Scan(&agg).Error
	if err != nil {
		return nil, err
	}
	stats.PaidInviteeCount = agg.Cnt
	stats.PaidAmount = agg.Sum
	return stats, nil
}
