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

type upstreamAccountRequest struct {
	Name         string `json:"name"`
	UpstreamType string `json:"upstream_type"`
	BaseURL      string `json:"base_url"`
	Username     string `json:"username"`
	Password     string `json:"password"`
}

type upstreamKeyCreateRequest struct {
	Name          string   `json:"name"`
	GroupID       any      `json:"group_id"`
	IPWhitelist   []string `json:"ip_whitelist"`
	IPBlacklist   []string `json:"ip_blacklist"`
	Quota         any      `json:"quota"`
	ExpiresAt     any      `json:"expires_at"`
	ExpiresInDays any      `json:"expires_in_days"`
	RateLimit5H   any      `json:"rate_limit_5h"`
	RateLimit1D   any      `json:"rate_limit_1d"`
	RateLimit7D   any      `json:"rate_limit_7d"`
	ModelLimits   string   `json:"model_limits"`
	Unlimited     bool     `json:"unlimited_quota"`
	CustomKey     string   `json:"custom_key"`
}

type upstreamKeyUpdateRequest struct {
	Name        *string   `json:"name"`
	GroupID     *any      `json:"group_id"`
	Status      *string   `json:"status"`
	IPWhitelist *[]string `json:"ip_whitelist"`
	IPBlacklist *[]string `json:"ip_blacklist"`
	Quota       *any      `json:"quota"`
	ExpiresAt   *any      `json:"expires_at"`
	ModelLimits *string   `json:"model_limits"`
	RateLimit5H *any      `json:"rate_limit_5h"`
	RateLimit1D *any      `json:"rate_limit_1d"`
	RateLimit7D *any      `json:"rate_limit_7d"`
}

type upstreamPasswordRequest struct {
	OldPassword string `json:"old_password"`
	NewPassword string `json:"new_password"`
}

func validUpstreamAccountType(t string) bool {
	return t == service.UpstreamKindNewAPI || t == service.UpstreamKindOneAPI || t == service.UpstreamKindSub2API || t == service.UpstreamKindAggregator
}

func normalizeUpstreamBaseURL(raw string) string {
	u := strings.TrimSpace(raw)
	if u == "" {
		return u
	}
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		u = "https://" + u
	}
	return strings.TrimRight(u, "/")
}

func decryptUpstreamAccount(acc *model.UpstreamAccount) (string, string, string) {
	parts := strings.SplitN(acc.Nonce, "|", 2)
	username, password := "", ""
	if len(parts) == 2 {
		if v, err := common.DecryptCredential(acc.UsernameEnc, parts[0]); err == nil {
			username = v
		}
		if v, err := common.DecryptCredential(acc.PasswordEnc, parts[1]); err == nil {
			password = v
		}
	}
	return username, password, acc.BaseURL
}

// upstreamSession logs into the stored upstream account and returns a ready
// gateway plus its session token.
func upstreamSession(c *gin.Context, acc *model.UpstreamAccount) (*service.UpstreamGateway, string, error) {
	username, password, baseURL := decryptUpstreamAccount(acc)
	if username == "" || password == "" || baseURL == "" {
		return nil, "", errors.New("stored upstream credential is invalid")
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	gateway := service.NewUpstreamGateway(acc.UpstreamType, baseURL)
	token, err := gateway.Login(ctx, username, password)
	if err != nil {
		return nil, "", err
	}
	return gateway, token, nil
}

// ListUpstreamAccounts returns all managed upstream accounts.
func ListUpstreamAccounts(c *gin.Context) {
	items, err := model.ListUpstreamAccounts()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": items})
}

// CreateUpstreamAccount verifies the credentials against the upstream, then
// encrypts and persists the account.
func CreateUpstreamAccount(c *gin.Context) {
	var req upstreamAccountRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	baseURL := normalizeUpstreamBaseURL(req.BaseURL)
	if strings.TrimSpace(baseURL) == "" || strings.TrimSpace(req.Username) == "" || req.Password == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "base_url, username and password are required"})
		return
	}

	kind := strings.TrimSpace(req.UpstreamType)
	if !validUpstreamAccountType(kind) {
		// Infer the console type from the panel fingerprints.
		ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
		defer cancel()
		detected := service.DetectUpstream(ctx, baseURL, req.Username, req.Password)
		if detected.Kind == service.UpstreamKindCustom || detected.Kind == "" {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "unrecognized upstream console; only New API, OneAPI, Sub2API and aggregator consoles are supported"})
			return
		}
		kind = detected.Kind
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	gateway := service.NewUpstreamGateway(kind, baseURL)
	token, err := gateway.Login(ctx, req.Username, req.Password)
	if err != nil {
		if errors.Is(err, service.ErrCloudflareProtected) {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "upstream is protected by cloudflare challenge"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "credential verification failed: " + err.Error()})
		return
	}
	_ = token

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
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = req.Username
	}
	now := time.Now().Unix()
	acc := &model.UpstreamAccount{
		Name:          name,
		UpstreamType:  kind,
		BaseURL:       baseURL,
		UsernameEnc:   userEnc,
		PasswordEnc:   passEnc,
		Nonce:         userNonce + "|" + passNonce,
		LastCheckedAt: now,
	}
	if err := model.SaveUpsertUpstreamAccount(acc); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"id": acc.ID}})
}

