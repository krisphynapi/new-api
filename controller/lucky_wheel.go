package controller

import (
	"fmt"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// 充值抽奖大转盘 controller（spec recharge-lucky-wheel）

// GetLuckyWheelConfig 用户可见的转盘配置（奖品、规则，不含敏感字段）。
func GetLuckyWheelConfig(c *gin.Context) {
	cfg := service.GetLuckyWheelConfig()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"enabled":              cfg.Enabled,
			"chance_validity_days": cfg.ChanceValidityDays,
			"daily_draw_limit":     cfg.DailyDrawLimit,
			"prizes":               cfg.Prizes,
		},
	})
}

func luckyWheelErr(c *gin.Context, err error) {
	switch err {
	case service.ErrLuckyWheelDisabled:
		common.ApiErrorMsg(c, "抽奖活动未启用")
	case service.ErrNoChance:
		common.ApiErrorMsg(c, "抽奖机会不足")
	case service.ErrDailyLimit:
		common.ApiErrorMsg(c, "今日抽奖次数已达上限")
	default:
		common.ApiErrorMsg(c, err.Error())
	}
}

// GetMyLuckyWheel 当前用户的机会、今日次数与抽奖记录。
func GetMyLuckyWheel(c *gin.Context) {
	userId := c.GetInt("id")
	view, err := service.GetMyView(userId)
	if err != nil {
		luckyWheelErr(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": view})
}

// DrawLuckyWheel 执行一次抽奖。
func DrawLuckyWheel(c *gin.Context) {
	userId := c.GetInt("id")
	result, err := service.Draw(userId)
	if err != nil {
		luckyWheelErr(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

// AdminGetLuckyWheelConfig 管理端读取完整配置。
func AdminGetLuckyWheelConfig(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"success": true, "data": service.GetLuckyWheelConfig()})
}

// AdminSaveLuckyWheelConfig 管理端保存配置（校验概率和）。
func AdminSaveLuckyWheelConfig(c *gin.Context) {
	var cfg model.LuckyWheelConfig
	if err := c.ShouldBindJSON(&cfg); err != nil {
		common.ApiErrorMsg(c, "请求参数错误")
		return
	}
	if err := service.SaveLuckyWheelConfig(cfg); err != nil {
		luckyWheelErr(c, err)
		return
	}
	model.RecordLog(c.GetInt("id"), model.LogTypeManage, common.NewMessage("更新了幸运大转盘配置"))
	c.JSON(http.StatusOK, gin.H{"success": true, "data": cfg})
}

// AdminListDraws 管理端分页查询抽奖记录，可传 user_id 筛选。
func AdminListDraws(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", "20"))
	userId, _ := strconv.Atoi(c.Query("user_id"))
	rows, total, err := model.ListAllDraws(userId, page, size)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{"items": rows, "total": total, "page": page, "size": size},
	})
}

// AdminGrantChances 后台手动发放/扣减用户抽奖券。body: {user_id, delta}
func AdminGrantChances(c *gin.Context) {
	var req struct {
		UserID int `json:"user_id" binding:"required"`
		Delta  int `json:"delta" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "请求参数错误")
		return
	}
	if err := service.AdminGrantChances(req.UserID, req.Delta); err != nil {
		luckyWheelErr(c, err)
		return
	}
	model.RecordLog(c.GetInt("id"), model.LogTypeManage,
		common.NewMessage(fmt.Sprintf("调整用户 #%d 抽奖券 %d 张", req.UserID, req.Delta)))
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// GetMilestone 用户充值里程碑进度（钱包页卡片）。
func GetMilestone(c *gin.Context) {
	userId := c.GetInt("id")
	view, err := service.GetMilestoneView(userId)
	if err != nil { common.ApiErrorMsg(c, err.Error()); return }
	c.JSON(http.StatusOK, gin.H{"success": true, "data": view})
}

// AdminStats 管理页统计概览。
func AdminStats(c *gin.Context) {
	st, err := model.GetLuckyWheelStats()
	if err != nil { common.ApiErrorMsg(c, err.Error()); return }
	c.JSON(http.StatusOK, gin.H{"success": true, "data": st})
}
