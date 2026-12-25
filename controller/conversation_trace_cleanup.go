package controller

import (
	"bytes"
	"errors"
	"io"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/service/conversationtrace"
	"github.com/gin-gonic/gin"
)

const cleanupFailed = "Failed to clean up conversations"

func conversationCleanupOperator(c *gin.Context) (conversationtrace.CleanupOperator, bool) {
	// Bind confirmation to the same root session or scoped PAT, not just its owner.
	identity, ok := middleware.GetStepUpIdentity(c)
	if !ok {
		c.AbortWithStatus(http.StatusNotFound)
		return conversationtrace.CleanupOperator{}, false
	}
	return conversationtrace.CleanupOperator{UserID: identity.UserID, SessionID: identity.SessionID}, true
}

func PreviewConversationTraceCleanup(c *gin.Context) {
	operator, ok := conversationCleanupOperator(c)
	if !ok {
		return
	}
	preview, err := conversationtrace.PreviewCleanup(c.Request.Context(), operator)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage(cleanupFailed))
		return
	}
	common.ApiSuccess(c, preview)
}

func CleanupConversationTraces(c *gin.Context) {
	operator, ok := conversationCleanupOperator(c)
	if !ok {
		return
	}
	var payload struct {
		Token string `json:"token"`
	}
	body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 1024))
	if err != nil || len(bytes.TrimSpace(body)) > 0 && common.Unmarshal(body, &payload) != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage(cleanupFailed))
		return
	}
	result, err := conversationtrace.Cleanup(operator, payload.Token)
	if errors.Is(err, conversationtrace.ErrCleanupExpired) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Cleanup preview expired. Please try again."))
		return
	}
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage(cleanupFailed))
		return
	}
	common.ApiSuccess(c, result)
}
