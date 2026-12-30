package controller

import (
	"errors"
	"math"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type userGroupRatioOverrideRequest struct {
	UserId    int        `json:"user_id"`
	GroupName string     `json:"group_name"`
	Ratio     float64    `json:"ratio"`
	Enabled   *bool      `json:"enabled"`
	ExpiresAt *time.Time `json:"expires_at"`
	Note      string     `json:"note"`
}

func AdminListUserGroupRatioOverrides(c *gin.Context) {
	userID, err := strconv.Atoi(strings.TrimSpace(c.Query("user_id")))
	if err != nil || userID <= 0 {
		common.ApiErrorMsg(c, "用户参数无效")
		return
	}
	user, err := model.GetUserById(userID, false)
	if err != nil || user == nil {
		common.ApiErrorMsg(c, "用户不存在")
		return
	}
	overrides, err := model.ListUserGroupRatioOverrides(userID)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"user": gin.H{
			"id":           user.Id,
			"username":     user.Username,
			"display_name": user.DisplayName,
			"group":        user.Group,
		},
		"overrides":    overrides,
		"group_ratios": ratio_setting.GetGroupRatioCopy(),
	})
}

func AdminSaveUserGroupRatioOverride(c *gin.Context) {
	var request userGroupRatioOverrideRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiError(c, err)
		return
	}
	if request.UserId <= 0 {
		common.ApiErrorMsg(c, "用户参数无效")
		return
	}
	user, err := model.GetUserById(request.UserId, false)
	if err != nil || user == nil {
		common.ApiErrorMsg(c, "用户不存在")
		return
	}
	groupName := strings.TrimSpace(request.GroupName)
	if groupName == "" || !ratio_setting.ContainsGroupRatio(groupName) {
		common.ApiErrorMsg(c, "分组不存在")
		return
	}
	if math.IsNaN(request.Ratio) || math.IsInf(request.Ratio, 0) || request.Ratio < 0 || request.Ratio > 1000 {
		common.ApiErrorMsg(c, "倍率必须在 0 到 1000 之间")
		return
	}
	note := strings.TrimSpace(request.Note)
	if utf8.RuneCountInString(note) > 255 {
		common.ApiErrorMsg(c, "备注不能超过 255 个字符")
		return
	}
	enabled := true
	if request.Enabled != nil {
		enabled = *request.Enabled
	}
	var expiresAt *time.Time
	if request.ExpiresAt != nil && !request.ExpiresAt.IsZero() {
		t := request.ExpiresAt.UTC()
		expiresAt = &t
	}
	record := &model.UserGroupRatioOverride{
		UserId:    request.UserId,
		GroupName: groupName,
		Ratio:     request.Ratio,
		Enabled:   enabled,
		ExpiresAt: expiresAt,
		Note:      note,
		CreatedBy: c.GetInt("id"),
	}
	if err := model.SaveUserGroupRatioOverride(record); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, record)
}

func AdminDeleteUserGroupRatioOverride(c *gin.Context) {
	id, err := strconv.Atoi(strings.TrimSpace(c.Param("id")))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "规则参数无效")
		return
	}
	if err := model.DeleteUserGroupRatioOverride(id); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "规则不存在")
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": id})
}