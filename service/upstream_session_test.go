package service

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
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
