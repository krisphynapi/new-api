package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/cookiejar"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// ErrUpstreamUnsupported marks an operation the upstream console does not
// expose in a standard way (e.g. Sub2API has no public self-service password
// change endpoint in its panel API).
var ErrUpstreamUnsupported = errors.New("upstream console does not support this operation")

// UpstreamAccountInfo is the normalized profile fetched from an upstream
// console after login.
type UpstreamAccountInfo struct {
	Username       string `json:"username"`
	Email          string `json:"email"`
	Group          string `json:"group"`
	Balance        any    `json:"balance"`
	UsedQuota      any    `json:"used_quota"`
	FrozenBalance  any    `json:"frozen_balance"`
	TotalRecharged any    `json:"total_recharged"`
	RequestCount   any    `json:"request_count"`
}

// UpstreamGroup is a normalized upstream group with its multiplier.
type UpstreamGroup struct {
	ID               any    `json:"id"`
	Name             string `json:"name"`
	RateMultiplier   any    `json:"rate_multiplier"`
	CustomMultiplier any    `json:"custom_multiplier"`
}

// UpstreamModelEntry keeps a pricing/usage model record as raw data so the
// console can render upstream-specific fields without forcing a fixed shape.
type UpstreamModelEntry struct {
	ID   string         `json:"id"`
	Name string         `json:"name"`
	Raw  map[string]any `json:"raw"`
}

// UpstreamGateway talks to an upstream console regardless of whether it uses
// the New API / OneAPI classic panel or the Sub2API panel API.
type UpstreamGateway struct {
	baseURL    string
	kind       string
	flavor     string
	httpClient *http.Client
}

// cookieSessionToken marks a session authenticated through the cookie jar
// (ShareLLM-style cookie session) instead of a bearer token.
const cookieSessionToken = "__cookie_session__"

// NewUpstreamGateway builds a gateway for the recognized console kind. The
// client keeps a cookie jar so cookie-session consoles (ShareLLM) can use the
// session cookie issued by /user/login.
func NewUpstreamGateway(kind, baseURL string) *UpstreamGateway {
	jar, _ := cookiejar.New(nil)
	return &UpstreamGateway{
		kind:       kind,
		baseURL:    strings.TrimRight(baseURL, "/"),
		httpClient: &http.Client{Timeout: 30 * time.Second, Jar: jar},
	}
}

// AggregatorFlavor resolves which aggregated-marketplace shell the gateway
// talks to (yuyu | sharellm). Probed once per gateway instance from
// unauthenticated public endpoints.
func (g *UpstreamGateway) AggregatorFlavor(ctx context.Context) string {
	if g.kind != UpstreamKindAggregator {
		return ""
	}
	if g.flavor == "" {
		g.flavor = DetectAggregatorFlavor(ctx, g.baseURL, g.httpClient)
	}
	return g.flavor
}

