package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestDetectUpstreamLoginConfigSub2APITurnstile(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/settings/public" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"code":0,"data":{"turnstile_enabled":true,"turnstile_site_key":"0x4AAAA-sub2","tencent_captcha_enabled":false}}`))
	}))
	defer srv.Close()

	cfg := DetectUpstreamLoginConfig(context.Background(), srv.URL, UpstreamKindSub2API)
	if !cfg.TurnstileEnabled || cfg.TurnstileSiteKey != "0x4AAAA-sub2" || cfg.Provider != "turnstile" {
		t.Fatalf("unexpected config: %+v", cfg)
	}
}

func TestDetectUpstreamLoginConfigClassicStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/status" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"success":true,"data":{"turnstile_check":true,"turnstile_site_key":"0x4AAAA-classic"}}`))
	}))
	defer srv.Close()

	cfg := DetectUpstreamLoginConfig(context.Background(), srv.URL, UpstreamKindNewAPI)
	if !cfg.TurnstileEnabled || cfg.TurnstileSiteKey != "0x4AAAA-classic" {
		t.Fatalf("unexpected config: %+v", cfg)
	}
}

func TestDetectUpstreamLoginConfigTurnstileDisabled(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/settings/public":
			w.Write([]byte(`{"code":0,"data":{"turnstile_enabled":false,"turnstile_site_key":""}}`))
		case "/api/status":
			w.Write([]byte(`{"success":true,"data":{"turnstile_check":false,"turnstile_site_key":""}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	cfg := DetectUpstreamLoginConfig(context.Background(), srv.URL, UpstreamKindSub2API)
	if cfg.TurnstileEnabled || cfg.TurnstileSiteKey != "" {
		t.Fatalf("expected turnstile disabled, got %+v", cfg)
	}
}

func TestLoginWithOptionsSub2APITurnstileToken(t *testing.T) {
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/auth/login" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"code":0,"data":{"access_token":"tok-1","refresh_token":"ref-1","expires_in":3600,"token_type":"bearer"}}`))
	}))
	defer srv.Close()

	g := NewUpstreamGateway(UpstreamKindSub2API, srv.URL)
	res, err := g.LoginWithOptions(context.Background(), "a@example.com", "pw", UpstreamLoginOptions{TurnstileToken: "ts-token"})
	if err != nil {
		t.Fatal(err)
	}
	if body["turnstile_token"] != "ts-token" || body["email"] != "a@example.com" || body["password"] != "pw" {
		t.Fatalf("unexpected login body: %v", body)
	}
	if res.Token != "tok-1" || res.RefreshToken != "ref-1" || res.ExpiresIn != 3600 || res.TokenType != "bearer" {
		t.Fatalf("unexpected login result: %+v", res)
	}
}

func TestLoginWithOptionsClassicTurnstileQuery(t *testing.T) {
	var gotPath, gotTurnstile string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/user/login" {
			http.NotFound(w, r)
			return
		}
		gotPath = r.URL.Path
		gotTurnstile = r.URL.Query().Get("turnstile")
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"success":true,"data":{"access_token":"classic-tok"}}`))
	}))
	defer srv.Close()

	g := NewUpstreamGateway(UpstreamKindNewAPI, srv.URL)
	res, err := g.LoginWithOptions(context.Background(), "user", "pw", UpstreamLoginOptions{TurnstileToken: "ts-classic"})
	if err != nil {
		t.Fatal(err)
	}
	if gotPath != "/api/user/login" || gotTurnstile != "ts-classic" {
		t.Fatalf("path=%s turnstile=%s", gotPath, gotTurnstile)
	}
	if res.Token != "classic-tok" {
		t.Fatalf("token=%s", res.Token)
	}
}

func TestRefreshUpstreamTokenRotates(t *testing.T) {
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/auth/refresh" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"code":0,"data":{"access_token":"tok-2","refresh_token":"ref-2","expires_in":1800}}`))
	}))
	defer srv.Close()

	g := NewUpstreamGateway(UpstreamKindSub2API, srv.URL)
	res, err := g.RefreshToken(context.Background(), "ref-1")
	if err != nil {
		t.Fatal(err)
	}
	if body["refresh_token"] != "ref-1" {
		t.Fatalf("unexpected refresh body: %v", body)
	}
	if res.Token != "tok-2" || res.RefreshToken != "ref-2" || res.ExpiresIn != 1800 {
		t.Fatalf("unexpected refresh result: %+v", res)
	}
}

