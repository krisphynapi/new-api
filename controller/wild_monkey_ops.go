package controller

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// AdminWildMonkeyOps 野生猴子运营看板（root / 管理员专用）。
//
// GET /api/wild-monkey/admin/ops?window_hours=24&limit=50
//
// window_hours=0 表示只看累计值（不设窗口）。
//
// 返回三块：
//   - overview：总览（渠道数、用量、流量、计费、失败数）
//   - users：按用户的用量排行
//   - channels：渠道明细
func AdminWildMonkeyOps(c *gin.Context) {
	windowHours, _ := strconv.Atoi(c.DefaultQuery("window_hours", "24"))
	if windowHours < 0 {
		windowHours = 0
	}
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))

	query := model.WildMonkeyOpsQuery{
		WindowHours: windowHours,
		Limit:       limit,
	}

	overview, err := model.GetWildMonkeyOpsOverview(query)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	users, err := model.ListWildMonkeyOpsUsers(query)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	channels, err := model.ListWildMonkeyOpsChannels(query)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	failures, err := model.ListWildMonkeyOpsFailures(query)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	upstreams, err := model.ListWildMonkeyOpsUpstreams(query)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	common.ApiSuccess(c, gin.H{
		"overview":  overview,
		"users":     users,
		"channels":  channels,
		"failures":  failures,
		"upstreams": upstreams,
	})
}
