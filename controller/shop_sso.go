package controller

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"gorm.io/gorm"
)

const (
	shopSSOClientIDEnv     = "SHOP_SSO_CLIENT_ID"
	shopSSOClientSecret    = "SHOP_SSO_CLIENT_SECRET"
	shopSSOCallbackURLEnv  = "SHOP_SSO_CALLBACK_URL"
	shopSSODefaultID       = "krisphyn-shop"
	shopSSODefaultCallback = "https://shop.krisphyn.cc/user/krisphynSso/callback"
	shopSSOCodeTTL         = 90 * time.Second
	shopSSOCodeRedisPrefix = "shop_sso:code:"
)

var (
	shopSSOStatePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)
	shopSSOMemoryMu     sync.Mutex
	shopSSOMemoryCodes  = map[string]shopSSOCodePayload{}
)

type shopSSOCodePayload struct {
	UserID    int   `json:"user_id"`
	ExpiresAt int64 `json:"expires_at"`
}

type shopSSOProfile struct {
	ID           int    `json:"id"`
	Username     string `json:"username"`
	DisplayName  string `json:"display_name"`
	Email        string `json:"email"`
	Avatar       string `json:"avatar"`
	Role         int    `json:"role"`
	BalanceCents int64  `json:"balance_cents"`
}

type shopSSOExchangeRequest struct {
	Code         string `json:"code" form:"code"`
	ClientID     string `json:"client_id" form:"client_id"`
	ClientSecret string `json:"client_secret" form:"client_secret"`
}

func shopSSOConfig() (clientID string, secret string, callbackURL string) {
	clientID = strings.TrimSpace(os.Getenv(shopSSOClientIDEnv))
	if clientID == "" {
		clientID = shopSSODefaultID
	}
	secret = strings.TrimSpace(os.Getenv(shopSSOClientSecret))
	callbackURL = strings.TrimRight(strings.TrimSpace(os.Getenv(shopSSOCallbackURLEnv)), "/")
	if callbackURL == "" {
		callbackURL = shopSSODefaultCallback
	}
	return clientID, secret, callbackURL
}

func shopSSORequestOrigin(c *gin.Context) string {
	scheme := strings.TrimSpace(c.GetHeader("X-Forwarded-Proto"))
	if scheme == "" {
		if c.Request.TLS != nil {
			scheme = "https"
		} else {
			scheme = "http"
		}
	}
	if i := strings.IndexByte(scheme, ','); i >= 0 {
		scheme = strings.TrimSpace(scheme[:i])
	}
	host := strings.TrimSpace(c.GetHeader("X-Forwarded-Host"))
	if host == "" {
		host = c.Request.Host
	}
	if i := strings.IndexByte(host, ','); i >= 0 {
		host = strings.TrimSpace(host[:i])
	}
	return scheme + "://" + host
}

func shopSSOConfigError(c *gin.Context) {
	c.JSON(http.StatusServiceUnavailable, gin.H{
		"success": false,
		"message": "shop sso is not configured",
	})
}

// ShopSSOStart starts the New API -> shop single sign-on redirect. It is a
// read-only browser navigation: the existing refresh cookie is validated
// without rotating it, then a single-use code is issued to the allowlisted
// callback URL.
func ShopSSOStart(c *gin.Context) {
	clientID, secret, callbackURL := shopSSOConfig()
	if secret == "" {
		shopSSOConfigError(c)
		return
	}
	_ = clientID

	redirectURI := strings.TrimRight(strings.TrimSpace(c.Query("redirect_uri")), "/")
	if redirectURI == "" {
		redirectURI = callbackURL
	}
	if subtle.ConstantTimeCompare([]byte(redirectURI), []byte(callbackURL)) != 1 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid redirect_uri"})
		return
	}
	state := strings.TrimSpace(c.Query("state"))
	if !shopSSOStatePattern.MatchString(state) {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid state"})
		return
	}

	rawRefreshToken, err := c.Cookie(service.RefreshCookieName)
	if err != nil || rawRefreshToken == "" {
		shopSSORedirectToSignIn(c, redirectURI, state)
		return
	}
	user, err := service.ValidateLoginPageSession(rawRefreshToken)
	if err != nil || user == nil {
		shopSSORedirectToSignIn(c, redirectURI, state)
		return
	}
	if user.Status != common.UserStatusEnabled {
		shopSSORedirectToSignIn(c, redirectURI, state)
		return
	}

	code, err := issueShopSSOCode(user.Id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "failed to issue sso code"})
		return
	}
	callback, err := url.Parse(redirectURI)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "invalid callback"})
		return
	}
	q := callback.Query()
	q.Set("code", code)
	q.Set("state", state)
	callback.RawQuery = q.Encode()
	c.Header("Cache-Control", "no-store")
	c.Redirect(http.StatusFound, callback.String())
}

