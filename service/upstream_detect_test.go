package service

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func newSub2Server() *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/auth/login":
			w.Write([]byte(`{"code":0,"data":{"access_token":"sub2-tok"}}`))
		case "/api/v1/keys":
			w.WriteHeader(http.StatusUnauthorized)
			w.Write([]byte(`{"code":401,"message":"unauthorized"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func newClassicServer(tokenList string) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/user/login":
			w.Write([]byte(`{"success":true,"message":"","data":{"access_token":"classic-tok"}}`))
		case "/api/token/":
			w.Write([]byte(`{"success":true,"data":` + tokenList + `}`))
		case "/api/status":
			w.Write([]byte(`{"success":true,"data":{}}`))
		case "/":
			w.Header().Set("Content-Type", "text/html")
			w.Write([]byte(`<title>New API</title><script src="/static/js/index.js"></script>`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func TestDetectSub2APIWithCredentials(t *testing.T) {
	srv := newSub2Server()
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "u@example.com", "pass")
	if d.Kind != UpstreamKindSub2API {
		t.Fatalf("kind = %s, want sub2api; evidence=%v", d.Kind, d.Evidence)
	}
	if d.Confidence != "high" || !d.Authenticated {
		t.Fatalf("confidence=%s authenticated=%v", d.Confidence, d.Authenticated)
	}
}

func TestDetectNewAPIWithCredentials(t *testing.T) {
	srv := newClassicServer(`{"items":[]}`)
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "admin", "pass")
	if d.Kind != UpstreamKindNewAPI {
		t.Fatalf("kind = %s, want newapi; evidence=%v", d.Kind, d.Evidence)
	}
	if d.Confidence != "high" || !d.Authenticated {
		t.Fatalf("confidence=%s authenticated=%v", d.Confidence, d.Authenticated)
	}
}

func TestDetectOneAPIWithCredentials(t *testing.T) {
	srv := newClassicServer(`[]`)
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "admin", "pass")
	if d.Kind != UpstreamKindOneAPI {
		t.Fatalf("kind = %s, want oneapi; evidence=%v", d.Kind, d.Evidence)
	}
	if d.Confidence != "high" || !d.Authenticated {
		t.Fatalf("confidence=%s authenticated=%v", d.Confidence, d.Authenticated)
	}
}

func TestDetectCustomOpaqueConsole(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/":
			w.Header().Set("Content-Type", "text/html")
			w.Write([]byte(`<title>Portal</title><script src="/assets/app.js"></script>`))
		case "/api/user/login":
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte(`{"code":200,"msg":"ok"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "admin", "pass")
	if d.Kind != UpstreamKindCustom {
		t.Fatalf("kind = %s, want custom; evidence=%v", d.Kind, d.Evidence)
	}
}

func TestDetectNewAPIFingerprintWithoutCredentials(t *testing.T) {
	srv := newClassicServer(`{"items":[]}`)
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "", "")
	if d.Kind != UpstreamKindNewAPI {
		t.Fatalf("kind = %s, want newapi; evidence=%v", d.Kind, d.Evidence)
	}
	if d.Confidence != "medium" || d.Authenticated {
		t.Fatalf("confidence=%s authenticated=%v", d.Confidence, d.Authenticated)
	}
}

func TestDetectSub2PanelMarkerWithoutCredentials(t *testing.T) {
	srv := newSub2Server()
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "", "")
	if d.Kind != UpstreamKindSub2API {
		t.Fatalf("kind = %s, want sub2api; evidence=%v", d.Kind, d.Evidence)
	}
	if d.Confidence != "medium" {
		t.Fatalf("confidence = %s, want medium", d.Confidence)
	}
}

func TestDetectStockSub2APIWithPublicSettings(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/settings/public":
			w.Write([]byte(`{"code":0,"message":"success","data":{"site_name":"Sub2API","email_verify_enabled":false,"totp_enabled":false,"model_plaza_enabled":true,"available_channels_enabled":false,"server_timezone":"Asia/Shanghai"}}`))
		case "/api/v1/auth/login":
			w.Write([]byte(`{"code":0,"data":{"access_token":"sub2-tok"}}`))
		case "/api/v1/keys":
			w.WriteHeader(http.StatusUnauthorized)
			w.Write([]byte(`{"code":401,"message":"unauthorized"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	withCreds := DetectUpstream(context.Background(), srv.URL, "u@example.com", "pass")
	if withCreds.Kind != UpstreamKindSub2API || withCreds.Confidence != "high" {
		t.Fatalf("stock sub2api with creds: kind=%s confidence=%s evidence=%v", withCreds.Kind, withCreds.Confidence, withCreds.Evidence)
	}
	withoutCreds := DetectUpstream(context.Background(), srv.URL, "", "")
	if withoutCreds.Kind != UpstreamKindSub2API || withoutCreds.Flavor != "" {
		t.Fatalf("stock sub2api without creds: kind=%s flavor=%s evidence=%v", withoutCreds.Kind, withoutCreds.Flavor, withoutCreds.Evidence)
	}
}

func newLegacyOneAPIServer() *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		cookie, _ := r.Cookie("session")
		authed := cookie != nil && cookie.Value == "oneapi-session"
		switch r.URL.Path {
		case "/api/user/login":
			if r.Method != http.MethodPost {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			http.SetCookie(w, &http.Cookie{Name: "session", Value: "oneapi-session", Path: "/"})
			w.Write([]byte(`{"success":true,"message":"","data":{"id":1,"username":"admin","role":100}}`))
		case "/api/user/self":
			if !authed {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"success":false,"message":"unauthorized"}`))
				return
			}
			w.Write([]byte(`{"success":true,"data":{"id":1,"username":"admin","role":100,"quota":500000}}`))
		case "/api/token/":
			if !authed {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"success":false,"message":"unauthorized"}`))
				return
			}
			w.Write([]byte(`{"success":true,"data":[]}`))
		case "/api/status":
			w.Write([]byte(`{"success":true,"data":{"system_name":"One API"}}`))
		case "/api/pricing":
			w.Write([]byte(`{"success":true,"data":[],"group_ratio":{"default":1}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func TestDetectLegacyOneAPICookieSessionLogin(t *testing.T) {
	srv := newLegacyOneAPIServer()
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "admin", "pw")
	if d.Kind != UpstreamKindOneAPI {
		t.Fatalf("kind = %s, want oneapi; evidence=%v", d.Kind, d.Evidence)
	}
	if !d.Authenticated {
		t.Fatalf("authenticated = false; evidence=%v", d.Evidence)
	}
}

func TestGatewayLegacyOneAPICookieSessionLogin(t *testing.T) {
	srv := newLegacyOneAPIServer()
	defer srv.Close()

	g := NewUpstreamGateway(UpstreamKindOneAPI, srv.URL)
	res, err := g.LoginWithOptions(context.Background(), "admin", "pw", UpstreamLoginOptions{})
	if err != nil {
		t.Fatalf("login error: %v", err)
	}
	if !res.CookieSession || res.Token != cookieSessionToken {
		t.Fatalf("login result = %+v, want cookie session", res)
	}
	account, err := g.Account(context.Background(), res.Token)
	if err != nil {
		t.Fatalf("account with cookie session: %v", err)
	}
	if account.Username != "admin" {
		t.Fatalf("account = %+v", account)
	}
	groups, err := g.Groups(context.Background(), res.Token)
	if err != nil {
		t.Fatalf("groups with cookie session: %v", err)
	}
	if len(groups) != 1 || groups[0].Name != "default" {
		t.Fatalf("groups = %+v", groups)
	}
}
