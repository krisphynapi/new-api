package controller

import (
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/service/conversationtrace"
	"github.com/gin-gonic/gin"
)

// GetRawStorageStatus reports local rawdata directory occupancy and disk space.
func GetRawStorageStatus(c *gin.Context) {
	status, err := conversationtrace.GetRawStorageStatus()
	if err != nil {
		logger.LogError(c, common.LogText("failed to load rawdata storage status: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load rawdata storage status"))
		return
	}
	common.ApiSuccess(c, status)
}

// GetRawS3Browser lists the S3 inventory under the configured root prefix.
// Configuration and remote failures are returned as a reachable=false browse
// payload (HTTP 200); only an out-of-root prefix is rejected as a bad request.
func GetRawS3Browser(c *gin.Context) {
	prefix := strings.TrimSpace(c.Query("prefix"))
	browse, err := conversationtrace.BrowseRawS3(c.Request.Context(), prefix, parseRawRefreshFlag(c))
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(err.Error()))
		return
	}
	common.ApiSuccess(c, browse)
}

// ReconcileRawS3 backfills historical S3 JSONL objects into the local upload
// index.
func ReconcileRawS3(c *gin.Context) {
	result, err := conversationtrace.ReconcileRawS3(c.Request.Context())
	if err != nil {
		logger.LogError(c, common.LogText("failed to reconcile rawdata S3 inventory: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to reconcile S3 inventory"))
		return
	}
	common.ApiSuccess(c, result)
}

// GetRawArchiveBrowser lists the archive server inventory and remote disk
// space. Configuration and SSH failures are returned as a reachable=false
// browse payload (HTTP 200).
func GetRawArchiveBrowser(c *gin.Context) {
	browse, err := conversationtrace.BrowseRawArchive(c.Request.Context(), parseRawRefreshFlag(c))
	if err != nil {
		logger.LogError(c, common.LogText("failed to load rawdata archive inventory: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load archive inventory"))
		return
	}
	common.ApiSuccess(c, browse)
}

// GetRawAnalytics aggregates rawdata collection, S3 and archive inventory
// statistics per model. Configuration and remote failures are reported inside
// the sources payload (HTTP 200); only a local load failure returns an error.
func GetRawAnalytics(c *gin.Context) {
	result, err := conversationtrace.GetRawAnalytics(c.Request.Context(), parseRawRefreshFlag(c))
	if err != nil {
		logger.LogError(c, common.LogText("failed to load rawdata analytics: %v", err))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to load rawdata analytics"))
		return
	}
	common.ApiSuccess(c, result)
}

// parseRawRefreshFlag interprets the shared refresh=1|true query parameter.
func parseRawRefreshFlag(c *gin.Context) bool {
	value := strings.TrimSpace(c.Query("refresh"))
	return value == "1" || strings.EqualFold(value, "true")
}
