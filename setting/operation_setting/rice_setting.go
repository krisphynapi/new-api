package operation_setting

import "github.com/QuantumNous/new-api/setting/config"

// RiceSetting Rice「大白饭」免费额度配置。
// 每日额度按天发放、当天清零；邀请额度永久累积、不清零。
// 单位统一用「亿 tokens（e）」，读写时由调用方换算为具体 token 数。
type RiceSetting struct {
	Enabled bool `json:"enabled"`
	// DailyBaseE 每人每日基础额度（亿 tokens）。
	DailyBaseE float64 `json:"daily_base_e"`
	// DailyMaxE 每人每日可领上限（亿 tokens）。
	DailyMaxE float64 `json:"daily_max_e"`
	// InviteRewardE 每邀请一人奖励（亿 tokens），永久累积。
	InviteRewardE float64 `json:"invite_reward_e"`
	// SiteTotalCapE 全站累计可发放总额度（亿 tokens）封顶。
	SiteTotalCapE float64 `json:"site_total_cap_e"`
	// Groups Rice 额度可用的分组（这些分组对 Rice 额度免费开放）。
	Groups []string `json:"groups"`
	// RequireCheckin 开启后，用户必须先完成当日签到，才能使用 Rice 额度。
	RequireCheckin bool `json:"require_checkin"`
}

var riceSetting = RiceSetting{
	Enabled:       false,
	DailyBaseE:    10,
	DailyMaxE:     10,
	InviteRewardE: 1,
	SiteTotalCapE: 500,
	Groups:        []string{},
}

func init() {
	config.GlobalConfig.Register("rice_setting", &riceSetting)
}

// GetRiceSetting 获取 Rice 配置。
func GetRiceSetting() *RiceSetting {
	return &riceSetting
}

// IsRiceEnabled 是否启用 Rice。
func IsRiceEnabled() bool {
	return riceSetting.Enabled
}

// IsRiceCheckinRequired 是否要求签到后才能使用 Rice。
func IsRiceCheckinRequired() bool {
	return riceSetting.Enabled && riceSetting.RequireCheckin
}

// IsRiceGroup 判断分组是否属于 Rice 免费额度可用分组。
func IsRiceGroup(group string) bool {
	if !riceSetting.Enabled || group == "" {
		return false
	}
	for _, g := range riceSetting.Groups {
		if g == group {
			return true
		}
	}
	return false
}
