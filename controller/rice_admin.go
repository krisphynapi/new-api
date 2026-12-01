package controller

import (
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// RiceAdminOverview 返回 Rice 管理面板概览。
func RiceAdminOverview(c *gin.Context) {
	res, err := model.GetRiceAdminOverview()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, res)
}

// RiceAdminListUsers 分页查询有 Rice 额度的用户。
func RiceAdminListUsers(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	items, total, err := model.ListRiceAdminUsers(c.Query("keyword"), page, pageSize)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"items":     items,
		"total":     total,
		"page":      page,
		"page_size": pageSize,
	})
}

// RiceAdminListModelLimits 返回 Rice 可用模型、今日用量与额度配置。
func RiceAdminListModelLimits(c *gin.Context) {
	rows, err := model.GetRiceModelAdminRows()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

// RiceAdminSetModelLimit 保存某模型的个人/全站日上限（token，0=不限制）。
func RiceAdminSetModelLimit(c *gin.Context) {
	var req struct {
		ModelName         string `json:"model_name"`
		UserLimitTokens   int64  `json:"user_limit_tokens"`
		GlobalLimitTokens int64  `json:"global_limit_tokens"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "参数解析失败: "+err.Error())
		return
	}
	if err := model.SetRiceModelLimit(req.ModelName, req.UserLimitTokens, req.GlobalLimitTokens); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.SysLog("rice model limit save: operator=" + strconv.Itoa(c.GetInt("id")) +
		" model=" + req.ModelName +
		" user_limit=" + strconv.FormatInt(req.UserLimitTokens, 10) +
		" global_limit=" + strconv.FormatInt(req.GlobalLimitTokens, 10))
	common.ApiSuccess(c, gin.H{"ok": true})
}

// RiceAdminAdjustUser 按增量调整用户 Rice 额度。
// body: { daily_limit_delta, permanent_delta, daily_used_delta }
func RiceAdminAdjustUser(c *gin.Context) {
	userId, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || userId <= 0 {
		common.ApiErrorMsg(c, "无效的用户 ID")
		return
	}
	var req struct {
		DailyLimitDelta int64 `json:"daily_limit_delta"`
		PermanentDelta  int64 `json:"permanent_delta"`
		DailyUsedDelta  int64 `json:"daily_used_delta"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "参数解析失败: "+err.Error())
		return
	}
	const maxDelta = int64(1) << 50
	if req.DailyLimitDelta == 0 && req.PermanentDelta == 0 && req.DailyUsedDelta == 0 {
		common.ApiErrorMsg(c, "没有需要调整的额度")
		return
	}
	if req.DailyLimitDelta < -maxDelta || req.DailyLimitDelta > maxDelta ||
		req.PermanentDelta < -maxDelta || req.PermanentDelta > maxDelta ||
		req.DailyUsedDelta < -maxDelta || req.DailyUsedDelta > maxDelta {
		common.ApiErrorMsg(c, "调整数值超出允许范围")
		return
	}
	rb, err := model.AdjustRiceAdminQuota(userId, req.DailyLimitDelta, req.PermanentDelta, req.DailyUsedDelta)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.SysLog("rice admin adjust: operator=" + strconv.Itoa(c.GetInt("id")) +
		" user=" + strconv.FormatInt(userId, 10) +
		" daily_limit_delta=" + strconv.FormatInt(req.DailyLimitDelta, 10) +
		" permanent_delta=" + strconv.FormatInt(req.PermanentDelta, 10) +
		" daily_used_delta=" + strconv.FormatInt(req.DailyUsedDelta, 10))
	common.ApiSuccess(c, rb)
}
