package controller

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

func shopSSOTestRouter() *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/api/user/auth/shop-sso/start", ShopSSOStart)
	r.POST("/api/user/auth/shop-sso/exchange", ShopSSOExchange)
	r.POST("/api/user/auth/shop-sso/password-login", ShopSSOPasswordLogin)
	r.POST("/api/user/auth/shop-sso/wallet", ShopSSOWalletAdjust)
	return r
}

func setupShopSSOTestEnv(t *testing.T) {
	t.Helper()
	t.Setenv(shopSSOClientIDEnv, "test-shop")
	t.Setenv(shopSSOClientSecret, "test-secret")
	t.Setenv(shopSSOCallbackURLEnv, "https://shop.example.test/sso/callback")
	// Make sure tests never depend on a live Redis or a stale in-memory map.
	oldEnabled, oldRDB := common.RedisEnabled, common.RDB
	common.RedisEnabled = false
	common.RDB = nil
	shopSSOMemoryMu.Lock()
	shopSSOMemoryCodes = map[string]shopSSOCodePayload{}
	shopSSOMemoryMu.Unlock()
	shopSSOPasswordThrottleMu.Lock()
	shopSSOPasswordThrottle = map[string]shopSSOPasswordThrottleEntry{}
	shopSSOPasswordThrottleMu.Unlock()
	t.Cleanup(func() {
		common.RedisEnabled, common.RDB = oldEnabled, oldRDB
		shopSSOMemoryMu.Lock()
		shopSSOMemoryCodes = map[string]shopSSOCodePayload{}
		shopSSOMemoryMu.Unlock()
		shopSSOPasswordThrottleMu.Lock()
		shopSSOPasswordThrottle = map[string]shopSSOPasswordThrottleEntry{}
		shopSSOPasswordThrottleMu.Unlock()
	})
}

func TestShopSSOStartRequiresConfiguredSecret(t *testing.T) {
	setupShopSSOTestEnv(t)
	t.Setenv(shopSSOClientSecret, "")
	r := shopSSOTestRouter()
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/user/auth/shop-sso/start?state=abcdefghijklmnop", nil))
	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want %d", w.Code, http.StatusServiceUnavailable)
	}
}

func TestShopSSOStartRejectsInvalidRedirectAndState(t *testing.T) {
	setupShopSSOTestEnv(t)
	r := shopSSOTestRouter()

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet,
		"/api/user/auth/shop-sso/start?state=abcdefghijklmnop&redirect_uri="+url.QueryEscape("https://evil.example/steal"), nil))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("invalid redirect status = %d, want 400", w.Code)
	}

	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet,
		"/api/user/auth/shop-sso/start?state=short&redirect_uri="+url.QueryEscape("https://shop.example.test/sso/callback"), nil))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("invalid state status = %d, want 400", w.Code)
	}
}

func TestShopSSOStartWithoutCookieRedirectsToSignIn(t *testing.T) {
	setupShopSSOTestEnv(t)
	r := shopSSOTestRouter()
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet,
		"/api/user/auth/shop-sso/start?state=abcdefghijklmnop&redirect_uri="+url.QueryEscape("https://shop.example.test/sso/callback"), nil)
	req.Host = "api.example.test"
	req.Header.Set("X-Forwarded-Proto", "https")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusFound {
		t.Fatalf("status = %d, want 302", w.Code)
	}
	loc := w.Header().Get("Location")
	if !strings.HasPrefix(loc, "https://api.example.test/sign-in?redirect=") {
		t.Fatalf("unexpected redirect: %q", loc)
	}
	redirectParam := strings.TrimPrefix(loc, "https://api.example.test/sign-in?redirect=")
	decoded, err := url.QueryUnescape(redirectParam)
	if err != nil {
		t.Fatalf("decode redirect: %v", err)
	}
	if !strings.HasPrefix(decoded, "/api/user/auth/shop-sso/start?") || !strings.Contains(decoded, "state=abcdefghijklmnop") {
		t.Fatalf("sign-in redirect lost original start path: %q", decoded)
	}
}