// UpdateUpstreamAccount refreshes the stored name, URL and/or credentials.
func UpdateUpstreamAccount(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "invalid id"})
		return
	}
	acc, err := model.GetUpstreamAccountByID(id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "account not found"})
		return
	}
	var req upstreamAccountRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}

	baseURL := normalizeUpstreamBaseURL(req.BaseURL)
	if baseURL == "" {
		baseURL = acc.BaseURL
	}
	username := strings.TrimSpace(req.Username)
	if username == "" {
		oldUser, _, _ := decryptUpstreamAccount(acc)
		username = oldUser
	}
	password := req.Password
	if password == "" {
		_, oldPass, _ := decryptUpstreamAccount(acc)
		password = oldPass
	}
	if username == "" || password == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "username and password are required"})
		return
	}

	kind := strings.TrimSpace(req.UpstreamType)
	if kind == "" {
		kind = acc.UpstreamType
	}
	if !validUpstreamAccountType(kind) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "unsupported upstream_type"})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	gateway := service.NewUpstreamGateway(kind, baseURL)
	if _, err := gateway.Login(ctx, username, password); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "credential verification failed: " + err.Error()})
		return
	}

	userEnc, userNonce, err := common.EncryptCredential(username)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	passEnc, passNonce, err := common.EncryptCredential(password)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	acc.BaseURL = baseURL
	acc.UpstreamType = kind
	acc.UsernameEnc = userEnc
	acc.PasswordEnc = passEnc
	acc.Nonce = userNonce + "|" + passNonce
	if strings.TrimSpace(req.Name) != "" {
		acc.Name = strings.TrimSpace(req.Name)
	}
	acc.LastCheckedAt = time.Now().Unix()
	acc.LastError = ""
	if err := model.SaveUpsertUpstreamAccount(acc); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// DeleteUpstreamAccount removes a managed upstream account.
func DeleteUpstreamAccount(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "invalid id"})
		return
	}
	if err := model.DeleteUpstreamAccountByID(id); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// GetUpstreamAccount returns the decrypted stored credential for the admin form.
func GetUpstreamAccount(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "invalid id"})
		return
	}
	acc, err := model.GetUpstreamAccountByID(id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "account not found"})
		return
	}
	username, password, baseURL := decryptUpstreamAccount(acc)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{
		"id":              acc.ID,
		"name":            acc.Name,
		"upstream_type":   acc.UpstreamType,
		"base_url":        baseURL,
		"username":        username,
		"password":        password,
		"last_checked_at": acc.LastCheckedAt,
		"last_error":      acc.LastError,
	}})
}

// loadUpstreamAccountParam resolves the :id account for the proxy handlers.
func loadUpstreamAccountParam(c *gin.Context) (*model.UpstreamAccount, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "invalid id"})
		return nil, false
	}
	acc, err := model.GetUpstreamAccountByID(id)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "account not found"})
		return nil, false
	}
	return acc, true
}

// GetUpstreamProfile proxies the upstream account profile.
func GetUpstreamProfile(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	profile, err := gateway.Account(ctx, token)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": profile})
}

// ListUpstreamKeys proxies the upstream key list.
func ListUpstreamKeys(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	keys, err := gateway.ListKeys(ctx, token)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": keys})
}

// CreateUpstreamKey proxies key creation to the upstream console.
func CreateUpstreamKey(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	var req upstreamKeyCreateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	if strings.TrimSpace(req.Name) == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "key name is required"})
		return
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	spec := service.KeySpec{
		Name:          req.Name,
		GroupID:       req.GroupID,
		IPWhitelist:   req.IPWhitelist,
		IPBlacklist:   req.IPBlacklist,
		Quota:         req.Quota,
		ExpiresAt:     req.ExpiresAt,
		ExpiresInDays: req.ExpiresInDays,
		RateLimit5H:   req.RateLimit5H,
		RateLimit1D:   req.RateLimit1D,
		RateLimit7D:   req.RateLimit7D,
		ModelLimits:   req.ModelLimits,
		Unlimited:     req.Unlimited,
		CustomKey:     req.CustomKey,
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	key, err := gateway.CreateKey(ctx, token, spec)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": key})
}

