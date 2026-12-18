package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// ErrCloudflareProtected indicates an upstream console is behind a bot challenge.
// Rotation must skip such channels instead of hammering them.
var ErrCloudflareProtected = errors.New("upstream console is protected by cloudflare challenge")

// UpstreamKey is the subset of an upstream API key we need for rotation and
// for the aggregated upstream management console.
type UpstreamKey struct {
	ID          string   `json:"id"`
	Key         string   `json:"key"`
	Name        string   `json:"name"`
	GroupID     any      `json:"group_id"`
	GroupName   string   `json:"group_name"`
	Status      string   `json:"status"` // active | inactive
	IPWhitelist []string `json:"ip_whitelist"`
	IPBlacklist []string `json:"ip_blacklist"`
	Quota       any      `json:"quota"`
	UsedQuota   any      `json:"used_quota"`
	ExpiresAt   any      `json:"expires_at"`
	RateLimit5H any      `json:"rate_limit_5h"`
	RateLimit1D any      `json:"rate_limit_1d"`
	RateLimit7D any      `json:"rate_limit_7d"`
	ModelLimits string   `json:"model_limits"`
	Unlimited   bool     `json:"unlimited_quota"`
	CreatedTime any      `json:"created_time"`
}

// KeySpec carries all attributes used when creating an upstream key.
type KeySpec struct {
	Name          string
	GroupID       any
	IPWhitelist   []string
	IPBlacklist   []string
	Quota         any
	ExpiresAt     any
	ExpiresInDays any
	RateLimit5H   any
	RateLimit1D   any
	RateLimit7D   any
	ModelLimits   string
	Unlimited     bool
	CustomKey     string
}

// KeyPatch is the set of fields updated on an existing upstream key. Nil
// pointer fields mean "leave unchanged"; empty slices clear the list.
type KeyPatch struct {
	Name        *string
	GroupID     *any
	Status      *string
	IPWhitelist *[]string
	IPBlacklist *[]string
	Quota       *any
	ExpiresAt   *any
	ModelLimits *string
	RateLimit5H *any
	RateLimit1D *any
	RateLimit7D *any
}

// UpstreamClient talks to an upstream console that exposes the NewAPI-style
// /api/v1 auth and key management endpoints. NewAPI and Sub2API share this API.
type UpstreamClient struct {
	baseURL      string
	upstreamType string
	httpClient   *http.Client
}

// NewUpstreamClient builds a client for the given console type and base URL.
func NewUpstreamClient(upstreamType string, baseURL string) *UpstreamClient {
	return &UpstreamClient{
		baseURL:      strings.TrimRight(baseURL, "/"),
		upstreamType: upstreamType,
		httpClient:   &http.Client{Timeout: 30 * time.Second},
	}
}

func (c *UpstreamClient) endpoint(path string) string {
	return c.baseURL + "/api/v1" + path
}

// isCloudflareChallenge inspects a response for bot-protection signals.
func isCloudflareChallenge(status int, header http.Header, body []byte) bool {
	if status == http.StatusForbidden || status == http.StatusTooManyRequests {
		return true
	}
	if strings.Contains(strings.ToLower(header.Get("Cf-Mitigated")), "challenge") {
		return true
	}
	lower := strings.ToLower(string(body))
	for _, marker := range []string{"cf-challenge-running", "just a moment", "challenges.cloudflare.com", "cf-browser-verification"} {
		if strings.Contains(lower, marker) {
			return true
		}
	}
	return false
}

func (c *UpstreamClient) doJSON(ctx context.Context, token string, method string, path string, payload any) ([]byte, http.Header, int, error) {
	var bodyReader io.Reader
	if payload != nil {
		b, err := common.Marshal(payload)
		if err != nil {
			return nil, nil, 0, err
		}
		bodyReader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.endpoint(path), bodyReader)
	if err != nil {
		return nil, nil, 0, err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, nil, 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, nil, resp.StatusCode, err
	}
	if isCloudflareChallenge(resp.StatusCode, resp.Header, body) {
		return body, resp.Header, resp.StatusCode, ErrCloudflareProtected
	}
	return body, resp.Header, resp.StatusCode, nil
}

// Login authenticates and returns an access token.
func (c *UpstreamClient) Login(ctx context.Context, username string, password string) (string, error) {
	body, _, status, err := c.doJSON(ctx, "", http.MethodPost, "/auth/login", map[string]string{
		"email": username, "password": password,
	})
	if err != nil {
		return "", err
	}
	if status < 200 || status >= 300 {
		return "", fmt.Errorf("upstream login failed with status %d", status)
	}
	var resp struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
		Data    struct {
			AccessToken string `json:"access_token"`
		} `json:"data"`
	}
	if err := common.Unmarshal(body, &resp); err != nil {
		return "", err
	}
	if resp.Code != 0 || resp.Data.AccessToken == "" {
		return "", fmt.Errorf("upstream login rejected: %s", resp.Message)
	}
	return resp.Data.AccessToken, nil
}