func TestUpstreamGatewayRetriesOnceOn401(t *testing.T) {
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		w.Header().Set("Content-Type", "application/json")
		if r.Header.Get("Authorization") == "Bearer stale" {
			w.WriteHeader(http.StatusUnauthorized)
			w.Write([]byte(`{"code":401,"message":"unauthorized"}`))
			return
		}
		if r.Header.Get("Authorization") != "Bearer fresh" {
			w.WriteHeader(http.StatusUnauthorized)
			w.Write([]byte(`{"code":401,"message":"unexpected token"}`))
			return
		}
		w.Write([]byte(`{"code":0,"data":{"username":"user"}}`))
	}))
	defer srv.Close()

	g := NewUpstreamGateway(UpstreamKindSub2API, srv.URL)
	var reauthCalls int32
	g.SetReauth(func(_ context.Context, failedToken string) (string, error) {
		atomic.AddInt32(&reauthCalls, 1)
		if failedToken != "stale" {
			t.Errorf("reauth called with %q, want stale", failedToken)
		}
		return "fresh", nil
	})
	info, err := g.Account(context.Background(), "stale")
	if err != nil {
		t.Fatal(err)
	}
	if info.Username != "user" {
		t.Fatalf("username=%s", info.Username)
	}
	if n := atomic.LoadInt32(&calls); n != 2 {
		t.Fatalf("calls=%d, want 2", n)
	}
	if n := atomic.LoadInt32(&reauthCalls); n != 1 {
		t.Fatalf("reauthCalls=%d, want 1", n)
	}
}

func TestTokenAuthSessionRefreshesAndPersistsRotation(t *testing.T) {
	var refreshCalls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/auth/refresh":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["refresh_token"] != "ref-old" {
				t.Errorf("unexpected refresh body: %v", body)
			}
			atomic.AddInt32(&refreshCalls, 1)
			w.Write([]byte(`{"code":0,"data":{"access_token":"tok-new","refresh_token":"ref-new","expires_in":3600}}`))
		case "/api/v1/auth/me":
			if r.Header.Get("Authorization") != "Bearer tok-new" {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"code":401,"message":"unauthorized"}`))
				return
			}
			w.Write([]byte(`{"code":0,"data":{"username":"captured@example.com"}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.UpstreamAccount{}); err != nil {
		t.Fatal(err)
	}
	prevDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = prevDB })

	acc := &model.UpstreamAccount{Name: "captured", UpstreamType: UpstreamKindSub2API, BaseURL: srv.URL}
	if err := ApplyUpstreamAccessTokenWithSession(acc, "tok-old", "ref-old", time.Now().Unix()+3600); err != nil {
		t.Fatal(err)
	}
	if err := model.SaveUpsertUpstreamAccount(acc); err != nil {
		t.Fatal(err)
	}

	gateway, token, err := EnsureUpstreamAccountSession(context.Background(), acc)
	if err != nil {
		t.Fatal(err)
	}
	if token != "tok-old" {
		t.Fatalf("token=%q, want tok-old", token)
	}
	info, err := gateway.Account(context.Background(), token)
	if err != nil {
		t.Fatal(err)
	}
	if info.Username != "captured@example.com" {
		t.Fatalf("username=%q", info.Username)
	}
	if n := atomic.LoadInt32(&refreshCalls); n != 1 {
		t.Fatalf("refreshCalls=%d, want 1", n)
	}
	latest, err := model.GetUpstreamAccountByID(acc.ID)
	if err != nil {
		t.Fatal(err)
	}
	if latest.EffectiveUpstreamAuthType() != model.UpstreamAuthTypeToken {
		t.Fatalf("auth_type=%q, want token", latest.AuthType)
	}
	if got := DecryptUpstreamAccessToken(latest); got != "tok-new" {
		t.Fatalf("access token=%q, want tok-new", got)
	}
	if got := DecryptUpstreamRefreshToken(latest); got != "ref-new" {
		t.Fatalf("refresh token=%q, want ref-new", got)
	}
	if latest.SessionExpiresAt <= time.Now().Unix() {
		t.Fatalf("session expiry not updated: %d", latest.SessionExpiresAt)
	}
}

