package controller

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/conversationtrace"

	"github.com/gin-gonic/gin"
)

func GetConversationTraceSettings(c *gin.Context) {
	common.ApiSuccess(c, conversationtrace.GetSettings())
}

func UpdateConversationTraceSettings(c *gin.Context) {
	var settings conversationtrace.Settings
	if err := common.DecodeJson(c.Request.Body, &settings); err != nil {
		common.ApiError(c, err)
		return
	}
	settings = conversationtrace.NormalizeSettings(settings)
	payload, err := common.Marshal(settings)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOption(conversationtrace.SettingsOptionKey, string(payload)); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, settings)
}

func ListConversationTraces(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	userID, _ := strconv.Atoi(c.Query("user_id"))
	items, total, err := conversationtrace.List(conversationtrace.Query{
		Page: page, PageSize: pageSize, UserID: userID,
		Group:    strings.TrimSpace(c.Query("group")),
		Protocol: strings.TrimSpace(c.Query("protocol")),
		Model:    strings.TrimSpace(c.Query("model")),
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": total, "page": page, "page_size": pageSize})
}

func GetConversationTrace(c *gin.Context) {
	trace, err := conversationtrace.Get(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "Conversation trace not found"})
		return
	}
	common.ApiSuccess(c, trace)
}

func DownloadConversationTrace(c *gin.Context) {
	data, err := conversationtrace.ReadJSON(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "Conversation trace not found"})
		return
	}
	c.Header("Content-Type", "application/json; charset=utf-8")
	c.Header("Content-Disposition", "attachment; filename=\"conversation-"+c.Param("id")+".json\"")
	c.Data(http.StatusOK, "application/json; charset=utf-8", data)
}
