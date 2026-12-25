package controller

import (
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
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

func GetConversationTraceFilters(c *gin.Context) {
	options, err := conversationtrace.FilterOptions()
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load conversation traces"))
		return
	}
	common.ApiSuccess(c, options)
}

func ListConversationTraces(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	page = max(page, 1)
	pageSize, _ := strconv.Atoi(c.Query("page_size"))
	if pageSize <= 0 || pageSize > conversationtrace.MaxPageSize {
		pageSize = conversationtrace.DefaultPageSize
	}
	var userID int
	if value := strings.TrimSpace(c.Query("user_id")); value != "" {
		var err error
		if userID, err = strconv.Atoi(value); err != nil || userID <= 0 {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid user ID"))
			return
		}
	}
	minTurns, ok := conversationTraceQueryCount(c, "min_turns", "Invalid turn count")
	if !ok {
		return
	}
	maxTurns, ok := conversationTraceQueryCount(c, "max_turns", "Invalid turn count")
	if !ok {
		return
	}
	minToolCalls, ok := conversationTraceQueryCount(c, "min_tool_calls", "Invalid tool call count")
	if !ok {
		return
	}
	maxToolCalls, ok := conversationTraceQueryCount(c, "max_tool_calls", "Invalid tool call count")
	if !ok {
		return
	}
	if hasQueryValue(c, "max_turns") && maxTurns == 0 || hasQueryValue(c, "max_tool_calls") && maxToolCalls == 0 ||
		(minTurns > 0 || maxTurns > 0) && minTurns > maxTurns ||
		(minToolCalls > 0 || maxToolCalls > 0) && minToolCalls > maxToolCalls {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid range"))
		return
	}
	items, stats, filtered, err := conversationtrace.ListWithStats(conversationtrace.Query{
		Page: page, PageSize: pageSize, UserID: userID,
		Group:        strings.TrimSpace(c.Query("group")),
		Protocol:     strings.TrimSpace(c.Query("protocol")),
		Model:        strings.TrimSpace(c.Query("model")),
		MinTurns:     minTurns,
		MaxTurns:     maxTurns,
		MinToolCalls: minToolCalls,
		MaxToolCalls: maxToolCalls,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": filtered.Conversations, "stats": stats, "filtered_stats": filtered, "page": page, "page_size": pageSize})
}

func hasQueryValue(c *gin.Context, name string) bool {
	return strings.TrimSpace(c.Query(name)) != ""
}

func conversationTraceQueryCount(c *gin.Context, name, message string) (int, bool) {
	value := strings.TrimSpace(c.Query(name))
	if value == "" {
		return 0, true
	}
	count, err := strconv.Atoi(value)
	if err != nil || count < 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(message))
		return 0, false
	}
	return count, true
}

func ReconcileConversationTraces(c *gin.Context) {
	result, err := conversationtrace.Reconcile(c.Request.Context(), conversationtrace.SiteHosts(c.Request.Host))
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to reconcile conversation history"))
		return
	}
	common.ApiSuccess(c, result)
}

func GetConversationTrace(c *gin.Context) {
	if c.Query("view") == "stream" {
		streamConversationTrace(c)
		return
	}
	trace, err := conversationtrace.Export(c.Param("id"), conversationtrace.SiteHosts(c.Request.Host))
	if err != nil {
		writeConversationTraceExportError(c, err)
		return
	}
	common.ApiSuccess(c, trace)
}

func DownloadConversationTrace(c *gin.Context) {
	id := c.Param("id")
	trace, err := conversationtrace.Export(id, conversationtrace.SiteHosts(c.Request.Host))
	if err != nil {
		writeConversationTraceExportError(c, err)
		return
	}
	data, err := common.Marshal(trace)
	if err != nil {
		writeConversationTraceExportError(c, err)
		return
	}
	c.Header("Content-Disposition", `attachment; filename="conversation-`+id+`.json"`)
	c.Data(http.StatusOK, "application/json; charset=utf-8", data)
}

func DownloadConversationTraces(c *gin.Context) {
	ids, ok := conversationTraceSelection(c)
	if !ok {
		return
	}
	archive, err := os.CreateTemp(conversationtrace.TraceDirectory(), ".conversation-export-*.zip")
	if err != nil {
		writeConversationTraceExportError(c, err)
		return
	}
	defer os.Remove(archive.Name())
	defer archive.Close()

	// Stage on disk so a missing or unreadable record never returns a partial ZIP.
	if err := conversationtrace.WriteZIP(archive, ids, conversationtrace.SiteHosts(c.Request.Host)); err != nil {
		writeConversationTraceExportError(c, err)
		return
	}
	size, err := archive.Seek(0, io.SeekCurrent)
	if err == nil {
		_, err = archive.Seek(0, io.SeekStart)
	}
	if err != nil {
		writeConversationTraceExportError(c, err)
		return
	}
	c.DataFromReader(http.StatusOK, size, "application/zip", archive, map[string]string{
		"Content-Disposition": `attachment; filename="conversation-traces.zip"`,
	})
}

func DeleteConversationTraces(c *gin.Context) {
	ids, ok := conversationTraceSelection(c)
	if !ok {
		return
	}
	deleted, failed, err := conversationtrace.Delete(ids)
	if err != nil {
		logger.LogError(c, common.LogText("failed to delete conversation traces: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to delete conversation traces"))
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted, "failed": failed})
}

func conversationTraceSelection(c *gin.Context) ([]string, bool) {
	var payload struct {
		IDs []string `json:"ids"`
	}
	body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10))
	if err != nil || common.Unmarshal(body, &payload) != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Select between 1 and 50 conversations"))
		return nil, false
	}
	ids, err := conversationtrace.ValidateBatch(payload.IDs)
	if err != nil {
		message := "Select between 1 and 50 conversations"
		if errors.Is(err, conversationtrace.ErrInvalidID) {
			message = "Invalid conversation ID"
		}
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(message))
		return nil, false
	}
	return ids, true
}

func writeConversationTraceExportError(c *gin.Context, err error) {
	if errors.Is(err, os.ErrNotExist) {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Conversation trace not found"))
		return
	}
	logger.LogError(c, common.LogText("failed to export conversation traces: %v", err))
	common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to export conversation traces"))
}