func TestCookieAuthSessionSendsCookieHeader(t *testing.T) {
	var gotCookie, gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		gotCookie = r.Header.Get("Cookie")
		gotAuth = r.Header.Get("Authorization")
		switch r.URL.Path {
		case "/api/user/self":
			if r.Header.Get("Cookie") != "session=abc123; theme=dark" {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"success":false,"message":"unauthorized"}`))
				return
			}
			w.Write([]byte(`{"success":true,"data":{"id":1,"username":"manual-user","role":1}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.UpstreamAccount{}); err != nil {
		t.Fatal(err)
	}
	prevDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = prevDB })

	acc := &model.UpstreamAccount{Name: "cookie-auth", UpstreamType: UpstreamKindNewAPI, BaseURL: srv.URL}
	if err := ApplyUpstreamSessionCookie(acc, "Cookie: session=abc123; theme=dark"); err != nil {
		t.Fatal(err)
	}
	if acc.EffectiveUpstreamAuthType() != model.UpstreamAuthTypeCookie {
		t.Fatalf("auth_type=%q, want cookie", acc.AuthType)
	}
	if err := model.SaveUpsertUpstreamAccount(acc); err != nil {
		t.Fatal(err)
	}

	gateway, token, err := EnsureUpstreamAccountSession(context.Background(), acc)
	if err != nil {
		t.Fatal(err)
	}
	info, err := gateway.Account(context.Background(), token)
	if err != nil {
		t.Fatal(err)
	}
	if info.Username != "manual-user" {
		t.Fatalf("username=%q", info.Username)
	}
	if gotCookie != "session=abc123; theme=dark" || gotAuth != "" {
		t.Fatalf("cookie=%q auth=%q", gotCookie, gotAuth)
	}

	if got := NormalizeUpstreamSessionCookie("abc123"); got != "session=abc123" {
		t.Fatalf("bare cookie normalized to %q", got)
	}
	// New API session auth also needs the New-Api-User header.
	multi := &model.UpstreamAccount{Name: "cookie-newapi", UpstreamType: UpstreamKindNewAPI, BaseURL: srv.URL}
	if err := ApplyUpstreamSessionCookie(multi, "Cookie: session=abc123; theme=dark\nNew-Api-User: 42"); err != nil {
		t.Fatal(err)
	}
	if err := model.SaveUpsertUpstreamAccount(multi); err != nil {
		t.Fatal(err)
	}
	g2, tok2, err := EnsureUpstreamAccountSession(context.Background(), multi)
	if err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, srv.URL+"/api/user/self", nil)
	applyUpstreamRequestAuth(req, tok2)
	if req.Header.Get("New-Api-User") != "42" || req.Header.Get("Cookie") != "session=abc123; theme=dark" {
		t.Fatalf("headers cookie=%q user=%q", req.Header.Get("Cookie"), req.Header.Get("New-Api-User"))
	}
	if _, err := g2.Account(context.Background(), tok2); err != nil {
		t.Fatal(err)
	}
}
