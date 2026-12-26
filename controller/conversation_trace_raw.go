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
	"github.com/QuantumNous/new-api/service/conversationtrace"
	"github.com/gin-gonic/gin"
)

func GetRawTraceFilters(c *gin.Context) {
	options, err := conversationtrace.RawFilters()
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load raw gateway logs"))
		return
	}
	common.ApiSuccess(c, options)
}

func ListRawTraces(c *gin.Context) {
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
	statusCode := 0
	if value := strings.TrimSpace(c.Query("status_code")); value != "" {
		parsed, err := strconv.Atoi(value)
		if err != nil || parsed < 100 || parsed > 599 {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid status code"))
			return
		}
		statusCode = parsed
	}
	items, total, err := conversationtrace.ListRaw(conversationtrace.RawQuery{
		Page: page, PageSize: pageSize, UserID: userID,
		Group: strings.TrimSpace(c.Query("group")), Protocol: strings.TrimSpace(c.Query("protocol")),
		Model: strings.TrimSpace(c.Query("model")), StatusCode: statusCode,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": total, "page": page, "page_size": pageSize})
}

func GetRawTrace(c *gin.Context) {
	record, err := conversationtrace.GetRaw(c.Param("id"))
	if err != nil {
		writeRawTraceError(c, err)
		return
	}
	common.ApiSuccess(c, record)
}

func DownloadRawTrace(c *gin.Context) {
	id := c.Param("id")
	record, err := conversationtrace.GetRaw(id)
	if err != nil {
		writeRawTraceError(c, err)
		return
	}
	data, err := common.Marshal(record)
	if err != nil {
		writeRawTraceError(c, err)
		return
	}
	c.Header("Content-Disposition", `attachment; filename="rawdata-`+id+`.json"`)
	c.Data(http.StatusOK, "application/json; charset=utf-8", data)
}

func DownloadRawTraces(c *gin.Context) {
	ids, ok := rawTraceSelection(c)
	if !ok {
		return
	}
	archive, err := os.CreateTemp(conversationtrace.RawDirectory(), ".rawdata-export-*.zip")
	if err != nil {
		writeRawTraceError(c, err)
		return
	}
	defer os.Remove(archive.Name())
	defer archive.Close()
	if err := conversationtrace.WriteRawZIP(archive, ids); err != nil {
		writeRawTraceError(c, err)
		return
	}
	size, err := archive.Seek(0, io.SeekCurrent)
	if err == nil {
		_, err = archive.Seek(0, io.SeekStart)
	}
	if err != nil {
		writeRawTraceError(c, err)
		return
	}
	c.DataFromReader(http.StatusOK, size, "application/zip", archive, map[string]string{
		"Content-Disposition": `attachment; filename="rawdata-traces.zip"`,
	})
}

func DeleteRawTraces(c *gin.Context) {
	ids, ok := rawTraceSelection(c)
	if !ok {
		return
	}
	deleted, failed, err := conversationtrace.DeleteRaw(ids)
	if err != nil {
		logger.LogError(c, common.LogText("failed to delete raw gateway logs: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to delete raw gateway logs"))
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted, "failed": failed})
}

func rawTraceSelection(c *gin.Context) ([]string, bool) {
	var payload struct {
		IDs []string `json:"ids"`
	}
	body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10))
	if err != nil || common.Unmarshal(body, &payload) != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Select between 1 and 50 raw logs"))
		return nil, false
	}
	ids, err := conversationtrace.ValidateBatch(payload.IDs)
	if err != nil {
		message := "Select between 1 and 50 raw logs"
		if errors.Is(err, conversationtrace.ErrInvalidID) {
			message = "Invalid raw log ID"
		}
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(message))
		return nil, false
	}
	return ids, true
}

func writeRawTraceError(c *gin.Context, err error) {
	if errors.Is(err, os.ErrNotExist) {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Raw gateway log not found"))
		return
	}
	logger.LogError(c, common.LogText("failed to access raw gateway logs: %v", err))
	common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to access raw gateway logs"))
}