// DetectAggregatorFlavor classifies an aggregated marketplace console behind
// baseURL. 鱼鱼 API exposes GET /api/v1/settings/public as `{code:0,data:{...}}`;
// everything else on the aggregator kind is treated as the ShareLLM shell.
func DetectAggregatorFlavor(ctx context.Context, baseURL string, client *http.Client) string {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/v1/settings/public", nil)
	if err != nil {
		return AggregatorFlavorShareLLM
	}
	resp, err := client.Do(req)
	if err != nil {
		return AggregatorFlavorShareLLM
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode == http.StatusOK {
		var env struct {
			Code json.RawMessage `json:"code"`
			Data map[string]any  `json:"data"`
		}
		if json.Unmarshal(body, &env) == nil && strings.Trim(strings.TrimSpace(string(env.Code)), `"`) == "0" && env.Data != nil {
			return AggregatorFlavorYuyu
		}
	}
	return AggregatorFlavorShareLLM
}

// isYuyu reports whether this gateway talks to the 鱼鱼 API (sub2api-shaped)
// aggregator shell.
func (g *UpstreamGateway) isYuyu(ctx context.Context) bool {
	return g.kind == UpstreamKindAggregator && g.AggregatorFlavor(ctx) == AggregatorFlavorYuyu
}

func (g *UpstreamGateway) apiPath(ctx context.Context, path string) string {
	if g.kind == UpstreamKindSub2API || g.isYuyu(ctx) {
		return g.baseURL + "/api/v1" + path
	}
	return g.baseURL + "/api" + path
}

type upstreamEnvelope struct {
	Code    json.RawMessage `json:"code"`
	Success bool            `json:"success"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data"`
}

// ok treats both shells as successes: sub2api-shaped panels answer with a
// numeric/string `code` (0 = success), classic New API panels with `success`.
func (e *upstreamEnvelope) ok() bool {
	code := strings.Trim(strings.TrimSpace(string(e.Code)), `"`)
	if code != "" && code != "null" {
		return code == "0"
	}
	return e.Success
}

// do performs a JSON request and returns the decoded data payload.
func (g *UpstreamGateway) do(ctx context.Context, token, method, path string, payload any) (json.RawMessage, int, error) {
	var reader io.Reader
	if payload != nil {
		b, err := common.Marshal(payload)
		if err != nil {
			return nil, 0, err
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, g.apiPath(ctx, path), reader)
	if err != nil {
		return nil, 0, err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" && token != cookieSessionToken {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, resp.StatusCode, err
	}
	if isCloudflareChallenge(resp.StatusCode, resp.Header, body) {
		return body, resp.StatusCode, ErrCloudflareProtected
	}
	var env upstreamEnvelope
	if err := common.Unmarshal(body, &env); err != nil {
		return body, resp.StatusCode, fmt.Errorf("upstream returned a non-JSON response (status %d)", resp.StatusCode)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || !env.ok() {
		msg := strings.TrimSpace(env.Message)
		if msg == "" {
			msg = fmt.Sprintf("upstream request rejected with status %d", resp.StatusCode)
		}
		return env.Data, resp.StatusCode, errors.New(msg)
	}
	return env.Data, resp.StatusCode, nil
}

// Login authenticates against the upstream panel and returns an access token.
func (g *UpstreamGateway) Login(ctx context.Context, username, password string) (string, error) {
	var body map[string]string
	var path string
	flavor := g.AggregatorFlavor(ctx)
	switch {
	case g.kind == UpstreamKindSub2API || g.isYuyu(ctx):
		path = "/auth/login"
		body = map[string]string{"email": username, "password": password}
	case g.kind == UpstreamKindAggregator && flavor == AggregatorFlavorShareLLM:
		// ShareLLM is a New API fork with Cloudflare Turnstile enforced on the
		// password login form; the turnstile token travels as a query parameter.
		path = "/user/login?turnstile="
		body = map[string]string{"username": username, "password": password}
	default:
		path = "/user/login"
		body = map[string]string{"username": username, "password": password}
	}
	data, _, err := g.do(ctx, "", http.MethodPost, path, body)
	if err != nil {
		return "", err
	}
	var parsed struct {
		AccessToken string `json:"access_token"`
	}
	if err := common.Unmarshal(data, &parsed); err != nil {
		return "", err
	}
	if parsed.AccessToken == "" {
		if g.kind == UpstreamKindAggregator && flavor == AggregatorFlavorShareLLM {
			// Cookie-session shells may not hand out a bearer token; the session
			// cookie captured in the jar authenticates subsequent calls.
			return cookieSessionToken, nil
		}
		return "", errors.New("upstream login did not return an access token")
	}
	return parsed.AccessToken, nil
}

// Account fetches the normalized upstream profile.
func (g *UpstreamGateway) Account(ctx context.Context, token string) (*UpstreamAccountInfo, error) {
	path := "/user/self"
	if g.kind == UpstreamKindSub2API || g.isYuyu(ctx) {
		path = "/auth/me"
	}
	data, _, err := g.do(ctx, token, http.MethodGet, path, nil)
	if err != nil {
		return nil, err
	}
	m := toMap(data)
	info := &UpstreamAccountInfo{
		Username:       asString(m["username"]),
		Email:          asString(m["email"]),
		Group:          asString(pickAny(m, "group", "role", "status")),
		Balance:        pickAny(m, "balance", "balance_usd", "wallet_balance", "credit_balance"),
		UsedQuota:      pickAny(m, "used_quota", "quota"),
		FrozenBalance:  m["frozen_balance"],
		TotalRecharged: m["total_recharged"],
		RequestCount:   m["request_count"],
	}
	if info.Username == "" {
		info.Username = asString(pickAny(m, "name", "nickname", "email"))
	}
	return info, nil
}

// ListKeys returns the normalized upstream key list.
func (g *UpstreamGateway) ListKeys(ctx context.Context, token string) ([]UpstreamKey, error) {
	path := "/token/"
	if g.kind == UpstreamKindSub2API || g.isYuyu(ctx) {
		path = "/keys"
	}
	data, _, err := g.do(ctx, token, http.MethodGet, path, nil)
	if err != nil {
		return nil, err
	}
	items := listFromData(data)
	keys := make([]UpstreamKey, 0, len(items))
	for _, item := range items {
		keys = append(keys, normalizeKey(toMap(item)))
	}
	return keys, nil
}

// CreateKey creates an upstream key from spec and returns the normalized result.
func (g *UpstreamGateway) CreateKey(ctx context.Context, token string, spec KeySpec) (*UpstreamKey, error) {
	if g.isYuyu(ctx) {
		payload := map[string]any{"name": spec.Name}
		if spec.CustomKey != "" {
			payload["custom_key"] = spec.CustomKey
		}
		if spec.IPWhitelist != nil {
			payload["ip_whitelist"] = spec.IPWhitelist
		}
		if spec.IPBlacklist != nil {
			payload["ip_blacklist"] = spec.IPBlacklist
		}
		if spec.Quota != nil {
			payload["quota"] = spec.Quota
		}
		if days, ok := yuyuExpiresInDays(spec); ok {
			payload["expires_in_days"] = days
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
		if limits := splitModelList(spec.ModelLimits); len(limits) > 0 {
			payload["allowed_models"] = limits
		}
		data, _, err := g.do(ctx, token, http.MethodPost, "/keys", payload)
		if err != nil {
			return nil, err
		}
		k := normalizeKey(toMap(data))
		return &k, nil
	}
	if g.kind == UpstreamKindSub2API {
		payload := map[string]any{"name": spec.Name}
		if spec.GroupID != nil {
			payload["group_id"] = spec.GroupID
		}
		if spec.CustomKey != "" {
			payload["custom_key"] = spec.CustomKey
		}
		if spec.IPWhitelist != nil {
			payload["ip_whitelist"] = spec.IPWhitelist
		}
		if spec.IPBlacklist != nil {
			payload["ip_blacklist"] = spec.IPBlacklist
		}
		if spec.Quota != nil {
			payload["quota"] = spec.Quota
		}
		if spec.ExpiresAt != nil {
			payload["expires_at"] = spec.ExpiresAt
		}
		if spec.ExpiresInDays != nil {
			payload["expires_in_days"] = spec.ExpiresInDays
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
		data, _, err := g.do(ctx, token, http.MethodPost, "/keys", payload)
		if err != nil {
			return nil, err
		}
		k := normalizeKey(toMap(data))
		return &k, nil
	}

	// New API / OneAPI classic token payload.
	payload := map[string]any{
		"name":                 spec.Name,
		"unlimited_quota":      spec.Unlimited,
		"model_limits_enabled": spec.ModelLimits != "",
		"model_limits":         spec.ModelLimits,
	}
	if spec.GroupID != nil {
		payload["group"] = spec.GroupID
	}
	if len(spec.IPWhitelist) > 0 {
		payload["allow_ips"] = strings.Join(spec.IPWhitelist, ",")
	}
	if spec.Quota != nil {
		payload["remain_quota"] = spec.Quota
	}
	if spec.ExpiresAt != nil {
		payload["expired_time"] = spec.ExpiresAt
	}
	data, _, err := g.do(ctx, token, http.MethodPost, "/token/", payload)
	if err != nil {
		return nil, err
	}
	// Classic responses may wrap the token under data.token.
	k := normalizeKey(unwrapToken(toMap(data)))
	return &k, nil
}

// UpdateKey applies patch to an existing upstream key.
func (g *UpstreamGateway) UpdateKey(ctx context.Context, token, keyID string, patch KeyPatch) (*UpstreamKey, error) {
	if g.isYuyu(ctx) {
		payload := map[string]any{}
		if patch.Name != nil {
			payload["name"] = *patch.Name
		}
		if patch.Status != nil {
			status := "active"
			if *patch.Status == "inactive" {
				status = "inactive"
			}
			payload["status"] = status
		}
		if patch.IPWhitelist != nil {
			payload["ip_whitelist"] = *patch.IPWhitelist
		}
		if patch.IPBlacklist != nil {
			payload["ip_blacklist"] = *patch.IPBlacklist
		}
		if patch.Quota != nil {
			payload["quota"] = *patch.Quota
		}
		if patch.ExpiresAt != nil {
			payload["expires_at"] = *patch.ExpiresAt
		}
		if patch.RateLimit5H != nil {
			payload["rate_limit_5h"] = *patch.RateLimit5H
		}
		if patch.RateLimit1D != nil {
			payload["rate_limit_1d"] = *patch.RateLimit1D
		}
		if patch.RateLimit7D != nil {
			payload["rate_limit_7d"] = *patch.RateLimit7D
		}
		if patch.ModelLimits != nil {
			// yuyu stores model restrictions as an allowed_models array; an empty
			// list lifts the restriction.
			payload["allowed_models"] = append([]string{}, splitModelList(*patch.ModelLimits)...)
		}
		data, _, err := g.do(ctx, token, http.MethodPut, "/keys/"+keyID, payload)
		if err != nil {
			return nil, err
		}
		k := normalizeKey(toMap(data))
		if k.ID == "" {
			k.ID = keyID
		}
		return &k, nil
	}
	if g.kind == UpstreamKindSub2API {
		payload := map[string]any{}
		if patch.Name != nil {
			payload["name"] = *patch.Name
		}
		if patch.GroupID != nil {
			payload["group_id"] = *patch.GroupID
		}
		if patch.Status != nil {
			payload["status"] = *patch.Status
		}
		if patch.IPWhitelist != nil {
			payload["ip_whitelist"] = *patch.IPWhitelist
		}
		if patch.IPBlacklist != nil {
			payload["ip_blacklist"] = *patch.IPBlacklist
		}
		if patch.Quota != nil {
			payload["quota"] = *patch.Quota
		}
		if patch.ExpiresAt != nil {
			payload["expires_at"] = *patch.ExpiresAt
		}
		if patch.RateLimit5H != nil {
			payload["rate_limit_5h"] = *patch.RateLimit5H
		}
		if patch.RateLimit1D != nil {
			payload["rate_limit_1d"] = *patch.RateLimit1D
		}
		if patch.RateLimit7D != nil {
			payload["rate_limit_7d"] = *patch.RateLimit7D
		}
		data, _, err := g.do(ctx, token, http.MethodPut, "/keys/"+keyID, payload)
		if err != nil {
			return nil, err
		}
		k := normalizeKey(toMap(data))
		return &k, nil
	}

	// Classic token update: body carries the id and the changed fields.
	payload := map[string]any{"id": keyID}
	if patch.Name != nil {
		payload["name"] = *patch.Name
	}
	if patch.GroupID != nil {
		payload["group"] = *patch.GroupID
	}
	if patch.Status != nil {
		payload["status"] = 1
		if *patch.Status == "inactive" {
			payload["status"] = 0
		}
	}
	if patch.IPWhitelist != nil {
		payload["allow_ips"] = strings.Join(*patch.IPWhitelist, ",")
	}
	if patch.Quota != nil {
		payload["remain_quota"] = *patch.Quota
	}
	if patch.ExpiresAt != nil {
		payload["expired_time"] = *patch.ExpiresAt
	}
	if patch.ModelLimits != nil {
		payload["model_limits"] = *patch.ModelLimits
		payload["model_limits_enabled"] = *patch.ModelLimits != ""
	}
	data, _, err := g.do(ctx, token, http.MethodPut, "/token/", payload)
	if err != nil {
		return nil, err
	}
	k := normalizeKey(unwrapToken(toMap(data)))
	return &k, nil
}

// DeleteKey removes an upstream key.
func (g *UpstreamGateway) DeleteKey(ctx context.Context, token, keyID string) error {
	path := "/token/" + keyID
	if g.kind == UpstreamKindSub2API || g.isYuyu(ctx) {
		path = "/keys/" + keyID
	}
	_, _, err := g.do(ctx, token, http.MethodDelete, path, nil)
	return err
}

// Groups returns the upstream groups with their multipliers.
func (g *UpstreamGateway) Groups(ctx context.Context, token string) ([]UpstreamGroup, error) {
	if g.isYuyu(ctx) {
		// 鱼鱼 API keys carry per-key routing preferences rather than groups.
		return []UpstreamGroup{}, nil
	}
	if g.kind == UpstreamKindSub2API {
		data, _, err := g.do(ctx, token, http.MethodGet, "/groups/available", nil)
		if err != nil {
			return nil, err
		}
		rates, _, err := g.do(ctx, token, http.MethodGet, "/groups/rates", nil)
		if err != nil {
			rates = nil
		}
		rateMap := toMap(rates)
		items := listFromData(data)
		groups := make([]UpstreamGroup, 0, len(items))
		for _, item := range items {
			m := toMap(item)
			id := m["id"]
			groups = append(groups, UpstreamGroup{
				ID:               id,
				Name:             asString(m["name"]),
				RateMultiplier:   m["rate_multiplier"],
				CustomMultiplier: rateMap[fmt.Sprintf("%v", id)],
			})
		}
		return groups, nil
	}

	// Classic: group_ratio from pricing; group names from /user/groups.
	pricing, _, err := g.do(ctx, token, http.MethodGet, "/pricing", nil)
	if err != nil {
		return nil, err
	}
	pricingMap := toMap(pricing)
	groupRatio := toMap(pricingMap["group_ratio"])
	listData, _, err := g.do(ctx, token, http.MethodGet, "/user/groups", nil)
	if err != nil {
		listData = nil
	}
	items := listFromData(listData)
	groups := make([]UpstreamGroup, 0, len(groupRatio))
	seen := map[string]bool{}
	for _, item := range items {
		m := toMap(item)
		name := asString(m["name"])
		if name == "" {
			continue
		}
		seen[name] = true
		groups = append(groups, UpstreamGroup{
			ID:             name,
			Name:           name,
			RateMultiplier: groupRatio[name],
		})
	}
	for name, ratio := range groupRatio {
		if !seen[name] {
			groups = append(groups, UpstreamGroup{ID: name, Name: name, RateMultiplier: ratio})
		}
	}
	return groups, nil
}

// Models returns upstream model pricing or model usage records.
func (g *UpstreamGateway) Models(ctx context.Context, token string) ([]UpstreamModelEntry, error) {
	if g.kind == UpstreamKindSub2API {
		data, _, err := g.do(ctx, token, http.MethodGet, "/usage/dashboard/models", nil)
		if err != nil {
			return nil, err
		}
		return modelEntries(listFromData(data)), nil
	}
	if g.isYuyu(ctx) {
		data, _, err := g.do(ctx, token, http.MethodGet, "/keys/models?include_brand=1", nil)
		if err != nil {
			return nil, err
		}
		return modelEntries(listFromData(data)), nil
	}
	data, _, err := g.do(ctx, token, http.MethodGet, "/pricing", nil)
	if err != nil {
		return nil, err
	}
	return modelEntries(listFromData(data)), nil
}

// Usage returns the upstream usage statistics in upstream-specific shape.
func (g *UpstreamGateway) Usage(ctx context.Context, token string) (any, error) {
	path := "/log/self/stat"
	if g.kind == UpstreamKindSub2API {
		path = "/usage/stats"
	}
	if g.isYuyu(ctx) {
		path = "/usage/stats?period=today"
	}
	data, _, err := g.do(ctx, token, http.MethodGet, path, nil)
	if err != nil {
		return nil, err
	}
	var raw any
	_ = common.Unmarshal(data, &raw)
	return raw, nil
}

// ChangePassword updates the upstream account password.
func (g *UpstreamGateway) ChangePassword(ctx context.Context, token, oldPassword, newPassword string) error {
	if g.kind == UpstreamKindSub2API {
		return ErrUpstreamUnsupported
	}
	if g.isYuyu(ctx) {
		payload := map[string]any{"old_password": oldPassword, "new_password": newPassword}
		_, _, err := g.do(ctx, token, http.MethodPut, "/user/password", payload)
		return err
	}
	payload := map[string]any{"password": newPassword, "original_password": oldPassword}
	_, _, err := g.do(ctx, token, http.MethodPut, "/user/self", payload)
	return err
}

// ---- normalization helpers ----

func pickAny(m map[string]any, keys ...string) any {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			return v
		}
	}
	return nil
}

func toMap(v any) map[string]any {
	if v == nil {
		return map[string]any{}
	}
	var m map[string]any
	switch t := v.(type) {
	case map[string]any:
		m = t
	case json.RawMessage:
		_ = common.Unmarshal(t, &m)
	case []byte:
		_ = common.Unmarshal(t, &m)
	default:
		if b, err := common.Marshal(v); err == nil {
			_ = common.Unmarshal(b, &m)
		}
	}
	if m == nil {
		return map[string]any{}
	}
	return m
}

func listFromData(data json.RawMessage) []any {
	if len(data) == 0 {
		return nil
	}
	var direct []any
	if err := common.Unmarshal(data, &direct); err == nil {
		return direct
	}
	m := toMap(data)
	if items, ok := m["items"]; ok {
		if arr, ok := items.([]any); ok {
			return arr
		}
	}
	if items, ok := m["records"]; ok {
		if arr, ok := items.([]any); ok {
			return arr
		}
	}
	return nil
}

func unwrapToken(m map[string]any) map[string]any {
	if inner, ok := m["token"]; ok {
		if innerMap, ok := inner.(map[string]any); ok {
			return innerMap
		}
	}
	return m
}

func normalizeKey(m map[string]any) UpstreamKey {
	k := UpstreamKey{
		ID:          asString(m["id"]),
		Key:         asString(m["key"]),
		Name:        asString(m["name"]),
		GroupName:   asString(m["group_name"]),
		IPWhitelist: toStringList(pickAny(m, "ip_whitelist", "allow_ips")),
		IPBlacklist: toStringList(m["ip_blacklist"]),
		Quota:       pickAny(m, "quota", "remain_quota"),
		UsedQuota:   m["used_quota"],
		ExpiresAt:   pickAny(m, "expires_at", "expired_time"),
		RateLimit5H: m["rate_limit_5h"],
		RateLimit1D: m["rate_limit_1d"],
		RateLimit7D: m["rate_limit_7d"],
		ModelLimits: asString(m["model_limits"]),
		Unlimited:   asBool(m["unlimited_quota"]),
		CreatedTime: m["created_time"],
	}
	if k.ModelLimits == "" {
		if models := toStringList(m["allowed_models"]); len(models) > 0 {
			k.ModelLimits = strings.Join(models, ",")
		}
	}
	if gid := m["group_id"]; gid != nil {
		k.GroupID = gid
	} else if gid := m["group"]; gid != nil {
		k.GroupID = gid
	}
	switch status := m["status"].(type) {
	case string:
		if status == "" {
			k.Status = "active"
		} else {
			k.Status = status
		}
	case float64:
		if status == 1 {
			k.Status = "active"
		} else {
			k.Status = "inactive"
		}
	case int:
		if status == 1 {
			k.Status = "active"
		} else {
			k.Status = "inactive"
		}
	default:
		k.Status = "active"
	}
	return k
}

func modelEntries(items []any) []UpstreamModelEntry {
	entries := make([]UpstreamModelEntry, 0, len(items))
	for _, item := range items {
		if s, ok := item.(string); ok && s != "" {
			entries = append(entries, UpstreamModelEntry{ID: s, Name: s, Raw: map[string]any{"id": s, "name": s}})
			continue
		}
		m := toMap(item)
		id := asString(m["id"])
		name := asString(m["model_name"])
		if name == "" {
			name = asString(m["name"])
		}
		if id == "" {
			id = name
		}
		entries = append(entries, UpstreamModelEntry{ID: id, Name: name, Raw: m})
	}
	return entries
}

func asString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case int:
		return strconv.Itoa(t)
	case bool:
		return strconv.FormatBool(t)
	default:
		return ""
	}
}

func asBool(v any) bool {
	switch t := v.(type) {
	case bool:
		return t
	case float64:
		return t != 0
	case int:
		return t != 0
	case string:
		return t == "true" || t == "1"
	default:
		return false
	}
}

func toStringList(v any) []string {
	if v == nil {
		return nil
	}
	switch t := v.(type) {
	case []string:
		return t
	case []any:
		out := make([]string, 0, len(t))
		for _, item := range t {
			if s := asString(item); s != "" {
				out = append(out, s)
			}
		}
		return out
	case string:
		if strings.TrimSpace(t) == "" {
			return nil
		}
		parts := strings.Split(t, ",")
		out := make([]string, 0, len(parts))
		for _, p := range parts {
			if s := strings.TrimSpace(p); s != "" {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}

// splitModelList splits a comma-separated model limit string into a slice.
func splitModelList(raw string) []string {
	out := []string{}
	for _, part := range strings.Split(raw, ",") {
		if name := strings.TrimSpace(part); name != "" {
			out = append(out, name)
		}
	}
	return out
}

// yuyuExpiresInDays converts the dashboard expiry input into the
// expires_in_days field the 鱼鱼 API key creation endpoint expects.
func yuyuExpiresInDays(spec KeySpec) (int, bool) {
	if spec.ExpiresInDays != nil {
		if n, ok := intValue(spec.ExpiresInDays); ok {
			return n, true
		}
	}
	if spec.ExpiresAt == nil {
		return 0, false
	}
	ts, ok := parseExpiryTime(spec.ExpiresAt)
	if !ok {
		return 0, false
	}
	if ts.IsZero() {
		return 0, false
	}
	days := int(math.Ceil(time.Until(ts).Hours() / 24))
	if days < 1 {
		days = 1
	}
	return days, true
}

func intValue(v any) (int, bool) {
	switch t := v.(type) {
	case int:
		return t, true
	case int64:
		return int(t), true
	case float64:
		return int(t), true
	case json.Number:
		if n, err := t.Int64(); err == nil {
			return int(n), true
		}
	case string:
		if n, err := strconv.Atoi(strings.TrimSpace(t)); err == nil {
			return n, true
		}
	}
	return 0, false
}

// parseExpiryTime accepts unix seconds, RFC3339 or "2006-01-02[ 15:04:05]".
func parseExpiryTime(v any) (time.Time, bool) {
	switch t := v.(type) {
	case float64:
		if t <= 0 {
			return time.Time{}, true
		}
		return time.Unix(int64(t), 0), true
	case int:
		if t <= 0 {
			return time.Time{}, true
		}
		return time.Unix(int64(t), 0), true
	case int64:
		if t <= 0 {
			return time.Time{}, true
		}
		return time.Unix(t, 0), true
	case string:
		s := strings.TrimSpace(t)
		if s == "" {
			return time.Time{}, false
		}
		if n, err := strconv.ParseInt(s, 10, 64); err == nil {
			if n <= 0 {
				return time.Time{}, true
			}
			return time.Unix(n, 0), true
		}
		for _, layout := range []string{time.RFC3339, "2006-01-02 15:04:05", "2006-01-02T15:04:05", "2006-01-02"} {
			if ts, err := time.ParseInLocation(layout, s, time.Local); err == nil {
				return ts, true
			}
		}
	}
	return time.Time{}, false
}
