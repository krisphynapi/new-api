package controller

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

// RestoreChannelRemovedModel puts a model back on a channel that the model
// failure guard removed, so an administrator can undo the removal immediately
// instead of waiting for the cooldown.
func RestoreChannelRemovedModel(c *gin.Context) {
	channelId, err := strconv.Atoi(c.Param("id"))
	if err != nil || channelId <= 0 {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}
	var request struct {
		Model string `json:"model"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiError(c, err)
		return
	}
	modelName := strings.TrimSpace(request.Model)
	if modelName == "" {
		common.ApiErrorI18n(c, i18n.MsgInvalidParams)
		return
	}

	channel, restored, err := model.RestoreChannelModel(channelId, modelName)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !restored {
		common.ApiErrorMsg(c, "该模型没有被自动移除，无需恢复")
		return
	}
	service.ResetChannelModelFailure(channelId, modelName)
	model.RecordLog(c.GetInt("id"), model.LogTypeManage, fmt.Sprintf("手动恢复渠道 #%d（%s）模型 %s", channel.Id, channel.Name, modelName))
	common.ApiSuccess(c, nil)
}
