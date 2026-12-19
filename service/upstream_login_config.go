package service

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"
)

// UpstreamLoginConfig describes the public login challenge settings of an
// upstream console (currently Cloudflare Turnstile).
type UpstreamLoginConfig struct {
	UpstreamType     string `json:"upstream_type"`
	TurnstileEnabled bool   `json:"turnstile_enabled"`
	TurnstileSiteKey string `json:"turnstile_site_key,omitempty"`
	Provider         string `json:"provider,omitempty"`
}

func fetchUpstreamPublicJSON(ctx context.Context, baseURL, path string) map[string]any {
	client := &http.Client{Timeout: 15 * time.Second}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(baseURL, "/")+path, nil)
	if err != nil {
		return nil
	}
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil
	}
	var root map[string]any
	if json.Unmarshal(body, &root) != nil {
		return nil
	}
	if data, ok := root["data"].(map[string]any); ok {
		// Merge root fields first so nested data wins.
		merged := make(map[string]any, len(root)+len(data))
		for k, v := range root {
			merged[k] = v
		}
		for k, v := range data {
			merged[k] = v
		}
		return merged
	}
	return root
}

func mapBoolValue(m map[string]any, keys ...string) bool {
	for _, key := range keys {
		v, ok := m[key]
		if !ok || v == nil {
			continue
		}
		switch t := v.(type) {
		case bool:
			return t
		case string:
			s := strings.ToLower(strings.TrimSpace(t))
			return s == "true" || s == "1" || s == "yes" || s == "on"
		case float64:
			return t != 0
		}
	}
	return false
}

func mapStringValue(m map[string]any, keys ...string) string {
	for _, key := range keys {
		if v, ok := m[key].(string); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// DetectUpstreamLoginConfig probes an upstream's unauthenticated public
// settings to find whether its login form requires Turnstile and which site
// key the widget should use.
func DetectUpstreamLoginConfig(ctx context.Context, baseURL, kind string) *UpstreamLoginConfig {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if !strings.HasPrefix(baseURL, "http://") && !strings.HasPrefix(baseURL, "https://") {
		baseURL = "https://" + baseURL
	}
	cfg := &UpstreamLoginConfig{UpstreamType: kind}
	if kind == "" || kind == UpstreamKindCustom {
		detected := DetectUpstream(ctx, baseURL, "", "")
		if detected != nil && detected.Kind != UpstreamKindCustom {
			kind = detected.Kind
			cfg.UpstreamType = kind
		}
	}

	parseTurnstile := func(settings map[string]any) bool {
		enabled := mapBoolValue(settings, "turnstile_enabled", "turnstile_check", "enable_turnstile", "turnstile_required")
		key := mapStringValue(settings, "turnstile_site_key", "turnstile_sitekey", "site_key")
		if enabled || key != "" {
			cfg.TurnstileEnabled = enabled && key != ""
			cfg.TurnstileSiteKey = key
			cfg.Provider = "turnstile"
			return true
		}
		return false
	}

	if kind == UpstreamKindSub2API {
		if settings := fetchUpstreamPublicJSON(ctx, baseURL, "/api/v1/settings/public"); settings != nil {
			if parseTurnstile(settings) {
				return cfg
			}
		}
	}
	if settings := fetchUpstreamPublicJSON(ctx, baseURL, "/api/status"); settings != nil {
		if parseTurnstile(settings) {
			return cfg
		}
	}
	if kind != UpstreamKindNewAPI && kind != UpstreamKindOneAPI {
		if settings := fetchUpstreamPublicJSON(ctx, baseURL, "/api/v1/settings/public"); settings != nil {
			parseTurnstile(settings)
		}
	}
	return cfg
}