func TestShopSSOCodeIsSingleUseAndExpires(t *testing.T) {
	setupShopSSOTestEnv(t)
	code, err := issueShopSSOCode(42)
	if err != nil {
		t.Fatalf("issue code: %v", err)
	}
	uid, ok := consumeShopSSOCode(code)
	if !ok || uid != 42 {
		t.Fatalf("consume = (%d, %v), want (42, true)", uid, ok)
	}
	if _, ok := consumeShopSSOCode(code); ok {
		t.Fatal("replayed code should be rejected")
	}

	expiredCode, err := issueShopSSOCode(7)
	if err != nil {
		t.Fatalf("issue expired code: %v", err)
	}
	_, hash := shopSSOCodeKey(expiredCode)
	shopSSOMemoryMu.Lock()
	entry := shopSSOMemoryCodes[hash]
	entry.ExpiresAt = time.Now().Add(-time.Second).Unix()
	shopSSOMemoryCodes[hash] = entry
	shopSSOMemoryMu.Unlock()
	if _, ok := consumeShopSSOCode(expiredCode); ok {
		t.Fatal("expired code should be rejected")
	}
}

func TestShopSSOExchangeRejectsBadClientCredentials(t *testing.T) {
	setupShopSSOTestEnv(t)
	r := shopSSOTestRouter()
	form := url.Values{
		"code":          {"anything"},
		"client_id":     {"test-shop"},
		"client_secret": {"wrong-secret"},
	}
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/user/auth/shop-sso/exchange", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", w.Code)
	}
}

func TestShopSSOWalletRejectsBadClientCredentials(t *testing.T) {
	setupShopSSOTestEnv(t)
	r := shopSSOTestRouter()
	body := `{"client_id":"test-shop","client_secret":"wrong","external_uid":42,"delta_cents":0}`
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/user/auth/shop-sso/wallet", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", w.Code)
	}
}

func TestShopSSOWalletRequiresConfiguredSecret(t *testing.T) {
	setupShopSSOTestEnv(t)
	t.Setenv(shopSSOClientSecret, "")
	r := shopSSOTestRouter()
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/user/auth/shop-sso/wallet", strings.NewReader(`{"external_uid":1,"delta_cents":0}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", w.Code)
	}
}

func TestShopSSOPasswordLoginRejectsBadClientCredentials(t *testing.T) {
	setupShopSSOTestEnv(t)
	r := shopSSOTestRouter()
	form := url.Values{
		"username":      {"someone"},
		"password":      {"not-checked-before-client-auth"},
		"client_id":     {"test-shop"},
		"client_secret": {"wrong-secret"},
	}
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/user/auth/shop-sso/password-login", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", w.Code)
	}
}

func TestShopSSOPasswordLoginRequiresConfiguredSecret(t *testing.T) {
	setupShopSSOTestEnv(t)
	t.Setenv(shopSSOClientSecret, "")
	r := shopSSOTestRouter()
	form := url.Values{"username": {"someone"}, "password": {"pw"}, "client_id": {"test-shop"}}
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/user/auth/shop-sso/password-login", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", w.Code)
	}
}

func TestShopSSOPasswordThrottleCapsAttemptsPerAccount(t *testing.T) {
	shopSSOPasswordThrottleMu.Lock()
	shopSSOPasswordThrottle = map[string]shopSSOPasswordThrottleEntry{}
	shopSSOPasswordThrottleMu.Unlock()
	t.Cleanup(func() {
		shopSSOPasswordThrottleMu.Lock()
		shopSSOPasswordThrottle = map[string]shopSSOPasswordThrottleEntry{}
		shopSSOPasswordThrottleMu.Unlock()
	})
	for i := 0; i < shopSSOPasswordMaxAttempts; i++ {
		if !shopSSOPasswordThrottleAllow("Alice@Example.test") {
			t.Fatalf("attempt %d unexpectedly throttled", i+1)
		}
	}
	if shopSSOPasswordThrottleAllow("alice@example.test") {
		t.Fatal("attempt beyond limit should be throttled (identifier is case-insensitive)")
	}
	if !shopSSOPasswordThrottleAllow("another-user") {
		t.Fatal("a different account must not inherit the throttle")
	}
	shopSSOPasswordThrottleReset("ALICE@example.test")
	if !shopSSOPasswordThrottleAllow("alice@example.test") {
		t.Fatal("reset should allow the account again")
	}
}
