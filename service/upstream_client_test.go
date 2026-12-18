package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

const testKeyJSON = `{"code":0,"data":{"items":[{"id":"1","key":"sk-old","name":"k","group_id":43,"ip_whitelist":["1.2.3.4"],"ip_blacklist":["9.9.9.9"],"status":"active","quota":0}]}}`

func TestUpstreamLoginAndVerify(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/auth/login":
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte(`{"code":0,"data":{"access_token":"tok"}}`))
		case "/api/v1/keys":
			if r.Header.Get("Authorization") != "Bearer tok" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte(testKeyJSON))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	c := NewUpstreamClient("sub2api", srv.URL)
	keys, err := c.Verify(context.Background(), "u@example.com", "pass")
	if err != nil {
		t.Fatal(err)
	}
	if len(keys) != 1 || keys[0].Key != "sk-old" || keys[0].ID != "1" {
		t.Fatalf("unexpected keys: %+v", keys)
	}
}

func TestUpstreamLoginRejected(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"code":400,"message":"bad credentials","data":{}}`))
	}))
	defer srv.Close()
	c := NewUpstreamClient("newapi", srv.URL)
	if _, err := c.Login(context.Background(), "u", "bad"); err == nil {
		t.Fatal("expected login error")
	}
}

func TestUpstreamCloudflareChallenge403(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		w.Write([]byte("<html>Just a moment...</html>"))
	}))
	defer srv.Close()
	c := NewUpstreamClient("newapi", srv.URL)
	_, err := c.Verify(context.Background(), "u", "p")
	if !errors.Is(err, ErrCloudflareProtected) {
		t.Fatalf("expected ErrCloudflareProtected, got %v", err)
	}
}

func TestUpstreamCloudflareChallengeHeader(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cf-Mitigated", "challenge")
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"code":0,"data":{"access_token":"tok"}}`))
	}))
	defer srv.Close()
	c := NewUpstreamClient("newapi", srv.URL)
	_, err := c.Login(context.Background(), "u", "p")
	if !errors.Is(err, ErrCloudflareProtected) {
		t.Fatalf("expected ErrCloudflareProtected, got %v", err)
	}
}

func TestUpstreamCreateUpdateDeleteKey(t *testing.T) {
	var created map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/keys":
			json.NewDecoder(r.Body).Decode(&created)
			w.Write([]byte(`{"code":0,"data":{"id":"2","key":"sk-new","status":"active"}}`))
		case r.Method == http.MethodPut && r.URL.Path == "/api/v1/keys/2":
			w.Write([]byte(`{"code":0,"data":{}}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/api/v1/keys/2":
			w.Write([]byte(`{"code":0,"data":{}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	c := NewUpstreamClient("newapi", srv.URL)
	spec := KeySpec{Name: "new", GroupID: float64(43), IPWhitelist: []string{"1.2.3.4"}, IPBlacklist: []string{"9.9.9.9"}, Quota: float64(0)}
	k, err := c.CreateKey(context.Background(), "tok", spec)
	if err != nil || k.Key != "sk-new" {
		t.Fatalf("create failed: %+v %v", k, err)
	}
	if created["name"] != "new" || created["group_id"] != float64(43) {
		t.Fatalf("spec not copied: %+v", created)
	}
	wl, _ := created["ip_whitelist"].([]any)
	if len(wl) != 1 || wl[0] != "1.2.3.4" {
		t.Fatalf("whitelist not copied: %+v", created)
	}
	whitelist := []string{"5.6.7.8"}
	if err := c.UpdateKey(context.Background(), "tok", "2", KeyPatch{IPWhitelist: &whitelist}); err != nil {
		t.Fatal(err)
	}
	if err := c.DeleteKey(context.Background(), "tok", "2"); err != nil {
		t.Fatal(err)
	}
}

func TestSpecFromKeyCopiesAllAttributes(t *testing.T) {
	k := UpstreamKey{
		ID: "1", Key: "sk", Name: "orig", GroupID: float64(7),
		IPWhitelist: []string{"1.1.1.1"}, IPBlacklist: []string{"2.2.2.2"},
		Quota: float64(100), ExpiresAt: float64(999), RateLimit5H: float64(5),
		RateLimit1D: float64(10), RateLimit7D: float64(70),
	}
	spec := SpecFromKey(k, "renamed")
	if spec.Name != "renamed" || !reflect.DeepEqual(spec.IPWhitelist, k.IPWhitelist) ||
		!reflect.DeepEqual(spec.IPBlacklist, k.IPBlacklist) || spec.Quota != k.Quota ||
		spec.ExpiresAt != k.ExpiresAt || spec.RateLimit5H != k.RateLimit5H ||
		spec.RateLimit1D != k.RateLimit1D || spec.RateLimit7D != k.RateLimit7D {
		t.Fatalf("spec mismatch: %+v", spec)
	}
}

func TestUpstreamClassicCreateKeyFallsBackToList(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/token/":
			w.Write([]byte(`{"success":true,"data":"sk-classic"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/token/":
			w.Write([]byte(`{"success":true,"data":{"items":[{"id":31,"name":"classic-new","key":"sk-masked","status":1,"group":"default"}]}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	c := NewUpstreamGateway("newapi", srv.URL)
	k, err := c.CreateKey(context.Background(), "tok", KeySpec{Name: "classic-new", GroupID: "default"})
	if err != nil {
		t.Fatal(err)
	}
	if k.ID != "31" || k.Name != "classic-new" || k.Key != "sk-classic" || k.Status != "active" {
		t.Fatalf("unexpected created key: %+v", k)
	}
}
