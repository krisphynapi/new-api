package controller

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

type upstreamAccountRequest struct {
	Name             string `json:"name"`
	UpstreamType     string `json:"upstream_type"`
	BaseURL          string `json:"base_url"`
	AuthType         string `json:"auth_type"`
	Username         string `json:"username"`
	Password         string `json:"password"`
	AccessToken      string `json:"access_token"`
	SessionCookie    string `json:"session_cookie"`
	RefreshToken     string `json:"refresh_token"`
	SessionExpiresAt int64  `json:"session_expires_at"`
	TurnstileToken   string `json:"turnstile_token"`
}

type upstreamLoginConfigRequest struct {
	UpstreamType string `json:"upstream_type"`
	BaseURL      string `json:"base_url"`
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

func normalizeUpstreamAuthType(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case model.UpstreamAuthTypeToken:
		return model.UpstreamAuthTypeToken
	case model.UpstreamAuthTypeCookie:
		return model.UpstreamAuthTypeCookie
	case model.UpstreamAuthTypePassword, "":
		return model.UpstreamAuthTypePassword
	default:
		return ""
	}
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

// upstreamSession returns a ready gateway authenticated with the persisted
// upstream session, refreshing or logging in only when the cached session is
// missing or expired.
func upstreamSession(c *gin.Context, acc *model.UpstreamAccount) (*service.UpstreamGateway, string, error) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	return service.EnsureUpstreamAccountSession(ctx, acc)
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

// CreateUpstreamAccount verifies the credentials (or access token) against
// the upstream, then encrypts and persists the account.
func CreateUpstreamAccount(c *gin.Context) {
	var req upstreamAccountRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	baseURL := normalizeUpstreamBaseURL(req.BaseURL)
	if strings.TrimSpace(baseURL) == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "base_url is required"})
		return
	}
	authType := normalizeUpstreamAuthType(req.AuthType)
	if authType == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "unsupported auth_type"})
		return
	}
	username := strings.TrimSpace(req.Username)
	password := req.Password
	accessToken := strings.TrimSpace(req.AccessToken)
	if authType == model.UpstreamAuthTypeToken {
		if accessToken == "" {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "access_token is required"})
			return
		}
	} else if authType == model.UpstreamAuthTypeCookie {
		if service.NormalizeUpstreamSessionCookie(req.SessionCookie) == "" {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "session_cookie is required"})
			return
		}
	} else if username == "" || password == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "username and password are required"})
		return
	}

	kind := strings.TrimSpace(req.UpstreamType)
	if !validUpstreamAccountType(kind) {
		// Infer the console type from panel fingerprints. When a Turnstile token
		// is supplied, skip credential login probes so turnstile-protected panels
		// are identified purely by their public fingerprint.
		ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
		defer cancel()
		detectUser, detectPass := username, password
		if authType == model.UpstreamAuthTypeToken || authType == model.UpstreamAuthTypeCookie || strings.TrimSpace(req.TurnstileToken) != "" {
			detectUser, detectPass = "", ""
		}
		detected := service.DetectUpstream(ctx, baseURL, detectUser, detectPass)
		if detected.Kind == service.UpstreamKindCustom || detected.Kind == "" {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "unrecognized upstream console; only New API, OneAPI, Sub2API and aggregator consoles are supported"})
			return
		}
		kind = detected.Kind
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	gateway := service.NewUpstreamGateway(kind, baseURL)

	now := time.Now().Unix()
	name := strings.TrimSpace(req.Name)
	acc := &model.UpstreamAccount{
		Name:          name,
		UpstreamType:  kind,
		BaseURL:       baseURL,
		LastCheckedAt: now,
	}

	if authType == model.UpstreamAuthTypeToken || authType == model.UpstreamAuthTypeCookie {
		credential := accessToken
		if authType == model.UpstreamAuthTypeCookie {
			credential = service.UpstreamCookieAuthToken(req.SessionCookie)
		}
		if _, err := gateway.Account(ctx, credential); err != nil {
			label := "access token"
			if authType == model.UpstreamAuthTypeCookie {
				label = "session cookie"
			}
			c.JSON(http.StatusOK, gin.H{"success": false, "message": label + " verification failed: " + err.Error()})
			return
		}
		var err error
		if authType == model.UpstreamAuthTypeCookie {
			err = service.ApplyUpstreamSessionCookie(acc, req.SessionCookie)
		} else {
			err = service.ApplyUpstreamAccessTokenWithSession(acc, accessToken, req.RefreshToken, req.SessionExpiresAt)
		}
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if name == "" {
			acc.Name = upstreamDefaultName(baseURL)
		}
		if err := model.SaveUpsertUpstreamAccount(acc); err != nil {
			common.ApiError(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"id": acc.ID}})
		return
	}

	loginResult, err := gateway.LoginWithOptions(ctx, username, password, service.UpstreamLoginOptions{
		TurnstileToken: strings.TrimSpace(req.TurnstileToken),
	})
	if err != nil {
		if errors.Is(err, service.ErrCloudflareProtected) {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "upstream is protected by cloudflare challenge"})
			return
		}
		c.JSON(http.StatusOK, gin.H{
			"success":            false,
			"message":            "credential verification failed: " + err.Error(),
			"turnstile_required": service.IsUpstreamTurnstileError(err),
		})
		return
	}

	if name == "" {
		name = username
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
	acc.Name = name
	acc.AuthType = model.UpstreamAuthTypePassword
	acc.UsernameEnc = userEnc
	acc.PasswordEnc = passEnc
	acc.Nonce = userNonce + "|" + passNonce
	if err := service.ApplyUpstreamLoginResult(acc, loginResult); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.SaveUpsertUpstreamAccount(acc); err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"id": acc.ID}})
}

