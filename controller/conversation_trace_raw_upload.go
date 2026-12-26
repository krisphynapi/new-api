package controller

import (
	"errors"
	"net/http"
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

func PrepareRawUpload(c *gin.Context) {
	result, err := conversationtrace.PrepareRawUpload(true)
	if err != nil {
		logger.LogError(c, common.LogText("failed to prepare rawdata upload files: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to prepare rawdata upload files"))
		return
	}
	common.ApiSuccess(c, result)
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