func shopSSORedirectToSignIn(c *gin.Context, redirectURI, state string) {
	startPath := "/api/user/auth/shop-sso/start?" + url.Values{
		"redirect_uri": {redirectURI},
		"state":        {state},
	}.Encode()
	target := shopSSORequestOrigin(c) + "/sign-in?redirect=" + url.QueryEscape(startPath)
	c.Header("Cache-Control", "no-store")
	c.Redirect(http.StatusFound, target)
}

func shopSSOCodeKey(code string) (string, string) {
	sum := sha256.Sum256([]byte(code))
	hash := hex.EncodeToString(sum[:])
	return shopSSOCodeRedisPrefix + hash, hash
}

func issueShopSSOCode(userID int) (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	code := base64.RawURLEncoding.EncodeToString(raw)
	now := time.Now()
	payload := shopSSOCodePayload{UserID: userID, ExpiresAt: now.Add(shopSSOCodeTTL).Unix()}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	key, hash := shopSSOCodeKey(code)
	if common.RedisEnabled && common.RDB != nil {
		if err := common.RDB.Set(context.Background(), key, encoded, shopSSOCodeTTL).Err(); err == nil {
			return code, nil
		}
	}
	// Redis is optional in local development. Keep a single-process fallback so
	// the SSO flow still works in tests and small deployments.
	shopSSOMemoryMu.Lock()
	defer shopSSOMemoryMu.Unlock()
	shopSSOMemoryCodes[hash] = payload
	return code, nil
}

func consumeShopSSOCode(code string) (int, bool) {
	if code == "" {
		return 0, false
	}
	key, hash := shopSSOCodeKey(code)
	now := time.Now().Unix()
	if common.RedisEnabled && common.RDB != nil {
		value, err := common.RDB.GetDel(context.Background(), key).Result()
		if err == nil {
			var payload shopSSOCodePayload
			if json.Unmarshal([]byte(value), &payload) == nil && payload.UserID > 0 && payload.ExpiresAt > now {
				return payload.UserID, true
			}
			return 0, false
		}
		if err != nil && !errors.Is(err, redis.Nil) {
			common.SysLog("shop sso redis getdel failed: " + err.Error())
		}
	}
	shopSSOMemoryMu.Lock()
	defer shopSSOMemoryMu.Unlock()
	payload, ok := shopSSOMemoryCodes[hash]
	if !ok {
		return 0, false
	}
	delete(shopSSOMemoryCodes, hash)
	if payload.UserID <= 0 || payload.ExpiresAt <= now {
		return 0, false
	}
	return payload.UserID, true
}

func shopSSOProfileFromUser(user *model.User) shopSSOProfile {
	displayName := strings.TrimSpace(user.DisplayName)
	if displayName == "" {
		displayName = user.Username
	}
	return shopSSOProfile{
		ID:           user.Id,
		Username:     user.Username,
		DisplayName:  displayName,
		Email:        user.Email,
		Avatar:       user.Avatar,
		Role:         user.Role,
		BalanceCents: model.ShopWalletBalanceCents(int64(user.Quota)),
	}
}