// UpdateUpstreamKey proxies key edits to the upstream console.
func UpdateUpstreamKey(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	keyID := c.Param("keyId")
	if strings.TrimSpace(keyID) == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "invalid key id"})
		return
	}
	var req upstreamKeyUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	patch := service.KeyPatch{
		Name:        req.Name,
		GroupID:     req.GroupID,
		Status:      req.Status,
		IPWhitelist: req.IPWhitelist,
		IPBlacklist: req.IPBlacklist,
		Quota:       req.Quota,
		ExpiresAt:   req.ExpiresAt,
		ModelLimits: req.ModelLimits,
		RateLimit5H: req.RateLimit5H,
		RateLimit1D: req.RateLimit1D,
		RateLimit7D: req.RateLimit7D,
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	key, err := gateway.UpdateKey(ctx, token, keyID, patch)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": key})
}

// DeleteUpstreamKey proxies key deletion to the upstream console.
func DeleteUpstreamKey(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	keyID := c.Param("keyId")
	if strings.TrimSpace(keyID) == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "invalid key id"})
		return
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	if err := gateway.DeleteKey(ctx, token, keyID); err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// GetUpstreamGroups proxies upstream groups and multipliers.
func GetUpstreamGroups(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	groups, err := gateway.Groups(ctx, token)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": groups})
}

// GetUpstreamModels proxies upstream model pricing and group multipliers.
func GetUpstreamModels(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 45*time.Second)
	defer cancel()
	pricing, err := gateway.Pricing(ctx, token)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": pricing})
}

// GetUpstreamUsage proxies upstream usage statistics for a period.
func GetUpstreamUsage(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	period := strings.TrimSpace(c.DefaultQuery("period", "today"))
	usage, err := gateway.UsageSummary(ctx, token, period)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": usage})
}

// GetUpstreamLogs proxies a filtered page of upstream usage records.
func GetUpstreamLogs(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	query := service.UpstreamLogQuery{
		ModelName: strings.TrimSpace(c.Query("model_name")),
		TokenName: strings.TrimSpace(c.Query("token_name")),
		Group:     strings.TrimSpace(c.Query("group")),
		Type:      strings.TrimSpace(c.Query("type")),
		Period:    strings.TrimSpace(c.Query("period")),
		APIKeyID:  strings.TrimSpace(c.Query("api_key_id")),
	}
	if v, err := strconv.Atoi(c.DefaultQuery("page", "1")); err == nil {
		query.Page = v
	}
	if v, err := strconv.Atoi(c.DefaultQuery("page_size", "20")); err == nil {
		query.PageSize = v
	}
	if v, err := strconv.ParseInt(c.Query("start_timestamp"), 10, 64); err == nil {
		query.StartTimestamp = v
	}
	if v, err := strconv.ParseInt(c.Query("end_timestamp"), 10, 64); err == nil {
		query.EndTimestamp = v
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	page, err := gateway.Logs(ctx, token, query)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": page})
}

// ChangeUpstreamPassword updates the password on the upstream console and
// re-encrypts the stored copy.
func ChangeUpstreamPassword(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	var req upstreamPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	if strings.TrimSpace(req.NewPassword) == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "new password is required"})
		return
	}
	gateway, token, err := upstreamSession(c, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	if err := gateway.ChangePassword(ctx, token, req.OldPassword, req.NewPassword); err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	passEnc, passNonce, err := common.EncryptCredential(req.NewPassword)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// Keep the existing username nonce, swap the password nonce.
	parts := strings.SplitN(acc.Nonce, "|", 2)
	userNonce := ""
	if len(parts) == 2 {
		userNonce = parts[0]
	}
	acc.PasswordEnc = passEnc
	acc.Nonce = userNonce + "|" + passNonce
	acc.LastCheckedAt = time.Now().Unix()
	acc.LastError = ""
	if err := model.SaveUpsertUpstreamAccount(acc); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// proxyUpstreamError records the last error and returns a normalized failure.
func proxyUpstreamError(c *gin.Context, acc *model.UpstreamAccount, err error) {
	if acc != nil {
		acc.LastError = err.Error()
		_ = model.SaveUpsertUpstreamAccount(acc)
	}
	if errors.Is(err, service.ErrUpstreamUnsupported) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "this upstream console does not support this operation"})
		return
	}
	if errors.Is(err, service.ErrCloudflareProtected) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "upstream is protected by cloudflare challenge"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
}
