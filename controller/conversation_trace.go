package controller

import (
	"errors"
	"io"
	"math"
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

const traceBatchBodyLimit = 4 << 20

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
	minTurns, minTurnsSet, ok := conversationTraceQueryCount(c, "min_turns", "Invalid turn count")
	if !ok {
		return
	}
	maxTurns, maxTurnsSet, ok := conversationTraceQueryCount(c, "max_turns", "Invalid turn count")
	if !ok {
		return
	}
	minToolCalls, minToolCallsSet, ok := conversationTraceQueryCount(c, "min_tool_calls", "Invalid tool call count")
	if !ok {
		return
	}
	maxToolCalls, maxToolCallsSet, ok := conversationTraceQueryCount(c, "max_tool_calls", "Invalid tool call count")
	if !ok {
		return
	}
	if maxTurnsSet && maxTurns == 0 || maxToolCallsSet && maxToolCalls == 0 ||
		minTurnsSet && maxTurnsSet && minTurns > maxTurns ||
		minToolCallsSet && maxToolCallsSet && minToolCalls > maxToolCalls {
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

func conversationTraceQueryCount(c *gin.Context, name, message string) (int, bool, bool) {
	count, set, ok := parseConversationTraceCount(strings.TrimSpace(c.Query(name)), message)
	if !ok {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(message))
	}
	return count, set, ok
}

func parseConversationTraceCount(value, message string) (int, bool, bool) {
	if value == "" {
		return 0, false, true
	}
	count, err := strconv.Atoi(value)
	if err != nil || count < 0 || count > math.MaxInt32 {
		return 0, false, false
	}
	return count, true, true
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
	selection, ok := conversationTraceSelection(c)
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
	if selection.All {
		err = conversationtrace.WriteZIPQuery(archive, selection.Query, conversationtrace.SiteHosts(c.Request.Host))
	} else {
		err = conversationtrace.WriteZIP(archive, selection.IDs, conversationtrace.SiteHosts(c.Request.Host))
	}
	if err != nil {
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
	selection, ok := conversationTraceSelection(c)
	if !ok {
		return
	}
	var deleted, failed []string
	var err error
	if selection.All {
		deleted, failed, err = conversationtrace.DeleteQuery(selection.Query)
	} else {
		deleted, failed, err = conversationtrace.Delete(selection.IDs)
	}
	if err != nil {
		logger.LogError(c, common.LogText("failed to delete conversation traces: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to delete conversation traces"))
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted, "failed": failed})
}

type conversationTraceBatchSelection struct {
	IDs   []string
	Query conversationtrace.Query
	All   bool
}

func conversationTraceSelection(c *gin.Context) (conversationTraceBatchSelection, bool) {
	var payload struct {
		IDs     []string `json:"ids"`
		All     bool     `json:"all"`
		Filters struct {
			Model        string `json:"model"`
			Group        string `json:"group"`
			UserID       string `json:"user_id"`
			Protocol     string `json:"protocol"`
			MinTurns     string `json:"min_turns"`
			MaxTurns     string `json:"max_turns"`
			MinToolCalls string `json:"min_tool_calls"`
			MaxToolCalls string `json:"max_tool_calls"`
		} `json:"filters"`
	}
	body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, traceBatchBodyLimit))
	if err != nil || common.Unmarshal(body, &payload) != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Select at least 1 conversation"))
		return conversationTraceBatchSelection{}, false
	}
	if payload.All {
		query := conversationtrace.Query{
			Model:    strings.TrimSpace(payload.Filters.Model),
			Group:    strings.TrimSpace(payload.Filters.Group),
			Protocol: strings.TrimSpace(payload.Filters.Protocol),
		}
		if value := strings.TrimSpace(payload.Filters.UserID); value != "" {
			userID, err := strconv.Atoi(value)
			if err != nil || userID <= 0 {
				common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid user ID"))
				return conversationTraceBatchSelection{}, false
			}
			query.UserID = userID
		}
		minTurns, minTurnsSet, ok := parseConversationTraceCount(strings.TrimSpace(payload.Filters.MinTurns), "Invalid turn count")
		if !ok {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid turn count"))
			return conversationTraceBatchSelection{}, false
		}
		maxTurns, maxTurnsSet, ok := parseConversationTraceCount(strings.TrimSpace(payload.Filters.MaxTurns), "Invalid turn count")
		if !ok {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid turn count"))
			return conversationTraceBatchSelection{}, false
		}
		minToolCalls, minToolCallsSet, ok := parseConversationTraceCount(strings.TrimSpace(payload.Filters.MinToolCalls), "Invalid tool call count")
		if !ok {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid tool call count"))
			return conversationTraceBatchSelection{}, false
		}
		maxToolCalls, maxToolCallsSet, ok := parseConversationTraceCount(strings.TrimSpace(payload.Filters.MaxToolCalls), "Invalid tool call count")
		if !ok {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid tool call count"))
			return conversationTraceBatchSelection{}, false
		}
		if maxTurnsSet && maxTurns == 0 || maxToolCallsSet && maxToolCalls == 0 ||
			minTurnsSet && maxTurnsSet && minTurns > maxTurns ||
			minToolCallsSet && maxToolCallsSet && minToolCalls > maxToolCalls {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid range"))
			return conversationTraceBatchSelection{}, false
		}
		query.MinTurns, query.MaxTurns = minTurns, maxTurns
		query.MinToolCalls, query.MaxToolCalls = minToolCalls, maxToolCalls
		return conversationTraceBatchSelection{All: true, Query: query}, true
	}
	ids, err := conversationtrace.ValidateBatch(payload.IDs)
	if err != nil {
		message := "Select at least 1 conversation"
		if errors.Is(err, conversationtrace.ErrInvalidID) {
			message = "Invalid conversation ID"
		}
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(message))
		return conversationTraceBatchSelection{}, false
	}
	return conversationTraceBatchSelection{IDs: ids}, true
}

func writeConversationTraceExportError(c *gin.Context, err error) {
	if errors.Is(err, os.ErrNotExist) {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Conversation trace not found"))
		return
	}
	logger.LogError(c, common.LogText("failed to export conversation traces: %v", err))
	common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to export conversation traces"))
}
