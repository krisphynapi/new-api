package model

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// RiceAdminUser 管理面板里的用户 Rice 额度与统计。
type RiceAdminUser struct {
	UserId               int64  `json:"user_id"`
	Username             string `json:"username"`
	Email                string `json:"email"`
	Status               int    `json:"status"`
	DailyLimitTokens     int64  `json:"daily_limit_tokens"`
	DailyUsedTokens      int64  `json:"daily_used_tokens"`
	DailyTotalUsedTokens int64  `json:"daily_total_used_tokens"`
	PermanentTokens      int64  `json:"permanent_tokens"`
	PermanentUsedTokens  int64  `json:"permanent_used_tokens"`
	InviteRewardTokens   int64  `json:"invite_reward_tokens"`
	UpdatedAt            int64  `json:"updated_at"`
}

// RiceAdminOverview 管理面板顶部统计。
type RiceAdminOverview struct {
	Users              int64 `json:"users"`
	ActiveToday        int64 `json:"active_today"`
	DailyLimitTokens   int64 `json:"daily_limit_tokens"`
	DailyUsedTokens    int64 `json:"daily_used_tokens"`
	DailyTotalUsed     int64 `json:"daily_total_used_tokens"`
	PermanentTokens    int64 `json:"permanent_tokens"`
	InviteRewardTokens int64 `json:"invite_reward_tokens"`
	SiteCapTokens      int64 `json:"site_cap_tokens"`
}

// GetRiceAdminOverview 返回 Rice 管理概览（当天口径 + 永久额度）。
func GetRiceAdminOverview() (RiceAdminOverview, error) {
	var res RiceAdminOverview
	date, _ := riceToday()
	err := DB.Model(&RiceBalance{}).
		Where("daily_date = ?", date).
		Select(`COUNT(*) AS users,
			COALESCE(SUM(CASE WHEN daily_total_used_tokens > 0 THEN 1 ELSE 0 END),0) AS active_today,
			COALESCE(SUM(daily_limit_tokens),0) AS daily_limit_tokens,
			COALESCE(SUM(daily_used_tokens),0) AS daily_used_tokens,
			COALESCE(SUM(daily_total_used_tokens),0) AS daily_total_used,
			COALESCE(SUM(permanent_tokens),0) AS permanent_tokens,
			COALESCE(SUM(invite_reward_tokens),0) AS invite_reward_tokens`).
		Scan(&res).Error
	if err != nil {
		return res, err
	}
	res.SiteCapTokens = RiceSiteCapTokens()
	return res, nil
}

// ListRiceAdminUsers 分页查询有 Rice 额度行的用户。
func ListRiceAdminUsers(keyword string, page, pageSize int) ([]RiceAdminUser, int64, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 200 {
		pageSize = 20
	}
	base := DB.Table("rice_balances AS rb").Joins("JOIN users u ON u.id = rb.user_id")
	kw := strings.TrimSpace(keyword)
	if kw != "" {
		like := "%" + kw + "%"
		base = base.Where("(u.username LIKE ? OR u.email LIKE ? OR CAST(rb.user_id AS TEXT) = ?)", like, like, kw)
	}

	var total int64
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var rows []RiceAdminUser
	err := base.
		Select(`rb.user_id, u.username, u.email, u.status,
			rb.daily_limit_tokens, rb.daily_used_tokens, rb.daily_total_used_tokens,
			rb.permanent_tokens, rb.permanent_used_tokens, rb.invite_reward_tokens, rb.updated_at`).
		Order("rb.daily_total_used_tokens DESC, rb.user_id ASC").
		Offset((page - 1) * pageSize).
		Limit(pageSize).
		Scan(&rows).Error
	return rows, total, err
}

// AdjustRiceAdminQuota 管理员按增量调整某用户的 Rice 额度。
// dailyUsedDelta 同时会调整当天总消耗，保证全站日上限口径一致。
func AdjustRiceAdminQuota(userId int64, dailyLimitDelta, permanentDelta, dailyUsedDelta int64) (*RiceBalance, error) {
	if userId <= 0 {
		return nil, errors.New("无效的用户 ID")
	}
	var out RiceBalance
	err := DB.Transaction(func(tx *gorm.DB) error {
		date, _ := riceToday()
		if err := tx.Where("user_id = ?", userId).First(&out).Error; err != nil {
			if !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			out = RiceBalance{
				UserId:           userId,
				DailyDate:        date,
				DailyLimitTokens: RiceDailyLimitTokens(),
			}
		}
		out.DailyLimitTokens += dailyLimitDelta
		if out.DailyLimitTokens < 0 {
			out.DailyLimitTokens = 0
		}
		out.PermanentTokens += permanentDelta
		if out.PermanentTokens < 0 {
			out.PermanentTokens = 0
		}
		out.DailyUsedTokens += dailyUsedDelta
		if out.DailyUsedTokens < 0 {
			out.DailyUsedTokens = 0
		}
		out.DailyTotalUsedTokens += dailyUsedDelta
		if out.DailyTotalUsedTokens < 0 {
			out.DailyTotalUsedTokens = 0
		}
		out.UpdatedAt = common.GetTimestamp()
		if out.ID == 0 {
			return tx.Create(&out).Error
		}
		return tx.Save(&out).Error
	})
	if err != nil {
		return nil, err
	}
	return &out, nil
}
