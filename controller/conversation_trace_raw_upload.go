package controller

import (
	"errors"
	"net/http"
	"net/url"
	"os"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/service/conversationtrace"
	"github.com/gin-gonic/gin"
)

func GetRawUploadStatus(c *gin.Context) {
	status, err := conversationtrace.GetRawUploadStatus()
	if err != nil {
		logger.LogError(c, common.LogText("failed to load rawdata upload status: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load rawdata upload status"))
		return
	}
	common.ApiSuccess(c, status)
}

func UpdateRawUploadSettings(c *gin.Context) {
	var settings conversationtrace.RawUploadSettings
	body := http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	if err := common.DecodeJson(body, &settings); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid rawdata upload settings"))
		return
	}
	view, err := conversationtrace.SaveRawUploadSettings(settings)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(err.Error()))
		return
	}
	common.ApiSuccess(c, view)
}

func UpdateRawUploadArchiveSettings(c *gin.Context) {
	var payload struct {
		AutoDelete *bool `json:"auto_delete"`
	}
	body := http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	if err := common.DecodeJson(body, &payload); err != nil || payload.AutoDelete == nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid archive settings"))
		return
	}
	status, err := conversationtrace.SaveRawUploadArchiveSettings(*payload.AutoDelete)
	if err != nil {
		logger.LogError(c, common.LogText("failed to save rawdata archive settings: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to save archive settings"))
		return
	}
	common.ApiSuccess(c, status)
}

func PrepareRawUpload(c *gin.Context) {
	status, err := conversationtrace.StartRawUploadPrepare()
	if err != nil {
		logger.LogError(c, common.LogText("failed to start rawdata preparation: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to start rawdata preparation"))
		return
	}
	common.ApiSuccess(c, status)
}

func UploadRawUploadChunk(c *gin.Context) {
	var payload struct {
		Confirm bool `json:"confirm"`
	}
	body := http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	if err := common.DecodeJson(body, &payload); err != nil || !payload.Confirm {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Confirmation required"))
		return
	}
	chunk, err := conversationtrace.StartRawUploadChunk(strings.TrimSpace(c.Param("id")))
	if err != nil {
		writeRawUploadChunkError(c, err)
		return
	}
	common.ApiSuccess(c, chunk)
}

func CreateRawUploadDownloadToken(c *gin.Context) {
	result, err := conversationtrace.CreateRawUploadDownloadToken(strings.TrimSpace(c.Param("id")))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Rawdata JSONL file not found"))
			return
		}
		logger.LogError(c, common.LogText("failed to create rawdata download token: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to create rawdata download link"))
		return
	}
	result.URL = "/api/conversation-traces/raw/upload/download?token=" + url.QueryEscape(result.Token)
	common.ApiSuccess(c, result)
}

func DownloadRawUploadChunkByToken(c *gin.Context) {
	path, fileName, err := conversationtrace.ResolveRawUploadDownloadToken(strings.TrimSpace(c.Query("token")))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Rawdata download link is invalid or expired"))
			return
		}
		logger.LogError(c, common.LogText("failed to download rawdata JSONL file: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to download rawdata JSONL file"))
		return
	}
	c.Header("Content-Type", "application/x-ndjson; charset=utf-8")
	c.Header("Cache-Control", "no-store")
	c.FileAttachment(path, fileName)
}

func DownloadRawUploadChunk(c *gin.Context) {
	path, fileName, err := conversationtrace.RawUploadChunkDownloadPath(strings.TrimSpace(c.Param("id")))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Rawdata JSONL file not found"))
			return
		}
		logger.LogError(c, common.LogText("failed to download rawdata JSONL file: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to download rawdata JSONL file"))
		return
	}
	c.Header("Content-Type", "application/x-ndjson; charset=utf-8")
	c.FileAttachment(path, fileName)
}

func DeleteGeneratedRawUpload(c *gin.Context) {
	result, err := conversationtrace.DeleteGeneratedRawUpload()
	if err != nil {
		message := strings.ToLower(err.Error())
		if strings.Contains(message, "running") ||
			strings.Contains(message, "uploading") ||
			strings.Contains(message, "in progress") {
			common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage(err.Error()))
			return
		}
		logger.LogError(c, common.LogText("failed to delete generated JSONL files: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to delete generated JSONL files"))
		return
	}
	common.ApiSuccess(c, result)
}

func DeleteRawUploadChunk(c *gin.Context) {
	result, err := conversationtrace.DeleteGeneratedRawUploadChunk(strings.TrimSpace(c.Param("id")))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Rawdata JSONL file not found"))
			return
		}
		message := strings.ToLower(err.Error())
		if strings.Contains(message, "running") ||
			strings.Contains(message, "uploading") ||
			strings.Contains(message, "in progress") {
			common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage(err.Error()))
			return
		}
		logger.LogError(c, common.LogText("failed to delete rawdata JSONL file: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to delete rawdata JSONL file"))
		return
	}
	common.ApiSuccess(c, result)
}

func DeleteUploadedRawData(c *gin.Context) {
	result, err := conversationtrace.DeleteUploadedRawData()
	if err != nil {
		logger.LogError(c, common.LogText("failed to delete uploaded rawdata: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to delete uploaded rawdata"))
		return
	}
	common.ApiSuccess(c, result)
}

func writeRawUploadChunkError(c *gin.Context, err error) {
	if errors.Is(err, os.ErrNotExist) {
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Rawdata upload file not found"))
		return
	}
	message := strings.ToLower(err.Error())
	if errors.Is(err, conversationtrace.ErrInvalidID) || errors.Is(err, os.ErrInvalid) ||
		strings.Contains(message, "invalid") ||
		strings.Contains(message, "not configured") ||
		strings.Contains(message, "incomplete") ||
		strings.Contains(message, "not ready") ||
		strings.Contains(message, "settings") {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(err.Error()))
		return
	}
	logger.LogError(c, common.LogText("failed to upload rawdata chunk: %v", err))
	common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to upload rawdata file"))
}