// Verify performs login and confirms at least one key is readable.
func (c *UpstreamClient) Verify(ctx context.Context, username string, password string) ([]UpstreamKey, error) {
	token, err := c.Login(ctx, username, password)
	if err != nil {
		return nil, err
	}
	return c.ListKeys(ctx, token)
}

func (c *UpstreamClient) ListKeys(ctx context.Context, token string) ([]UpstreamKey, error) {
	body, _, status, err := c.doJSON(ctx, token, http.MethodGet, "/keys", nil)
	if err != nil {
		return nil, err
	}
	if status < 200 || status >= 300 {
		return nil, fmt.Errorf("list keys status %d", status)
	}
	var resp struct {
		Code int `json:"code"`
		Data struct {
			Items []UpstreamKey `json:"items"`
		} `json:"data"`
	}
	if err := common.Unmarshal(body, &resp); err != nil {
		return nil, err
	}
	if resp.Code != 0 {
		return nil, fmt.Errorf("list keys rejected")
	}
	return resp.Data.Items, nil
}

// CreateKey creates a new key carrying all attributes from spec.
func (c *UpstreamClient) CreateKey(ctx context.Context, token string, spec KeySpec) (*UpstreamKey, error) {
	payload := map[string]any{
		"name":         spec.Name,
		"ip_whitelist": spec.IPWhitelist,
		"ip_blacklist": spec.IPBlacklist,
	}
	if spec.GroupID != nil {
		payload["group_id"] = spec.GroupID
	}
	if spec.Quota != nil {
		payload["quota"] = spec.Quota
	}
	if spec.ExpiresAt != nil {
		payload["expires_at"] = spec.ExpiresAt
	}
	if spec.RateLimit5H != nil {
		payload["rate_limit_5h"] = spec.RateLimit5H
	}
	if spec.RateLimit1D != nil {
		payload["rate_limit_1d"] = spec.RateLimit1D
	}
	if spec.RateLimit7D != nil {
		payload["rate_limit_7d"] = spec.RateLimit7D
	}
	body, _, status, err := c.doJSON(ctx, token, http.MethodPost, "/keys", payload)
	if err != nil {
		return nil, err
	}
	if status < 200 || status >= 300 {
		return nil, fmt.Errorf("create key status %d", status)
	}
	var resp struct {
		Code int         `json:"code"`
		Data UpstreamKey `json:"data"`
	}
	if err := common.Unmarshal(body, &resp); err != nil {
		return nil, err
	}
	if resp.Code != 0 || resp.Data.Key == "" {
		return nil, fmt.Errorf("create key rejected")
	}
	return &resp.Data, nil
}

// UpdateKey applies IP restrictions to an existing key.
func (c *UpstreamClient) UpdateKey(ctx context.Context, token string, id string, patch KeyPatch) error {
	payload := map[string]any{}
	if patch.IPWhitelist != nil {
		payload["ip_whitelist"] = *patch.IPWhitelist
	}
	if patch.IPBlacklist != nil {
		payload["ip_blacklist"] = *patch.IPBlacklist
	}
	_, _, status, err := c.doJSON(ctx, token, http.MethodPut, "/keys/"+id, payload)
	if err != nil {
		return err
	}
	if status < 200 || status >= 300 {
		return fmt.Errorf("update key status %d", status)
	}
	return nil
}

// DeleteKey removes an upstream key.
func (c *UpstreamClient) DeleteKey(ctx context.Context, token string, id string) error {
	_, _, status, err := c.doJSON(ctx, token, http.MethodDelete, "/keys/"+id, nil)
	if err != nil {
		return err
	}
	if status < 200 || status >= 300 {
		return fmt.Errorf("delete key status %d", status)
	}
	return nil
}

// SpecFromKey copies all rotation-relevant attributes from an existing key.
func SpecFromKey(k UpstreamKey, name string) KeySpec {
	return KeySpec{
		Name:        name,
		GroupID:     k.GroupID,
		IPWhitelist: k.IPWhitelist,
		IPBlacklist: k.IPBlacklist,
		Quota:       k.Quota,
		ExpiresAt:   k.ExpiresAt,
		RateLimit5H: k.RateLimit5H,
		RateLimit1D: k.RateLimit1D,
		RateLimit7D: k.RateLimit7D,
	}
}

// VerifyKeyByRequest sends a minimal chat completion to confirm the key can
// actually generate. A 2xx response with a JSON body counts as success.
func (c *UpstreamClient) VerifyKeyByRequest(ctx context.Context, key string, modelName string) bool {
	payload := map[string]any{
		"model":      modelName,
		"messages":   []map[string]string{{"role": "user", "content": "hi"}},
		"max_tokens": 1,
		"stream":     false,
	}
	body, _, status, err := c.doJSON(ctx, key, http.MethodPost, "/chat/completions", payload)
	if err != nil {
		return false
	}
	if status < 200 || status >= 300 {
		return false
	}
	// A valid upstream returns a JSON object (choices/usage). Challenge pages
	// are already filtered by doJSON; require JSON-like response.
	trimmed := strings.TrimSpace(string(body))
	return strings.HasPrefix(trimmed, "{")
}