// ShopSSOExchange is the server-to-server endpoint used by the shop to trade a
// single-use code for the signed-in user's public identity. The code is
// consumed atomically, so replaying it always fails.
func ShopSSOExchange(c *gin.Context) {
	clientID, secret, _ := shopSSOConfig()
	if secret == "" {
		shopSSOConfigError(c)
		return
	}
	var req shopSSOExchangeRequest
	if err := c.ShouldBind(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid request"})
		return
	}
	if subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.ClientID)), []byte(clientID)) != 1 ||
		subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.ClientSecret)), []byte(secret)) != 1 {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "invalid client credentials"})
		return
	}
	userID, ok := consumeShopSSOCode(strings.TrimSpace(req.Code))
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "invalid or expired code"})
		return
	}
	user, err := model.GetSelfUserById(userID)
	if err != nil || user == nil || user.Status != common.UserStatusEnabled {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "user unavailable"})
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    shopSSOProfileFromUser(user),
	})
}

type shopSSOWalletRequest struct {
	ClientID     string `json:"client_id" form:"client_id"`
	ClientSecret string `json:"client_secret" form:"client_secret"`
	ExternalUID  int    `json:"external_uid" form:"external_uid"`
	DeltaCents   int64  `json:"delta_cents" form:"delta_cents"`
	Reference    string `json:"reference" form:"reference"`
}

// ShopSSOWalletAdjust is the server-to-server endpoint that lets the shop keep
// its local member balance in sync with the shared New API wallet. Positive
// delta_cents credits the wallet, negative debits it, zero reads the balance.
// Non-zero adjustments require a unique reference for idempotent retries.
func ShopSSOWalletAdjust(c *gin.Context) {
	clientID, secret, _ := shopSSOConfig()
	if secret == "" {
		shopSSOConfigError(c)
		return
	}
	var req shopSSOWalletRequest
	if err := c.ShouldBind(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid request"})
		return
	}
	if subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.ClientID)), []byte(clientID)) != 1 ||
		subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.ClientSecret)), []byte(secret)) != 1 {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "invalid client credentials"})
		return
	}
	if req.ExternalUID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid external_uid"})
		return
	}
	balance, err := model.AdjustShopWallet(req.ExternalUID, req.DeltaCents, req.Reference)
	if err != nil {
		switch {
		case errors.Is(err, model.ErrShopWalletInsufficient):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "insufficient balance"})
		case errors.Is(err, model.ErrShopWalletInvalid),
			errors.Is(err, model.ErrShopWalletConflict),
			errors.Is(err, gorm.ErrRecordNotFound):
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid wallet adjustment"})
		default:
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "failed to adjust wallet"})
		}
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"balance_cents": balance,
		},
	})
}

const (
	shopSSOPasswordMaxAttempts = 30
	shopSSOPasswordWindow      = 5 * time.Minute
)

type shopSSOPasswordThrottleEntry struct {
	Count   int
	ResetAt time.Time
}

var (
	shopSSOPasswordThrottleMu sync.Mutex
	shopSSOPasswordThrottle   = map[string]shopSSOPasswordThrottleEntry{}
)

type shopSSOPasswordLoginRequest struct {
	ClientID     string `json:"client_id" form:"client_id"`
	ClientSecret string `json:"client_secret" form:"client_secret"`
	Username     string `json:"username" form:"username"`
	Password     string `json:"password" form:"password"`
}

func shopSSOPasswordKey(identifier string) string {
	sum := sha256.Sum256([]byte(strings.ToLower(strings.TrimSpace(identifier))))
	return hex.EncodeToString(sum[:])
}

// shopSSOPasswordThrottleAllow is a process-local backstop for the server-to-
// server password check. The shop already throttles per client IP + account;
// this additionally caps attempts per account even if the shop's IP rotates.
func shopSSOPasswordThrottleAllow(identifier string) bool {
	key := shopSSOPasswordKey(identifier)
	now := time.Now()
	shopSSOPasswordThrottleMu.Lock()
	defer shopSSOPasswordThrottleMu.Unlock()
	entry, ok := shopSSOPasswordThrottle[key]
	if !ok || !now.Before(entry.ResetAt) {
		entry = shopSSOPasswordThrottleEntry{ResetAt: now.Add(shopSSOPasswordWindow)}
	}
	if entry.Count >= shopSSOPasswordMaxAttempts {
		shopSSOPasswordThrottle[key] = entry
		return false
	}
	entry.Count++
	shopSSOPasswordThrottle[key] = entry
	if len(shopSSOPasswordThrottle) > 4096 {
		for k, v := range shopSSOPasswordThrottle {
			if !now.Before(v.ResetAt) {
				delete(shopSSOPasswordThrottle, k)
			}
		}
	}
	return true
}