func upstreamDefaultName(baseURL string) string {
	u, err := url.Parse(baseURL)
	if err == nil && u.Hostname() != "" {
		return u.Hostname()
	}
	return baseURL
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
	kind := strings.TrimSpace(req.UpstreamType)
	if kind == "" {
		kind = acc.UpstreamType
	}
	if !validUpstreamAccountType(kind) {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "unsupported upstream_type"})
		return
	}

	authType := strings.TrimSpace(req.AuthType)
	if authType == "" {
		switch {
		case strings.TrimSpace(req.AccessToken) != "" && req.Password == "":
			authType = model.UpstreamAuthTypeToken
		case service.NormalizeUpstreamSessionCookie(req.SessionCookie) != "" && req.Password == "":
			authType = model.UpstreamAuthTypeCookie
		case acc.EffectiveUpstreamAuthType() == model.UpstreamAuthTypeToken && req.Password == "":
			authType = model.UpstreamAuthTypeToken
		case acc.EffectiveUpstreamAuthType() == model.UpstreamAuthTypeCookie && req.Password == "":
			authType = model.UpstreamAuthTypeCookie
		default:
			authType = model.UpstreamAuthTypePassword
		}
	}
	authType = normalizeUpstreamAuthType(authType)
	if authType == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "unsupported auth_type"})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	gateway := service.NewUpstreamGateway(kind, baseURL)

	if authType == model.UpstreamAuthTypeToken {
		accessToken := strings.TrimSpace(req.AccessToken)
		if accessToken == "" && acc.EffectiveUpstreamAuthType() == model.UpstreamAuthTypeToken {
			accessToken = service.DecryptUpstreamAccessToken(acc)
		}
		if accessToken == "" {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "access_token is required"})
			return
		}
		if _, err := gateway.Account(ctx, accessToken); err != nil {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "access token verification failed: " + err.Error()})
			return
		}
		refreshToken := strings.TrimSpace(req.RefreshToken)
		sessionExpiresAt := req.SessionExpiresAt
		// Preserve a captured refresh session when the admin only edits the
		// account's name/URL and leaves the stored token unchanged.
		if refreshToken == "" && sessionExpiresAt == 0 &&
			acc.EffectiveUpstreamAuthType() == model.UpstreamAuthTypeToken &&
			accessToken == service.DecryptUpstreamAccessToken(acc) {
			refreshToken = service.DecryptUpstreamRefreshToken(acc)
			sessionExpiresAt = acc.SessionExpiresAt
		}
		if err := service.ApplyUpstreamAccessTokenWithSession(acc, accessToken, refreshToken, sessionExpiresAt); err != nil {
			common.ApiError(c, err)
			return
		}
		acc.BaseURL = baseURL
		acc.UpstreamType = kind
		acc.UsernameEnc = ""
		acc.PasswordEnc = ""
		acc.Nonce = ""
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
		return
	}

	if authType == model.UpstreamAuthTypeCookie {
		cookie := req.SessionCookie
		if strings.TrimSpace(cookie) == "" && acc.EffectiveUpstreamAuthType() == model.UpstreamAuthTypeCookie {
			cookie = service.DecryptUpstreamAccessToken(acc)
		}
		normalizedCookie := service.NormalizeUpstreamSessionCookie(cookie)
		if normalizedCookie == "" {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "session_cookie is required"})
			return
		}
		if _, err := gateway.Account(ctx, service.UpstreamCookieAuthToken(normalizedCookie)); err != nil {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": "session cookie verification failed: " + err.Error()})
			return
		}
		if err := service.ApplyUpstreamSessionCookie(acc, normalizedCookie); err != nil {
			common.ApiError(c, err)
			return
		}
		acc.BaseURL = baseURL
		acc.UpstreamType = kind
		acc.UsernameEnc = ""
		acc.PasswordEnc = ""
		acc.Nonce = ""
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
		return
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

	loginResult, err := gateway.LoginWithOptions(ctx, username, password, service.UpstreamLoginOptions{
		TurnstileToken: strings.TrimSpace(req.TurnstileToken),
	})
	if err != nil {
		c.JSON(http.StatusOK, gin.H{
			"success":            false,
			"message":            "credential verification failed: " + err.Error(),
			"turnstile_required": service.IsUpstreamTurnstileError(err),
		})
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
	acc.AuthType = model.UpstreamAuthTypePassword
	acc.UsernameEnc = userEnc
	acc.PasswordEnc = passEnc
	acc.Nonce = userNonce + "|" + passNonce
	if strings.TrimSpace(req.Name) != "" {
		acc.Name = strings.TrimSpace(req.Name)
	}
	acc.LastCheckedAt = time.Now().Unix()
	acc.LastError = ""
	if err := service.ApplyUpstreamLoginResult(acc, loginResult); err != nil {
		common.ApiError(c, err)
		return
	}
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
	_ = model.DeleteUpstreamAccountMonitorData(id)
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
	authType := acc.EffectiveUpstreamAuthType()
	accessToken := ""
	sessionCookie := ""
	if authType == model.UpstreamAuthTypeToken {
		accessToken = service.DecryptUpstreamAccessToken(acc)
	} else if authType == model.UpstreamAuthTypeCookie {
		sessionCookie = service.DecryptUpstreamAccessToken(acc)
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{
		"id":              acc.ID,
		"name":            acc.Name,
		"upstream_type":   acc.UpstreamType,
		"base_url":        baseURL,
		"auth_type":       authType,
		"username":        username,
		"password":        password,
		"access_token":    accessToken,
		"session_cookie":  sessionCookie,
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
	updates := map[string]any{}
	if profile != nil {
		unit := profile.QuotaUnit
		if unit <= 0 {
			unit = 500000
		}
		if v, ok := numericFloat(profile.Quota); ok {
			updates["quota"] = v
			updates["quota_usd"] = v / unit
		}
		if v, ok := numericFloat(profile.Balance); ok {
			updates["balance"] = v
		}
		if v, ok := numericFloat(profile.UsedQuota); ok {
			updates["used_quota"] = v
			updates["used_quota_usd"] = v / unit
		}
		if v, ok := numericInt64(profile.RequestCount); ok {
			updates["request_count"] = v
		}
		if len(updates) > 0 {
			_ = model.UpsertUpstreamAccountStat(acc.ID, updates)
		}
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
	if _, syncErr := service.SyncUpstreamModelCatalog(acc.ID, pricing); syncErr != nil {
		common.SysError("sync upstream model catalog failed: " + syncErr.Error())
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
	if period == "today" && usage != nil {
		updates := map[string]any{}
		unit := usage.QuotaUnit
		if unit <= 0 {
			unit = 500000
		}
		if v, ok := numericFloat(usage.Quota); ok {
			updates["usage_quota"] = v
			updates["usage_quota_usd"] = v / unit
		} else if v, ok := numericFloat(usage.Cost); ok {
			updates["usage_quota"] = v
			updates["usage_quota_usd"] = v / unit
		}
		if v, ok := numericInt64(usage.RequestCount); ok {
			updates["usage_requests"] = v
		}
		if len(updates) > 0 {
			_ = model.UpsertUpstreamAccountStat(acc.ID, updates)
		}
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

// GetUpstreamModelChanges returns recorded model additions/removals and
// per-group price changes for one upstream account.
func GetUpstreamModelChanges(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	q := model.UpstreamModelEventQuery{
		AccountID: acc.ID,
		EventType: strings.TrimSpace(c.Query("event_type")),
	}
	if v, err := strconv.Atoi(c.DefaultQuery("page", "1")); err == nil {
		q.Page = v
	}
	if v, err := strconv.Atoi(c.DefaultQuery("page_size", "20")); err == nil {
		q.PageSize = v
	}
	days := 0
	if v, err := strconv.Atoi(c.DefaultQuery("days", "30")); err == nil && v > 0 {
		days = v
		q.Days = v
	}
	items, total, err := model.ListUpstreamModelEvents(q)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	counts, err := model.CountUpstreamModelEvents(acc.ID, days)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page := q.Page
	if page <= 0 {
		page = 1
	}
	pageSize := q.PageSize
	if pageSize <= 0 {
		pageSize = 20
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{
		"items": items, "total": total, "page": page, "page_size": pageSize, "counts": counts,
	}})
}

// CheckUpstreamModelChanges forces an immediate catalogue sync and returns
// any changes discovered during this check.
func CheckUpstreamModelChanges(c *gin.Context) {
	acc, ok := loadUpstreamAccountParam(c)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 60*time.Second)
	defer cancel()
	result, err := service.SyncUpstreamAccountCatalog(ctx, acc)
	if err != nil {
		proxyUpstreamError(c, acc, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

// SyncAllUpstreamAccounts triggers one immediate sync for every account.
func SyncAllUpstreamAccounts(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 3*time.Minute)
	defer cancel()
	results := service.SyncAllUpstreamAccounts(ctx)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": results})
}

// GetUpstreamDashboard returns aggregate statistics and recent model changes
// used by the upstream accounts overview page.
func GetUpstreamDashboard(c *gin.Context) {
	accounts, err := model.ListUpstreamAccounts()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	stats, _ := model.ListUpstreamAccountStats()
	statByAccount := map[int]*model.UpstreamAccountStat{}
	totalQuota, totalBalance, totalUsed, totalUsage := 0.0, 0.0, 0.0, 0.0
	totalQuotaUSD, totalUsedUSD, totalUsageUSD := 0.0, 0.0, 0.0
	var totalRequests, totalUsageRequests int64
	var modelsCount int
	for _, stat := range stats {
		statByAccount[stat.AccountID] = stat
		totalQuota += stat.Quota
		totalBalance += stat.Balance
		totalUsed += stat.UsedQuota
		totalUsage += stat.UsageQuota
		totalQuotaUSD += stat.QuotaUSD
		totalUsedUSD += stat.UsedQuotaUSD
		totalUsageUSD += stat.UsageQuotaUSD
		totalRequests += stat.RequestCount
		totalUsageRequests += stat.UsageRequests
		modelsCount += stat.ModelsCount
	}
	connected, issues := 0, 0
	for _, acc := range accounts {
		if acc.LastError != "" {
			issues++
		} else if acc.LastCheckedAt > 0 {
			connected++
		}
	}
	counts, _ := model.CountUpstreamModelEvents(0, 7)
	recent, _, _ := model.ListUpstreamModelEvents(model.UpstreamModelEventQuery{Page: 1, PageSize: 12})
	accountStats := make([]gin.H, 0, len(accounts))
	for _, acc := range accounts {
		stat := statByAccount[acc.ID]
		item := gin.H{
			"account_id": acc.ID, "name": acc.Name, "upstream_type": acc.UpstreamType,
			"last_checked_at": acc.LastCheckedAt, "last_error": acc.LastError,
		}
		if stat != nil {
			item["quota"] = stat.Quota
			item["balance"] = stat.Balance
			item["used_quota"] = stat.UsedQuota
			item["quota_usd"] = stat.QuotaUSD
			item["used_quota_usd"] = stat.UsedQuotaUSD
			item["usage_quota_usd"] = stat.UsageQuotaUSD
			item["request_count"] = stat.RequestCount
			item["usage_quota"] = stat.UsageQuota
			item["usage_requests"] = stat.UsageRequests
			item["models_count"] = stat.ModelsCount
			item["last_synced_at"] = stat.LastSyncedAt
		}
		accountStats = append(accountStats, item)
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{
		"accounts_total":        len(accounts),
		"connected_count":       connected,
		"issue_count":           issues,
		"quota_total":           totalQuota,
		"balance_total":         totalBalance,
		"used_quota_total":      totalUsed,
		"usage_quota_total":     totalUsage,
		"quota_usd_total":       totalQuotaUSD,
		"used_quota_usd_total":  totalUsedUSD,
		"usage_quota_usd_total": totalUsageUSD,
		"request_count_total":   totalRequests,
		"usage_request_total":   totalUsageRequests,
		"models_tracked":        modelsCount,
		"changes_7d":            counts,
		"recent_events":         recent,
		"accounts":              accountStats,
	}})
}

func numericFloat(v any) (float64, bool) {
	switch x := v.(type) {
	case nil:
		return 0, false
	case float64:
		return x, true
	case float32:
		return float64(x), true
	case int:
		return float64(x), true
	case int64:
		return float64(x), true
	case json.Number:
		f, err := x.Float64()
		return f, err == nil
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		return f, err == nil
	default:
		return 0, false
	}
}

func numericInt64(v any) (int64, bool) {
	if f, ok := numericFloat(v); ok {
		return int64(f), true
	}
	if n, ok := v.(json.Number); ok {
		i, err := n.Int64()
		return i, err == nil
	}
	if s, ok := v.(string); ok {
		i, err := strconv.ParseInt(strings.TrimSpace(s), 10, 64)
		return i, err == nil
	}
	return 0, false
}

// GetUpstreamLoginConfig probes an upstream's public login settings so the
// admin dialog can render the Turnstile widget when the site requires it.
func GetUpstreamLoginConfig(c *gin.Context) {
	var req upstreamLoginConfigRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	baseURL := normalizeUpstreamBaseURL(req.BaseURL)
	if baseURL == "" {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": "base_url is required"})
		return
	}
	kind := strings.TrimSpace(req.UpstreamType)
	if kind != "" && !validUpstreamAccountType(kind) {
		kind = ""
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
	defer cancel()
	cfg := service.DetectUpstreamLoginConfig(ctx, baseURL, kind)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": cfg})
}
