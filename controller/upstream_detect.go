package controller

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

type upstreamDetectRequest struct {
	BaseURL  string `json:"base_url"`
	Username string `json:"username"`
	Password string `json:"password"`
}

// DetectUpstreamConsole fingerprints an upstream console and, when credentials
// are provided, attempts a login against each known console shape. It returns
// the detected kind plus the probe evidence; nothing is persisted.
func DetectUpstreamConsole(c *gin.Context) {
	var req upstreamDetectRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	if strings.TrimSpace(req.BaseURL) == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "base_url is required"})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()

	result := service.DetectUpstream(ctx, req.BaseURL, req.Username, req.Password)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}
