package controller

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// GetReferralStats 返回当前用户的推荐计划统计（邀请奖励 + 充值返佣）。
func GetReferralStats(c *gin.Context) {
	id := c.GetInt("id")
	stats, err := model.GetReferralStats(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, stats)
}
