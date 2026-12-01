package controller

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

type upstreamCredentialRequest struct {
	ChannelID    int    `json:"channel_id"`
	UpstreamType string `json:"upstream_type"`
	BaseURL      string `json:"base_url"`
	Username     string `json:"username"`
	Password     string `json:"password"`
	RotateHours  int    `json:"rotate_hours"`
}

func validUpstreamType(t string) bool {
	return t == "newapi" || t == "sub2api"
}

// VerifyUpstreamCredential validates upstream console credentials WITHOUT
// persisting anything. It logs in and confirms at least one key is readable.
func VerifyUpstreamCredential(c *gin.Context) {
	var req upstreamCredentialRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	if !validUpstreamType(req.UpstreamType) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "unsupported upstream_type"})
		return
	}
	if strings.TrimSpace(req.BaseURL) == "" || strings.TrimSpace(req.Username) == "" || req.Password == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "base_url, username and password are required"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	client := service.NewUpstreamClient(req.UpstreamType, req.BaseURL)
	keys, err := client.Verify(ctx, req.Username, req.Password)
	if err != nil {
		if errors.Is(err, service.ErrCloudflareProtected) {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "upstream is protected by cloudflare challenge; auto rotation is not available"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "credential verification failed: " + err.Error()})
		return
	}
	// Return key metadata plus the value of the first key so the channel editor
	// can auto-fill the channel key field. This endpoint is root-only.
	summaries := make([]gin.H, 0, len(keys))
	for i, k := range keys {
		item := gin.H{"id": k.ID, "name": k.Name}
		if i == 0 {
			item["key"] = k.Key
		}
		summaries = append(summaries, item)
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"keys": summaries}})
}

// SaveUpstreamCredential verifies the credential again (server-side, never
// trusting a prior client-side verification), then encrypts and persists it.
func SaveUpstreamCredential(c *gin.Context) {
	var req upstreamCredentialRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	if req.ChannelID <= 0 || !validUpstreamType(req.UpstreamType) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "invalid channel_id or upstream_type"})
		return
	}
	if strings.TrimSpace(req.BaseURL) == "" || strings.TrimSpace(req.Username) == "" || req.Password == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "base_url, username and password are required"})
		return
	}
	if _, err := model.GetChannelById(req.ChannelID, true); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "channel not found"})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	client := service.NewUpstreamClient(req.UpstreamType, req.BaseURL)
	keys, err := client.Verify(ctx, req.Username, req.Password)
	if err != nil {
		if errors.Is(err, service.ErrCloudflareProtected) {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "upstream is protected by cloudflare challenge"})
		} else {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "credential verification failed: " + err.Error()})
		}
		return
	}
	if len(keys) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "no upstream keys available"})
		return
	}

	userEnc, userNonce, err := common.EncryptCredential(req.Username)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	passEnc, passNonce, err := common.EncryptCredential(req.Password)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// Both fields share the same nonce length but use independent nonces; store
	// the password nonce and combine by re-encrypting username under it is not
	// needed: we store nonces in a compact "userNonce|passNonce" form.
	cred := &model.ChannelUpstreamCredential{
		ChannelID:    req.ChannelID,
		UpstreamType: req.UpstreamType,
		BaseURL:      req.BaseURL,
		UsernameEnc:  userEnc,
		PasswordEnc:  passEnc,
		Nonce:        userNonce + "|" + passNonce,
		KeyID:        keys[0].ID,
		RotateHours:  req.RotateHours,
	}
	if err := model.SaveUpsertUpstreamCredential(cred); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"channel_id": req.ChannelID, "rotate_hours": req.RotateHours}})
}

// DeleteUpstreamCredential removes stored credential for a channel.
func DeleteUpstreamCredential(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.Atoi(idStr)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "invalid id"})
		return
	}
	if err := model.DeleteUpstreamCredentialByChannel(id); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// GetUpstreamCredential returns the non-derived, decrypted credential config for
// a channel so the admin form can be pre-filled. Root-only.
func GetUpstreamCredential(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.Atoi(idStr)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "invalid id"})
		return
	}
	cred, err := model.GetUpstreamCredentialByChannel(id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"enabled": false}})
		return
	}
	parts := strings.SplitN(cred.Nonce, "|", 2)
	username := ""
	password := ""
	if len(parts) == 2 {
		if v, derr := common.DecryptCredential(cred.UsernameEnc, parts[0]); derr == nil {
			username = v
		}
		if v, derr := common.DecryptCredential(cred.PasswordEnc, parts[1]); derr == nil {
			password = v
		}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{
		"enabled":        true,
		"channel_id":     cred.ChannelID,
		"upstream_type":  cred.UpstreamType,
		"base_url":       cred.BaseURL,
		"username":       username,
		"password":       password,
		"rotate_hours":   cred.RotateHours,
		"key_id":         cred.KeyID,
		"last_rotate_at": cred.LastRotateAt,
	}})
}
