package service

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

// ---- mock 鱼鱼 API (sub2api-shaped aggregator) ----

type yuyuMock struct {
	mu     sync.Mutex
	bodies map[string]map[string]any // method+path -> last JSON body
	srv    *httptest.Server
}

func newYuyuMock() *yuyuMock {
	m := &yuyuMock{bodies: map[string]map[string]any{}}
	m.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		body, _ := io.ReadAll(r.Body)
		if len(body) > 0 {
			var parsed map[string]any
			if json.Unmarshal(body, &parsed) == nil {
				m.mu.Lock()
				m.bodies[r.Method+" "+r.URL.Path] = parsed
				m.mu.Unlock()
			}
		}
		switch {
		case r.URL.Path == "/api/v1/settings/public" && r.Method == http.MethodGet:
			w.Write([]byte(`{"code":0,"message":"success","data":{"registration_enabled":true,"site_name":"鱼鱼 API"}}`))
		case r.URL.Path == "/api/v1/auth/login" && r.Method == http.MethodPost:
			w.Write([]byte(`{"code":0,"message":"success","data":{"access_token":"yuyu-tok","refresh_token":"r","expires_in":3600}}`))
		case r.URL.Path == "/api/v1/auth/me" && r.Method == http.MethodGet:
			if r.Header.Get("Authorization") != "Bearer yuyu-tok" {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"code":"UNAUTHORIZED","message":"Authorization header is required"}`))
				return
			}
			w.Write([]byte(`{"code":0,"message":"success","data":{"id":1,"email":"a@example.com","username":"yuyuuser","balance":12.5}}`))
		case r.URL.Path == "/api/v1/keys" && r.Method == http.MethodGet:
			if r.Header.Get("Authorization") != "Bearer yuyu-tok" {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"code":"UNAUTHORIZED","message":"Authorization header is required"}`))
				return
			}
			w.Write([]byte(`{"code":0,"message":"success","data":{"items":[{"id":7,"name":"k1","key":"sk-yuyu-1","status":"active","quota":10,"allowed_models":["gpt-4o","claude-x"],"ip_whitelist":["1.1.1.1"],"rate_limit_5h":100}],"total":1,"page":1,"page_size":20}}`))
		case r.URL.Path == "/api/v1/keys" && r.Method == http.MethodPost:
			w.Write([]byte(`{"code":0,"message":"success","data":{"id":8,"name":"created","key":"sk-yuyu-2","status":"active"}}`))
		case r.URL.Path == "/api/v1/keys/7" && r.Method == http.MethodPut:
			w.Write([]byte(`{"code":0,"message":"success","data":{"id":7,"name":"k1","status":"inactive","allowed_models":[]}}`))
		case r.URL.Path == "/api/v1/keys/8" && r.Method == http.MethodDelete:
			w.Write([]byte(`{"code":0,"message":"success"}`))
		case r.URL.Path == "/api/v1/keys/models" && r.Method == http.MethodGet:
			w.Write([]byte(`{"code":0,"message":"success","data":["gpt-4o",{"name":"claude-x","brand":"anthropic"}]}`))
		case r.URL.Path == "/api/v1/usage/stats" && r.Method == http.MethodGet:
			w.Write([]byte(`{"code":0,"message":"success","data":{"total_cost":1.25,"period":"today"}}`))
		case r.URL.Path == "/api/v1/user/password" && r.Method == http.MethodPut:
			w.Write([]byte(`{"code":0,"message":"success"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			w.Write([]byte(`{"code":404,"message":"not found"}`))
		}
	}))
	return m
}

func (m *yuyuMock) lastBody(t *testing.T, key string) map[string]any {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	body, ok := m.bodies[key]
	if !ok {
		t.Fatalf("no request body captured for %s", key)
	}
	return body
}

// ---- mock ShareLLM (New API fork, cookie session, Turnstile-gated login) ----

func newShareLLMMock(turnstileBlocked bool) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/status":
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte(`{"success":true,"data":{"system_name":"ShareLLM","turnstile_check":true,"turnstile_site_key":"0x4AAA","platform_commission_rate":0.15,"contributor_earnings_freeze_hours":72,"private_channel_traffic_price":3}}`))
		case "/api/user/login":
			w.Header().Set("Content-Type", "application/json")
			_, hasTurnstileParam := r.URL.Query()["turnstile"]
			if turnstileBlocked || !hasTurnstileParam {
				w.Write([]byte(`{"success":false,"message":"Turnstile token 为空"}`))
				return
			}
			http.SetCookie(w, &http.Cookie{Name: "session", Value: "sl-sess", Path: "/"})
			w.Write([]byte(`{"success":true,"message":"","data":{"access_token":"sl-access","token_type":"Bearer","user":{"id":1,"username":"sluser"}}}`))
		case "/api/user/self":
			w.Header().Set("Content-Type", "application/json")
			cookie, err := r.Cookie("session")
			if err != nil || cookie.Value != "sl-sess" {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"success":false,"message":"unauthorized"}`))
				return
			}
			if r.Method == http.MethodPut {
				w.Write([]byte(`{"success":true,"data":{}}`))
				return
			}
			w.Write([]byte(`{"success":true,"data":{"id":1,"username":"sluser","group":"vip","balance":3.5,"used_quota":100}}`))
		case "/api/token/":
			w.Header().Set("Content-Type", "application/json")
			cookie, err := r.Cookie("session")
			if err != nil || cookie.Value != "sl-sess" {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"success":false,"message":"unauthorized"}`))
				return
			}
			if r.Method == http.MethodPost {
				w.Write([]byte(`{"success":true,"data":{"token":{"id":11,"name":"sl-key","key":"sk-sl-1","status":1}}}`))
				return
			}
			w.Write([]byte(`{"success":true,"data":{"items":[{"id":11,"name":"sl-key","key":"sk-sl-1","status":1,"unlimited_quota":true,"remain_quota":0}]}}`))
		case "/":
			w.Header().Set("Content-Type", "text/html")
			w.Write([]byte(`<title>ShareLLM — Authentic AI Models, Verified & Shared</title><script src="/static/js/index.js"></script>`))
		default:
			w.WriteHeader(http.StatusNotFound)
			w.Write([]byte(`{"success":false,"message":"not found"}`))
		}
	}))
}

// newShareLLMCookieOnlyMock answers login without an access_token, only
// issuing the session cookie (defensive cookie-session path).
func newShareLLMCookieOnlyMock() *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			w.Write([]byte(`{"success":false,"message":"unexpected bearer token"}`))
			return
		}
		switch r.URL.Path {
		case "/api/v1/settings/public":
			w.WriteHeader(http.StatusNotFound)
		case "/api/status":
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte(`{"success":true,"data":{"platform_commission_rate":0.15}}`))
		case "/api/user/login":
			w.Header().Set("Content-Type", "application/json")
			http.SetCookie(w, &http.Cookie{Name: "session", Value: "sl-sess", Path: "/"})
			w.Write([]byte(`{"success":true,"message":"","data":{"user":{"id":1,"username":"sluser"}}}`))
		case "/api/user/self":
			w.Header().Set("Content-Type", "application/json")
			cookie, err := r.Cookie("session")
			if err != nil || cookie.Value != "sl-sess" {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"success":false,"message":"unauthorized"}`))
				return
			}
			if r.Method == http.MethodPut {
				w.Write([]byte(`{"success":true,"data":{}}`))
				return
			}
			w.Write([]byte(`{"success":true,"data":{"id":1,"username":"sluser","group":"vip","balance":3.5}}`))
		case "/api/token/":
			w.Header().Set("Content-Type", "application/json")
			cookie, err := r.Cookie("session")
			if err != nil || cookie.Value != "sl-sess" {
				w.WriteHeader(http.StatusUnauthorized)
				w.Write([]byte(`{"success":false,"message":"unauthorized"}`))
				return
			}
			if r.Method == http.MethodPost {
				w.Write([]byte(`{"success":true,"data":{"token":{"id":11,"name":"sl-key","key":"sk-sl-1","status":1}}}`))
				return
			}
			w.Write([]byte(`{"success":true,"data":{"items":[{"id":11,"name":"sl-key","key":"sk-sl-1","status":1,"unlimited_quota":true}]}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

// ---- detector tests ----

func TestDetectYuyuAggregatorWithCredentials(t *testing.T) {
	m := newYuyuMock()
	defer m.srv.Close()

	d := DetectUpstream(context.Background(), m.srv.URL, "a@example.com", "pass")
	if d.Kind != UpstreamKindAggregator || d.Flavor != AggregatorFlavorYuyu {
		t.Fatalf("kind=%s flavor=%s, want aggregator/yuyu; evidence=%v", d.Kind, d.Flavor, d.Evidence)
	}
	if d.Confidence != "high" || !d.Authenticated {
		t.Fatalf("confidence=%s authenticated=%v", d.Confidence, d.Authenticated)
	}
}

func TestDetectYuyuAggregatorFingerprintWithoutLogin(t *testing.T) {
	m := newYuyuMock()
	defer m.srv.Close()

	d := DetectUpstream(context.Background(), m.srv.URL, "", "")
	if d.Kind != UpstreamKindAggregator || d.Flavor != AggregatorFlavorYuyu {
		t.Fatalf("kind=%s flavor=%s, want aggregator/yuyu; evidence=%v", d.Kind, d.Flavor, d.Evidence)
	}
	if d.Confidence != "medium" || d.Authenticated {
		t.Fatalf("confidence=%s authenticated=%v", d.Confidence, d.Authenticated)
	}
}

func TestDetectShareLLMFingerprintWithoutLogin(t *testing.T) {
	srv := newShareLLMMock(true)
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "", "")
	if d.Kind != UpstreamKindAggregator || d.Flavor != AggregatorFlavorShareLLM {
		t.Fatalf("kind=%s flavor=%s, want aggregator/sharellm; evidence=%v", d.Kind, d.Flavor, d.Evidence)
	}
	if d.Confidence != "medium" {
		t.Fatalf("confidence=%s", d.Confidence)
	}
}

func TestDetectShareLLMTurnstileBlocked(t *testing.T) {
	srv := newShareLLMMock(true)
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "sluser", "pass")
	if d.Kind != UpstreamKindAggregator || d.Flavor != AggregatorFlavorShareLLM {
		t.Fatalf("kind=%s flavor=%s, want aggregator/sharellm; evidence=%v", d.Kind, d.Flavor, d.Evidence)
	}
	if d.Authenticated {
		t.Fatalf("expected unauthenticated when Turnstile blocks login")
	}
	joined := strings.Join(d.Evidence, "\n")
	if !strings.Contains(joined, "Turnstile") {
		t.Fatalf("evidence should mention the Turnstile challenge: %v", d.Evidence)
	}
}

func TestDetectShareLLMWithCredentials(t *testing.T) {
	srv := newShareLLMMock(false)
	defer srv.Close()

	d := DetectUpstream(context.Background(), srv.URL, "sluser", "pass")
	if d.Kind != UpstreamKindAggregator || d.Flavor != AggregatorFlavorShareLLM {
		t.Fatalf("kind=%s flavor=%s, want aggregator/sharellm; evidence=%v", d.Kind, d.Flavor, d.Evidence)
	}
	if d.Confidence != "high" || !d.Authenticated {
		t.Fatalf("confidence=%s authenticated=%v", d.Confidence, d.Authenticated)
	}
}

// ---- gateway tests: 鱼鱼 API ----

func TestAggregatorYuyuGateway(t *testing.T) {
	m := newYuyuMock()
	defer m.srv.Close()
	ctx := context.Background()

	g := NewUpstreamGateway(UpstreamKindAggregator, m.srv.URL)
	token, err := g.Login(ctx, "a@example.com", "pass")
	if err != nil || token != "yuyu-tok" {
		t.Fatalf("login token=%q err=%v", token, err)
	}

	profile, err := g.Account(ctx, token)
	if err != nil {
		t.Fatalf("account: %v", err)
	}
	if profile.Username != "yuyuuser" || profile.Email != "a@example.com" {
		t.Fatalf("unexpected profile: %+v", profile)
	}

	keys, err := g.ListKeys(ctx, token)
	if err != nil {
		t.Fatalf("list keys: %v", err)
	}
	if len(keys) != 1 || keys[0].ID != "7" || keys[0].Name != "k1" || keys[0].Key != "sk-yuyu-1" {
		t.Fatalf("unexpected keys: %+v", keys)
	}
	if keys[0].ModelLimits != "gpt-4o,claude-x" {
		t.Fatalf("allowed_models not mapped to model_limits: %+v", keys[0])
	}
	if len(keys[0].IPWhitelist) != 1 || keys[0].IPWhitelist[0] != "1.1.1.1" {
		t.Fatalf("ip whitelist: %+v", keys[0].IPWhitelist)
	}

	// Create: expires_at (unix seconds) -> expires_in_days, model_limits -> allowed_models.
	quota := 50
	expires := int64(4102444800) // 2100-01-01
	rl := 10
	created, err := g.CreateKey(ctx, token, KeySpec{
		Name:          "created",
		IPWhitelist:   []string{"2.2.2.2"},
		Quota:         quota,
		ExpiresAt:     expires,
		RateLimit5H:   rl,
		ModelLimits:   "gpt-4o, claude-x",
		CustomKey:     "sk-custom-1234567890",
		ExpiresInDays: nil,
	})
	if err != nil {
		t.Fatalf("create key: %v", err)
	}
	if created.ID != "8" || created.Key != "sk-yuyu-2" {
		t.Fatalf("unexpected created key: %+v", created)
	}
	body := m.lastBody(t, "POST /api/v1/keys")
	if body["name"] != "created" {
		t.Fatalf("create payload name=%v", body["name"])
	}
	if _, ok := body["expires_at"]; ok {
		t.Fatalf("yuyu create must not send expires_at: %v", body)
	}
	days, ok := body["expires_in_days"].(float64)
	if !ok || days < 1 {
		t.Fatalf("create payload expires_in_days=%v", body["expires_in_days"])
	}
	models, ok := body["allowed_models"].([]any)
	if !ok || len(models) != 2 || models[0] != "gpt-4o" || models[1] != "claude-x" {
		t.Fatalf("create payload allowed_models=%v", body["allowed_models"])
	}
	if body["quota"].(float64) != 50 || body["rate_limit_5h"].(float64) != 10 {
		t.Fatalf("create payload quota/rate_limit=%v", body)
	}
	if body["custom_key"] != "sk-custom-1234567890" {
		t.Fatalf("create payload custom_key=%v", body["custom_key"])
	}

	// Update: status + clearing model limits.
	status := "inactive"
	emptyModels := ""
	updated, err := g.UpdateKey(ctx, token, "7", KeyPatch{Status: &status, ModelLimits: &emptyModels})
	if err != nil {
		t.Fatalf("update key: %v", err)
	}
	if updated.ID != "7" || updated.Status != "inactive" {
		t.Fatalf("unexpected updated key: %+v", updated)
	}
	ubody := m.lastBody(t, "PUT /api/v1/keys/7")
	if ubody["status"] != "inactive" {
		t.Fatalf("update payload status=%v", ubody["status"])
	}
	if arr, ok := ubody["allowed_models"].([]any); !ok || len(arr) != 0 {
		t.Fatalf("update payload allowed_models=%v", ubody["allowed_models"])
	}

	if err := g.DeleteKey(ctx, token, "8"); err != nil {
		t.Fatalf("delete key: %v", err)
	}

	modelsEntries, err := g.Models(ctx, token)
	if err != nil {
		t.Fatalf("models: %v", err)
	}
	if len(modelsEntries) != 2 || modelsEntries[0].Name != "gpt-4o" || modelsEntries[1].Name != "claude-x" {
		t.Fatalf("unexpected models: %+v", modelsEntries)
	}

	usage, err := g.Usage(ctx, token)
	if err != nil {
		t.Fatalf("usage: %v", err)
	}
	if um, ok := usage.(map[string]any); !ok || um["period"] != "today" {
		t.Fatalf("unexpected usage: %v", usage)
	}

	groups, err := g.Groups(ctx, token)
	if err != nil || len(groups) != 0 {
		t.Fatalf("groups=%v err=%v", groups, err)
	}

	if err := g.ChangePassword(ctx, token, "old", "new"); err != nil {
		t.Fatalf("change password: %v", err)
	}
	pbody := m.lastBody(t, "PUT /api/v1/user/password")
	if pbody["old_password"] != "old" || pbody["new_password"] != "new" {
		t.Fatalf("unexpected password payload: %v", pbody)
	}
}

func TestAggregatorYuyuStringErrorCode(t *testing.T) {
	m := newYuyuMock()
	defer m.srv.Close()

	g := NewUpstreamGateway(UpstreamKindAggregator, m.srv.URL)
	_, err := g.ListKeys(context.Background(), "wrong-token")
	if err == nil {
		t.Fatalf("expected unauthorized error")
	}
	if !strings.Contains(err.Error(), "Authorization header is required") {
		t.Fatalf("string error code was not surfaced: %v", err)
	}
}

// ---- gateway tests: ShareLLM ----

func TestAggregatorShareLLMCookieSession(t *testing.T) {
	srv := newShareLLMCookieOnlyMock()
	defer srv.Close()
	ctx := context.Background()

	g := NewUpstreamGateway(UpstreamKindAggregator, srv.URL)
	token, err := g.Login(ctx, "sluser", "pass")
	if err != nil {
		t.Fatalf("login: %v", err)
	}
	if token != cookieSessionToken {
		t.Fatalf("expected cookie-session marker, got %q", token)
	}

	profile, err := g.Account(ctx, token)
	if err != nil {
		t.Fatalf("account: %v", err)
	}
	if profile.Username != "sluser" || profile.Group != "vip" {
		t.Fatalf("unexpected profile: %+v", profile)
	}

	keys, err := g.ListKeys(ctx, token)
	if err != nil {
		t.Fatalf("list keys: %v", err)
	}
	if len(keys) != 1 || keys[0].ID != "11" || keys[0].Status != "active" || !keys[0].Unlimited {
		t.Fatalf("unexpected keys: %+v", keys)
	}

	if _, err := g.CreateKey(ctx, token, KeySpec{Name: "sl-key", Unlimited: true}); err != nil {
		t.Fatalf("create key: %v", err)
	}
	if err := g.ChangePassword(ctx, token, "old", "new"); err != nil {
		t.Fatalf("change password: %v", err)
	}
}

func TestAggregatorShareLLMTurnstileError(t *testing.T) {
	srv := newShareLLMMock(true)
	defer srv.Close()

	g := NewUpstreamGateway(UpstreamKindAggregator, srv.URL)
	_, err := g.Login(context.Background(), "sluser", "pass")
	if err == nil {
		t.Fatalf("expected Turnstile error")
	}
	if !strings.Contains(err.Error(), "Turnstile") {
		t.Fatalf("expected Turnstile message, got: %v", err)
	}
}

// Ensure the http client used by gateway keeps a cookie jar (ShareLLM session).
func TestNewUpstreamGatewayHasCookieJar(t *testing.T) {
	g := NewUpstreamGateway(UpstreamKindAggregator, "https://sharellm.net")
	if g.httpClient.Jar == nil {
		t.Fatalf("gateway http client has no cookie jar")
	}
}

func TestDetectAggregatorFlavor(t *testing.T) {
	m := newYuyuMock()
	defer m.srv.Close()
	if f := DetectAggregatorFlavor(context.Background(), m.srv.URL, nil); f != AggregatorFlavorYuyu {
		t.Fatalf("flavor=%s, want yuyu", f)
	}
	srv := newShareLLMMock(true)
	defer srv.Close()
	if f := DetectAggregatorFlavor(context.Background(), srv.URL, nil); f != AggregatorFlavorShareLLM {
		t.Fatalf("flavor=%s, want sharellm", f)
	}
}

func TestSub2APIModelPlazaPricingAndGroups(t *testing.T) {
	const plazaPayload = `{"code":0,"message":"success","data":{"groups":[
		{"id":1,"name":"default","description":"std","rate_multiplier":1.5,"user_rate_multiplier":1.2,"models":[
			{"name":"claude-sonnet","platform":"anthropic","pricing":{"billing_mode":"token","input_price":0.000003,"output_price":0.000015,"cache_read_price":0.0000003}}
		]},
		{"id":2,"name":"vip","description":"vip","rate_multiplier":2,"models":[
			{"name":"claude-sonnet","platform":"anthropic","pricing":{"billing_mode":"token","input_price":0.000003,"output_price":0.000015}},
			{"name":"gpt-image","platform":"openai","pricing":{"billing_mode":"image","input_price":null,"output_price":null,"per_request_price":0.04}}
		]}
	]}}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/model-plaza":
			w.Write([]byte(plazaPayload))
		case "/api/v1/usage":
			w.Write([]byte(`{"code":0,"message":"success","data":{"items":[{"id":1,"model":"claude-sonnet","input_tokens":10,"output_tokens":5,"total_cost":0.01,"actual_cost":0.01,"duration_ms":120}],"total":1,"page":1,"page_size":20}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			w.Write([]byte(`{"code":404,"message":"not found"}`))
		}
	}))
	defer srv.Close()
	ctx := context.Background()

	g := NewUpstreamGateway(UpstreamKindSub2API, srv.URL)
	pricing, err := g.Pricing(ctx, "tok")
	if err != nil {
		t.Fatalf("pricing: %v", err)
	}
	if len(pricing.Models) != 2 {
		t.Fatalf("models=%+v", pricing.Models)
	}
	byName := map[string]UpstreamModelEntry{}
	for _, m := range pricing.Models {
		byName[m.Name] = m
	}
	sonnet := byName["claude-sonnet"]
	if sonnet.ModelRatio != 1.5 {
		t.Fatalf("sonnet ratio=%v want 1.5", sonnet.ModelRatio)
	}
	if v, ok := floatValue(sonnet.CompletionRatio); !ok || math.Abs(v-5) > 1e-6 {
		t.Fatalf("sonnet completion=%v want 5", sonnet.CompletionRatio)
	}
	if v, ok := floatValue(sonnet.CacheRatio); !ok || math.Abs(v-0.1) > 1e-6 {
		t.Fatalf("sonnet cache=%v want 0.1", sonnet.CacheRatio)
	}
	if len(sonnet.EnableGroups) != 2 || sonnet.EnableGroups[0] != "default" || sonnet.EnableGroups[1] != "vip" {
		t.Fatalf("sonnet groups=%v", sonnet.EnableGroups)
	}
	img := byName["gpt-image"]
	if img.QuotaType != 1 || img.ModelPrice != 0.04 {
		t.Fatalf("image fixed pricing=%+v", img)
	}
	if pricing.GroupRatio["default"] != 1.2 || pricing.GroupRatio["vip"] != 2.0 {
		t.Fatalf("group ratios=%v", pricing.GroupRatio)
	}

	// /groups/available is absent on this mock, so Groups falls back to the plaza groups.
	groups, err := g.Groups(ctx, "tok")
	if err != nil || len(groups) != 2 || groups[0].Name != "default" {
		t.Fatalf("groups=%+v err=%v", groups, err)
	}

	page, err := g.Logs(ctx, "tok", UpstreamLogQuery{Page: 1, PageSize: 20})
	if err != nil || len(page.Items) != 1 || page.Items[0].ModelName != "claude-sonnet" || page.Total != 1 {
		t.Fatalf("logs page=%+v err=%v", page, err)
	}
}