func shopSSOPasswordThrottleReset(identifier string) {
	key := shopSSOPasswordKey(identifier)
	shopSSOPasswordThrottleMu.Lock()
	delete(shopSSOPasswordThrottle, key)
	shopSSOPasswordThrottleMu.Unlock()
}

func shopSSOPasswordError(c *gin.Context, status int, code, message string) {
	c.Header("Cache-Control", "no-store")
	c.JSON(status, gin.H{
		"success": false,
		"code":    code,
		"message": message,
	})
}

// ShopSSOPasswordLogin is the server-to-server password check used by the
// shop's password form. It lets a Krisphyn account sign in to the shop with
// the same username/email and password as the main site. Accounts with 2FA or
// a passkey are sent through the browser SSO flow instead, so the second
// factor is never bypassed. The endpoint never returns password hashes or any
// credential material.
func ShopSSOPasswordLogin(c *gin.Context) {
	clientID, secret, _ := shopSSOConfig()
	if secret == "" {
		shopSSOConfigError(c)
		return
	}
	var req shopSSOPasswordLoginRequest
	if err := c.ShouldBind(&req); err != nil {
		shopSSOPasswordError(c, http.StatusBadRequest, "invalid_request", "invalid request")
		return
	}
	if subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.ClientID)), []byte(clientID)) != 1 ||
		subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.ClientSecret)), []byte(secret)) != 1 {
		shopSSOPasswordError(c, http.StatusUnauthorized, "invalid_client", "invalid client credentials")
		return
	}
	identifier := strings.TrimSpace(req.Username)
	password := req.Password
	if identifier == "" || password == "" {
		shopSSOPasswordError(c, http.StatusOK, "invalid_credentials", "账号或密码错误")
		return
	}
	if !common.PasswordLoginEnabled {
		shopSSOPasswordError(c, http.StatusOK, "sso_required", "主站已关闭密码登录，请使用 Krisphyn 账号登录")
		return
	}
	if !shopSSOPasswordThrottleAllow(identifier) {
		shopSSOPasswordError(c, http.StatusTooManyRequests, "rate_limited", "登录尝试过于频繁，请稍后再试")
		return
	}

	user := model.User{Username: identifier, Password: password}
	if err := user.ValidateAndFill(); err != nil {
		switch {
		case errors.Is(err, model.ErrDatabase):
			common.SysLog(common.LogText("shop password login database error: %v", err))
			shopSSOPasswordError(c, http.StatusInternalServerError, "server_error", "登录服务暂时不可用，请稍后再试")
		default:
			shopSSOPasswordError(c, http.StatusOK, "invalid_credentials", "账号或密码错误")
		}
		return
	}
	state, err := model.GetUserVerificationState(user.Id)
	if err != nil {
		common.SysLog(common.LogText("shop password login verification state error: %v", err))
		shopSSOPasswordError(c, http.StatusInternalServerError, "server_error", "登录服务暂时不可用，请稍后再试")
		return
	}
	if state.Status != common.UserStatusEnabled {
		shopSSOPasswordError(c, http.StatusOK, "invalid_credentials", "账号或密码错误")
		return
	}
	if state.HasTwoFA || state.HasPasskey {
		shopSSOPasswordError(c, http.StatusOK, "sso_required", "该账号启用了两步验证或通行密钥，请使用 Krisphyn 账号登录完成验证")
		return
	}
	fresh, err := model.GetSelfUserById(user.Id)
	if err != nil || fresh == nil || fresh.Status != common.UserStatusEnabled {
		shopSSOPasswordError(c, http.StatusOK, "invalid_credentials", "账号或密码错误")
		return
	}
	shopSSOPasswordThrottleReset(identifier)
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    shopSSOProfileFromUser(fresh),
	})
}
