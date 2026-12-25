package controller

import (
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// GetRiceMyStats 返回当前用户的 Rice 额度（个人今日剩余 / 永久额度 / 邀请汇总）。
func GetRiceMyStats(c *gin.Context) {
	userId := int64(c.GetInt("id"))
	settings := operation_setting.GetRiceSetting()

	// 统计接口只读：不能因为用户打开页面就发放当天额度，否则全站统计会虚增。
	rb, err := model.GetRiceBalanceReadOnly(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	dailyRemaining := rb.DailyLimitTokens - rb.DailyUsedTokens
	if dailyRemaining < 0 {
		dailyRemaining = 0
	}

	inv, err := model.GetRiceInviteSummary(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	checkedIn, _ := model.HasCheckedInToday(int(userId))

	common.ApiSuccess(c, gin.H{
		"enabled":          settings.Enabled,
		"checked_in_today": checkedIn,
		"checkin_required": settings.RequireCheckin,
		"today": gin.H{
			"remaining_tokens": dailyRemaining,
			"limit_tokens":     rb.DailyLimitTokens,
			"used_tokens":      rb.DailyUsedTokens,
		},
		"permanent": gin.H{
			"remaining_tokens": rb.PermanentTokens,
			"used_tokens":      rb.PermanentUsedTokens,
		},
		"invite": gin.H{
			"count":                  inv.Count,
			"today_joined":           inv.TodayJoined,
			"recent_joined":          inv.RecentJoined,
			"total_reward_tokens":    rb.InviteRewardTokens,
			"reward_per_user_tokens": model.RiceTokensFromE(settings.InviteRewardE),
		},
		"settings": gin.H{
			"daily_base_tokens":     model.RiceTokensFromE(settings.DailyBaseE),
			"daily_max_tokens":      model.RiceTokensFromE(settings.DailyMaxE),
			"invite_reward_tokens":  model.RiceTokensFromE(settings.InviteRewardE),
			"site_total_cap_tokens": model.RiceTokensFromE(settings.SiteTotalCapE),
			"groups":                settings.Groups,
			"require_checkin":       settings.RequireCheckin,
		},
	})
}

// GetRiceGlobalStats 返回全站 Rice 额度汇总。
func GetRiceGlobalStats(c *gin.Context) {
	gs, err := model.GetRiceGlobalStats()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"used_tokens":      gs.UsedTokens,
		"remaining_tokens": gs.RemainingTokens,
		"total_tokens":     gs.TotalTokens,
	})
}

// GetRiceLeaderboard 返回今日 Rice 消耗排行榜（蹬神榜）。
func GetRiceLeaderboard(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "20"))
	res, err := model.GetRiceDailyLeaderboard(int64(c.GetInt("id")), limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, res)
}

// GetRiceModelUsage 返回 Rice 可用模型的今日用量，以及全站/本人额度与剩余。
func GetRiceModelUsage(c *gin.Context) {
	rows, err := model.GetRiceModelUsageForUser(int64(c.GetInt("id")), 20)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

// GetRiceAdminConfig 管理员读取 Rice 配置。
func GetRiceAdminConfig(c *gin.Context) {
	common.ApiSuccess(c, operation_setting.GetRiceSetting())
}

// UpdateRiceAdminConfig 管理员保存 Rice 配置（更新内存并逐字段落库）。
func UpdateRiceAdminConfig(c *gin.Context) {
	var req operation_setting.RiceSetting
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "参数解析失败: "+err.Error())
		return
	}
	if req.DailyBaseE < 0 || req.DailyMaxE < 0 || req.InviteRewardE < 0 || req.SiteTotalCapE < 0 {
		common.ApiErrorMsg(c, "额度参数不能为负")
		return
	}
	settings := operation_setting.GetRiceSetting()
	settings.Enabled = req.Enabled
	settings.DailyBaseE = req.DailyBaseE
	settings.DailyMaxE = req.DailyMaxE
	settings.InviteRewardE = req.InviteRewardE
	settings.SiteTotalCapE = req.SiteTotalCapE
	settings.RequireCheckin = req.RequireCheckin
	if req.Groups != nil {
		settings.Groups = req.Groups
	}

	groupsJSON, _ := common.Marshal(settings.Groups)
	fields := map[string]string{
		"rice_setting.enabled":          strconv.FormatBool(settings.Enabled),
		"rice_setting.daily_base_e":     strconv.FormatFloat(settings.DailyBaseE, 'f', -1, 64),
		"rice_setting.daily_max_e":      strconv.FormatFloat(settings.DailyMaxE, 'f', -1, 64),
		"rice_setting.invite_reward_e":  strconv.FormatFloat(settings.InviteRewardE, 'f', -1, 64),
		"rice_setting.site_total_cap_e": strconv.FormatFloat(settings.SiteTotalCapE, 'f', -1, 64),
		"rice_setting.require_checkin":  strconv.FormatBool(settings.RequireCheckin),
		"rice_setting.groups":           string(groupsJSON),
	}
	if err := model.UpdateOptionsBulk(fields); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, settings)
}
