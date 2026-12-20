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
	"net/url"
	"sort"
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
	Username       string  `json:"username"`
	DisplayName    string  `json:"display_name,omitempty"`
	Email          string  `json:"email"`
	Group          string  `json:"group"`
	Role           any     `json:"role,omitempty"`
	Status         any     `json:"status,omitempty"`
	Quota          any     `json:"quota,omitempty"`
	Balance        any     `json:"balance"`
	UsedQuota      any     `json:"used_quota"`
	FrozenBalance  any     `json:"frozen_balance"`
	TotalRecharged any     `json:"total_recharged"`
	RequestCount   any     `json:"request_count"`
	AffCode        string  `json:"aff_code,omitempty"`
	AffQuota       any     `json:"aff_quota,omitempty"`
	AffCount       any     `json:"aff_count,omitempty"`
	QuotaUnit      float64 `json:"quota_unit,omitempty"`
	Kind           string  `json:"kind,omitempty"`
	Flavor         string  `json:"flavor,omitempty"`
}

// UpstreamGroup is a normalized upstream group with its multiplier.
type UpstreamGroup struct {
	ID               any    `json:"id"`
	Name             string `json:"name"`
	Description      string `json:"description,omitempty"`
	RateMultiplier   any    `json:"rate_multiplier"`
	CustomMultiplier any    `json:"custom_multiplier"`
}

// UpstreamModelEntry is a normalized model pricing record. Raw keeps the
// original upstream fields for forward compatibility, while the typed fields
// below let the console render pricing without guessing.
type UpstreamModelEntry struct {
	ID                 string         `json:"id"`
	Name               string         `json:"name"`
	Vendor             string         `json:"vendor,omitempty"`
	Description        string         `json:"description,omitempty"`
	Icon               string         `json:"icon,omitempty"`
	Tags               string         `json:"tags,omitempty"`
	QuotaType          any            `json:"quota_type,omitempty"`
	ModelRatio         any            `json:"model_ratio,omitempty"`
	CompletionRatio    any            `json:"completion_ratio,omitempty"`
	CacheRatio         any            `json:"cache_ratio,omitempty"`
	ModelPrice         any            `json:"model_price,omitempty"`
	EnableGroups       []string       `json:"enable_groups,omitempty"`
	SupportedEndpoints []string       `json:"supported_endpoint_types,omitempty"`
	OwnerBy            string         `json:"owner_by,omitempty"`
	Raw                map[string]any `json:"-"`
}

// UpstreamPricing bundles the model catalogue with group multipliers and
// vendor metadata returned by the classic /pricing endpoint.
type UpstreamPricing struct {
	Models       []UpstreamModelEntry `json:"models"`
	GroupRatio   map[string]any       `json:"group_ratio"`
	Vendors      []map[string]any     `json:"vendors,omitempty"`
	UsableGroups map[string]any       `json:"usable_groups,omitempty"`
	QuotaUnit    float64              `json:"quota_unit,omitempty"`
}

// UpstreamLogQuery holds the filters accepted by the upstream usage log proxy.
type UpstreamLogQuery struct {
	Page           int
	PageSize       int
	ModelName      string
	TokenName      string
	Group          string
	Type           string
	StartTimestamp int64
	EndTimestamp   int64
	Period         string
	APIKeyID       string
}

// UpstreamLogEntry is one normalized usage record.
type UpstreamLogEntry struct {
	ID               any    `json:"id,omitempty"`
	CreatedAt        int64  `json:"created_at"`
	Type             any    `json:"type,omitempty"`
	ModelName        string `json:"model_name"`
	TokenName        string `json:"token_name,omitempty"`
	KeyName          string `json:"key_name,omitempty"`
	Group            string `json:"group,omitempty"`
	Channel          any    `json:"channel,omitempty"`
	PromptTokens     int    `json:"prompt_tokens"`
	CompletionTokens int    `json:"completion_tokens"`
	Quota            any    `json:"quota,omitempty"`
	Cost             any    `json:"cost,omitempty"`
	Content          string `json:"content,omitempty"`
	RequestID        string `json:"request_id,omitempty"`
	IP               string `json:"ip,omitempty"`
	IsStream         bool   `json:"is_stream,omitempty"`
	DurationMS       any    `json:"duration_ms,omitempty"`
	Status           any    `json:"status,omitempty"`
}

// UpstreamLogPage is a paginated usage log response.
type UpstreamLogPage struct {
	Items    []UpstreamLogEntry `json:"items"`
	Total    int64              `json:"total"`
	Page     int                `json:"page"`
	PageSize int                `json:"page_size"`
}

// UpstreamUsageStats is the normalized usage summary for a period.
type UpstreamUsageStats struct {
	Period           string  `json:"period"`
	Quota            any     `json:"quota,omitempty"`
	Cost             any     `json:"cost,omitempty"`
	RequestCount     any     `json:"request_count,omitempty"`
	PromptTokens     any     `json:"prompt_tokens,omitempty"`
	CompletionTokens any     `json:"completion_tokens,omitempty"`
	TotalTokens      any     `json:"total_tokens,omitempty"`
	RPM              any     `json:"rpm,omitempty"`
	TPM              any     `json:"tpm,omitempty"`
	QPM              any     `json:"qpm,omitempty"`
	Balance          any     `json:"balance,omitempty"`
	QuotaUnit        float64 `json:"quota_unit,omitempty"`
}

// UpstreamGateway talks to an upstream console regardless of whether it uses
// the New API / OneAPI classic panel or the Sub2API panel API.
type UpstreamGateway struct {
	baseURL    string
	kind       string
	flavor     string
	httpClient *http.Client

	// reauth is installed by the persisted-session layer so a request that
	// hits HTTP 401 can refresh the access token once and transparently retry.
	reauth func(ctx context.Context, failedToken string) (string, error)
}

// SetReauth installs the callback used to refresh an expired or revoked
// access token. The callback must be safe for concurrent use.
func (g *UpstreamGateway) SetReauth(fn func(ctx context.Context, failedToken string) (string, error)) {
	g.reauth = fn
}

// cookieSessionToken marks a session authenticated through the cookie jar
// (ShareLLM-style cookie session) instead of a bearer token.
const cookieSessionToken = "__cookie_session__"

// upstreamCookieHeaderTokenPrefix wraps a manually captured browser Cookie
// header so the gateway knows to send it as a Cookie header instead of a
// bearer Authorization token.
const upstreamCookieHeaderTokenPrefix = "__cookie_header__:"

// NormalizeUpstreamSessionCookie accepts pasted browser request headers (a
// Cookie header, optionally preceded/followed by New-Api-User) or a bare
// session cookie value. It returns the Cookie value on the first line and
// optional extra request headers (one per line, "Name: value"). New API checks
// New-Api-User for session-cookie authentication, while OneAPI does not.
func NormalizeUpstreamSessionCookie(raw string) string {
	text := strings.ReplaceAll(strings.TrimSpace(raw), "\r", "")
	if text == "" {
		return ""
	}
	lines := strings.Split(text, "\n")
	var cookieParts []string
	var extraHeaders []string
	for _, rawLine := range lines {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		lower := strings.ToLower(line)
		switch {
		case strings.HasPrefix(lower, "cookie:"):
			value := strings.TrimSpace(line[len("cookie:"):])
			if value != "" {
				cookieParts = append(cookieParts, value)
			}
		case strings.HasPrefix(lower, "new-api-user:"):
			value := strings.TrimSpace(line[len("new-api-user:"):])
			if value != "" {
				extraHeaders = append(extraHeaders, "New-Api-User: "+value)
			}
		case strings.Contains(line, "="):
			cookieParts = append(cookieParts, line)
		default:
			cookieParts = append(cookieParts, "session="+line)
		}
	}
	cookie := strings.TrimSpace(strings.Join(cookieParts, "; "))
	cookie = strings.TrimSuffix(cookie, ";")
	if cookie == "" {
		return ""
	}
	linesOut := []string{cookie}
	linesOut = append(linesOut, extraHeaders...)
	return strings.Join(linesOut, "\n")
}

// UpstreamCookieAuthToken wraps a captured login Cookie for gateway calls.
func UpstreamCookieAuthToken(cookie string) string {
	return upstreamCookieHeaderTokenPrefix + NormalizeUpstreamSessionCookie(cookie)
}

func applyUpstreamRequestAuth(req *http.Request, token string) {
	if token == "" || token == cookieSessionToken {
		return
	}
	if strings.HasPrefix(token, upstreamCookieHeaderTokenPrefix) {
		credential := strings.TrimPrefix(token, upstreamCookieHeaderTokenPrefix)
		parts := strings.Split(credential, "\n")
		if cookie := strings.TrimSpace(parts[0]); cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		for _, extra := range parts[1:] {
			if name, value, ok := strings.Cut(strings.TrimSpace(extra), ":"); ok {
				if name = strings.TrimSpace(name); name != "" {
					req.Header.Set(name, strings.TrimSpace(value))
				}
			}
		}
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)
}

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

// do performs a JSON request and returns the decoded data payload. On HTTP 401
// it asks the installed reauth callback for a fresh token and retries once.
func (g *UpstreamGateway) do(ctx context.Context, token, method, path string, payload any) (json.RawMessage, int, error) {
	data, status, err := g.doOnce(ctx, token, method, path, payload)
	if status == http.StatusUnauthorized && token != "" && token != cookieSessionToken && g.reauth != nil {
		if fresh, rerr := g.reauth(ctx, token); rerr == nil && fresh != "" && fresh != token {
			return g.doOnce(ctx, fresh, method, path, payload)
		}
	}
	return data, status, err
}

func (g *UpstreamGateway) doOnce(ctx context.Context, token, method, path string, payload any) (json.RawMessage, int, error) {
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
	applyUpstreamRequestAuth(req, token)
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

// doRoot performs a JSON request and returns the full top-level envelope map
// (needed by endpoints such as /pricing that return metadata beside data).
func (g *UpstreamGateway) doRoot(ctx context.Context, token, method, path string, payload any) (map[string]any, error) {
	root, status, err := g.doRootOnce(ctx, token, method, path, payload)
	if status == http.StatusUnauthorized && token != "" && token != cookieSessionToken && g.reauth != nil {
		if fresh, rerr := g.reauth(ctx, token); rerr == nil && fresh != "" && fresh != token {
			root, _, err = g.doRootOnce(ctx, fresh, method, path, payload)
		}
	}
	return root, err
}

func (g *UpstreamGateway) doRootOnce(ctx context.Context, token, method, path string, payload any) (map[string]any, int, error) {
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
	applyUpstreamRequestAuth(req, token)
	resp, err := g.httpClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, 0, err
	}
	if isCloudflareChallenge(resp.StatusCode, resp.Header, body) {
		return nil, resp.StatusCode, ErrCloudflareProtected
	}
	var root map[string]any
	if err := common.Unmarshal(body, &root); err != nil {
		return nil, resp.StatusCode, fmt.Errorf("upstream returned a non-JSON response (status %d)", resp.StatusCode)
	}
	code := strings.Trim(strings.TrimSpace(asString(root["code"])), `"`)
	ok := false
	if code != "" && code != "null" {
		ok = code == "0"
	} else {
		ok = asBool(root["success"])
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || !ok {
		msg := strings.TrimSpace(asString(root["message"]))
		if msg == "" {
			msg = fmt.Sprintf("upstream request rejected with status %d", resp.StatusCode)
		}
		return nil, resp.StatusCode, errors.New(msg)
	}
	return root, resp.StatusCode, nil
}

// UpstreamLoginOptions carries challenge material required by some panels.
type UpstreamLoginOptions struct {
	TurnstileToken string
}

// UpstreamLoginResult is the persisted authentication material returned by a
// panel login or token refresh.
type UpstreamLoginResult struct {
	Token         string
	RefreshToken  string
	ExpiresIn     int64
	TokenType     string
	CookieSession bool
}

func parseTokenExpiresIn(v any) int64 {
	switch n := v.(type) {
	case float64:
		return int64(n)
	case int64:
		return n
	case int:
		return int64(n)
	case string:
		var parsed int64
		for _, ch := range strings.TrimSpace(n) {
			if ch < '0' || ch > '9' {
				return 0
			}
			parsed = parsed*10 + int64(ch-'0')
		}
		return parsed
	}
	return 0
}

func parseUpstreamLoginResult(data json.RawMessage, cookieFallback bool) (*UpstreamLoginResult, error) {
	var parsed struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    any    `json:"expires_in"`
		TokenType    string `json:"token_type"`
	}
	if len(data) > 0 && string(data) != "null" {
		if err := common.Unmarshal(data, &parsed); err != nil {
			return nil, err
		}
	}
	if parsed.AccessToken == "" {
		if cookieFallback {
			// Cookie-session shells may not hand out a bearer token; the session
			// cookie captured in the jar authenticates subsequent calls.
			return &UpstreamLoginResult{Token: cookieSessionToken, CookieSession: true}, nil
		}
		return nil, errors.New("upstream login did not return an access token")
	}
	return &UpstreamLoginResult{
		Token:        parsed.AccessToken,
		RefreshToken: parsed.RefreshToken,
		ExpiresIn:    parseTokenExpiresIn(parsed.ExpiresIn),
		TokenType:    parsed.TokenType,
	}, nil
}

// Login authenticates against the upstream panel and returns an access token.
func (g *UpstreamGateway) Login(ctx context.Context, username, password string) (string, error) {
	res, err := g.LoginWithOptions(ctx, username, password, UpstreamLoginOptions{})
	if err != nil {
		return "", err
	}
	return res.Token, nil
}

// LoginWithOptions authenticates against the upstream panel, forwarding a
// Turnstile token when the panel requires one, and returns the full session
// material (including refresh token when the panel issues one).
func (g *UpstreamGateway) LoginWithOptions(ctx context.Context, username, password string, opts UpstreamLoginOptions) (*UpstreamLoginResult, error) {
	flavor := g.AggregatorFlavor(ctx)
	sub2 := g.kind == UpstreamKindSub2API || g.isYuyu(ctx)
	var payload map[string]any
	path := "/user/login"
	cookieFallback := false
	switch {
	case sub2:
		path = "/auth/login"
		payload = map[string]any{"email": username, "password": password}
		if strings.TrimSpace(opts.TurnstileToken) != "" {
			payload["turnstile_token"] = strings.TrimSpace(opts.TurnstileToken)
		}
	case g.kind == UpstreamKindAggregator && flavor == AggregatorFlavorShareLLM:
		// ShareLLM is a New API fork with Cloudflare Turnstile enforced on the
		// password login form; the turnstile token travels as a query parameter.
		cookieFallback = true
		payload = map[string]any{"username": username, "password": password}
		if strings.TrimSpace(opts.TurnstileToken) != "" {
			path = "/user/login?turnstile=" + url.QueryEscape(strings.TrimSpace(opts.TurnstileToken))
		}
	default:
		// Classic New API / One API authenticate with a session cookie. Newer
		// New API builds also return a bearer access_token; older New API and
		// stock OneAPI return only the user object, so keep the cookie jar
		// session as the fallback credential.
		cookieFallback = true
		payload = map[string]any{"username": username, "password": password}
		if strings.TrimSpace(opts.TurnstileToken) != "" {
			// Classic New API / One API validate Turnstile from the query string.
			path = "/user/login?turnstile=" + url.QueryEscape(strings.TrimSpace(opts.TurnstileToken))
		}
	}
	data, _, err := g.do(ctx, "", http.MethodPost, path, payload)
	if err != nil {
		return nil, err
	}
	return parseUpstreamLoginResult(data, cookieFallback)
}

// RefreshToken exchanges a Sub2API-style refresh token for a new access token.
func (g *UpstreamGateway) RefreshToken(ctx context.Context, refreshToken string) (*UpstreamLoginResult, error) {
	if g.kind != UpstreamKindSub2API && !g.isYuyu(ctx) {
		return nil, errors.New("upstream does not support token refresh")
	}
	if strings.TrimSpace(refreshToken) == "" {
		return nil, errors.New("upstream refresh token is empty")
	}
	data, _, err := g.do(ctx, "", http.MethodPost, "/auth/refresh", map[string]any{
		"refresh_token": refreshToken,
	})
	if err != nil {
		return nil, err
	}
	res, err := parseUpstreamLoginResult(data, false)
	if err != nil {
		return nil, err
	}
	if res.RefreshToken == "" {
		res.RefreshToken = refreshToken
	}
	return res, nil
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
		Username:       asString(pickAny(m, "username", "name", "nickname", "email")),
		DisplayName:    asString(pickAny(m, "display_name", "nickname")),
		Email:          asString(m["email"]),
		Group:          asString(pickAny(m, "group", "user_group")),
		Role:           m["role"],
		Status:         m["status"],
		Quota:          pickAny(m, "quota", "balance", "balance_usd", "wallet_balance", "credit_balance"),
		Balance:        pickAny(m, "balance", "balance_usd", "wallet_balance", "credit_balance"),
		UsedQuota:      m["used_quota"],
		FrozenBalance:  m["frozen_balance"],
		TotalRecharged: pickAny(m, "total_recharged", "total_topup", "total_recharge"),
		RequestCount:   pickAny(m, "request_count", "requests", "total_requests"),
		AffCode:        asString(m["aff_code"]),
		AffQuota:       m["aff_quota"],
		AffCount:       m["aff_count"],
		QuotaUnit:      500000,
		Kind:           g.kind,
	}
	switch {
	case g.isYuyu(ctx):
		info.QuotaUnit = 1
		info.Flavor = AggregatorFlavorYuyu
	case g.kind == UpstreamKindSub2API:
		info.QuotaUnit = 1
	case g.kind == UpstreamKindAggregator:
		info.Flavor = AggregatorFlavorShareLLM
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
	// Classic responses may wrap the token under data.token, or return the
	// plaintext key while omitting id/name. Fall back to the fresh key list so
	// the caller always receives a usable id and name.
	k := normalizeKey(unwrapToken(toMap(data)))
	if k.Key == "" {
		raw := toMap(data)
		if tokenStr, ok := raw["token"].(string); ok {
			k.Key = strings.TrimSpace(tokenStr)
		}
	}
	if k.Key == "" && len(data) > 0 {
		var plain string
		if err := common.Unmarshal(data, &plain); err == nil && strings.HasPrefix(strings.TrimSpace(plain), "sk-") {
			k.Key = strings.TrimSpace(plain)
		}
	}
	if k.Name == "" {
		k.Name = spec.Name
	}
	if k.GroupID == nil {
		k.GroupID = spec.GroupID
	}
	if k.ID == "" {
		if keys, listErr := g.ListKeys(ctx, token); listErr == nil {
			for _, item := range keys {
				if item.Name != spec.Name {
					continue
				}
				if k.Key != "" {
					item.Key = k.Key
				}
				k = item
				break
			}
		}
	}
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
	if g.kind == UpstreamKindSub2API || g.isYuyu(ctx) {
		groups, err := g.sub2AvailableGroups(ctx, token)
		if err == nil && len(groups) > 0 {
			return groups, nil
		}
		// Fallback: derive the group list from the model plaza payload
		// (/api/v1/model-plaza). Consoles without /groups/available (or
		// restricted to it) still expose their visible groups there.
		if plazaGroups, plazaErr := g.sub2PlazaGroups(ctx, token); plazaErr == nil && len(plazaGroups) > 0 {
			return plazaGroups, nil
		}
		if g.kind == UpstreamKindSub2API {
			if err != nil {
				return nil, err
			}
			return groups, nil
		}
		// 鱼鱼 API keys carry per-key routing preferences rather than groups.
		return []UpstreamGroup{}, nil
	}

	// Classic: group_ratio lives beside data in /pricing; /user/groups answers
	// an object map keyed by group name ({name: {desc, ratio}}).
	pricingRoot, err := g.doRoot(ctx, token, http.MethodGet, "/pricing", nil)
	if err != nil {
		return nil, err
	}
	groupRatio := toMap(pricingRoot["group_ratio"])
	groupsData, _, err := g.do(ctx, token, http.MethodGet, "/user/groups", nil)
	if err != nil {
		groupsData = nil
	}
	byName := map[string]UpstreamGroup{}
	add := func(name string, ratio, desc any) {
		if name == "" {
			return
		}
		if ratio == nil {
			ratio = groupRatio[name]
		}
		descStr := asString(desc)
		if prev, ok := byName[name]; ok {
			if prev.RateMultiplier == nil {
				prev.RateMultiplier = ratio
			}
			if prev.Description == "" {
				prev.Description = descStr
			}
			byName[name] = prev
			return
		}
		byName[name] = UpstreamGroup{
			ID:             name,
			Name:           name,
			Description:    descStr,
			RateMultiplier: ratio,
		}
	}
	if m, ok := groupsDataObject(groupsData); ok {
		for name, raw := range m {
			info := toMap(raw)
			ratio := pickAny(info, "ratio", "rate_multiplier")
			desc := pickAny(info, "desc", "description")
			add(name, ratio, desc)
		}
	} else {
		for _, item := range listFromData(groupsData) {
			m := toMap(item)
			add(asString(pickAny(m, "name", "group", "id")), pickAny(m, "ratio", "rate_multiplier"), pickAny(m, "desc", "description"))
		}
	}
	for name := range groupRatio {
		add(name, nil, nil)
	}
	groups := make([]UpstreamGroup, 0, len(byName))
	for _, group := range byName {
		groups = append(groups, group)
	}
	sortUpstreamGroups(groups)
	return groups, nil
}

func groupsDataObject(data json.RawMessage) (map[string]any, bool) {
	if len(data) == 0 {
		return nil, false
	}
	var m map[string]any
	if err := common.Unmarshal(data, &m); err != nil || m == nil {
		return nil, false
	}
	if _, hasItems := m["items"]; hasItems {
		return nil, false
	}
	if _, hasRecords := m["records"]; hasRecords {
		return nil, false
	}
	return m, true
}

func sortUpstreamGroups(groups []UpstreamGroup) {
	for i := 1; i < len(groups); i++ {
		for j := i; j > 0 && groups[j].Name < groups[j-1].Name; j-- {
			groups[j], groups[j-1] = groups[j-1], groups[j]
		}
	}
}

// sub2AvailableGroups reads the Sub2API group list from /groups/available and
// merges the user-specific rate overrides from /groups/rates.
func (g *UpstreamGateway) sub2AvailableGroups(ctx context.Context, token string) ([]UpstreamGroup, error) {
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
			Description:      asString(pickAny(m, "description", "desc")),
			RateMultiplier:   m["rate_multiplier"],
			CustomMultiplier: rateMap[fmt.Sprintf("%v", id)],
		})
	}
	return groups, nil
}

// sub2PlazaData fetches the Sub2API model plaza payload (/api/v1/model-plaza,
// the API behind the /model-plaza web page). The response lists the groups
// visible to the signed-in account, each carrying its multiplier and the
// models available in that group with their effective pricing.
func (g *UpstreamGateway) sub2PlazaData(ctx context.Context, token string) ([]any, error) {
	data, _, err := g.do(ctx, token, http.MethodGet, "/model-plaza", nil)
	if err != nil {
		return nil, err
	}
	m := toMap(data)
	raw, ok := m["groups"].([]any)
	if !ok || len(raw) == 0 {
		return nil, errors.New("model plaza returned no groups")
	}
	return raw, nil
}

// sub2PlazaGroups maps the model plaza group list to normalized groups.
func (g *UpstreamGateway) sub2PlazaGroups(ctx context.Context, token string) ([]UpstreamGroup, error) {
	rawGroups, err := g.sub2PlazaData(ctx, token)
	if err != nil {
		return nil, err
	}
	groups := make([]UpstreamGroup, 0, len(rawGroups))
	for _, raw := range rawGroups {
		m := toMap(raw)
		name := strings.TrimSpace(asString(pickAny(m, "name", "group")))
		if name == "" {
			continue
		}
		groups = append(groups, UpstreamGroup{
			ID:             pickAny(m, "id", "group_id"),
			Name:           name,
			Description:    asString(pickAny(m, "description", "desc")),
			RateMultiplier: pickAny(m, "user_rate_multiplier", "display_rate_multiplier", "rate_multiplier"),
		})
	}
	sortUpstreamGroups(groups)
	return groups, nil
}

// sub2PlazaPricing flattens the model plaza response into the console's
// pricing catalogue. Models are de-duplicated by name across groups while
// keeping every group name in EnableGroups.
func (g *UpstreamGateway) sub2PlazaPricing(ctx context.Context, token string) (*UpstreamPricing, error) {
	rawGroups, err := g.sub2PlazaData(ctx, token)
	if err != nil {
		return nil, err
	}
	out := &UpstreamPricing{Models: []UpstreamModelEntry{}, GroupRatio: map[string]any{}, QuotaUnit: 1}
	type plazaModelAcc struct {
		entry  UpstreamModelEntry
		groups map[string]struct{}
	}
	acc := map[string]*plazaModelAcc{}
	order := make([]string, 0)
	for _, rawGroup := range rawGroups {
		gm := toMap(rawGroup)
		groupName := strings.TrimSpace(asString(pickAny(gm, "name", "group")))
		if groupName != "" {
			factor := 1.0
			if v, ok := floatValue(pickAny(gm, "user_rate_multiplier", "display_rate_multiplier", "rate_multiplier")); ok && v > 0 {
				factor = v
			}
			out.GroupRatio[groupName] = factor
		}
		modelsRaw, _ := gm["models"].([]any)
		for _, rawModel := range modelsRaw {
			mm := toMap(rawModel)
			name := strings.TrimSpace(asString(pickAny(mm, "name", "model_name", "id")))
			if name == "" {
				continue
			}
			item, exists := acc[name]
			if !exists {
				item = &plazaModelAcc{entry: sub2PlazaModelEntry(name, mm), groups: map[string]struct{}{}}
				acc[name] = item
				order = append(order, name)
			}
			if groupName != "" {
				item.groups[groupName] = struct{}{}
			}
		}
	}
	for _, name := range order {
		item := acc[name]
		groups := make([]string, 0, len(item.groups))
		for group := range item.groups {
			groups = append(groups, group)
		}
		sort.Strings(groups)
		item.entry.EnableGroups = groups
		out.Models = append(out.Models, item.entry)
	}
	sort.SliceStable(out.Models, func(i, j int) bool { return out.Models[i].Name < out.Models[j].Name })
	if len(out.Models) == 0 && len(out.GroupRatio) == 0 {
		return nil, errors.New("model plaza returned an empty catalogue")
	}
	return out, nil
}

// sub2PlazaModelEntry converts one model plaza model entry into the New API
// ratio convention (ratio 1 = $2/M input tokens) or a fixed per-request price
// so the console renders it the same way as classic consoles.
func sub2PlazaModelEntry(name string, m map[string]any) UpstreamModelEntry {
	entry := UpstreamModelEntry{
		ID:     name,
		Name:   name,
		Vendor: asString(pickAny(m, "platform", "vendor")),
		Raw:    m,
	}
	pricing := toMap(pickAny(m, "pricing", "official_pricing"))
	if len(pricing) == 0 {
		return entry
	}
	billingMode := strings.ToLower(strings.TrimSpace(asString(pricing["billing_mode"])))
	perRequest, hasPerRequest := floatValue(pickAny(pricing, "per_request_price", "fixed_price"))
	inputPrice, hasInput := floatValue(pricing["input_price"])
	outputPrice, hasOutput := floatValue(pricing["output_price"])
	cacheRead, hasCacheRead := floatValue(pickAny(pricing, "cache_read_price", "cache_price"))
	fixed := hasPerRequest && perRequest > 0 &&
		(!hasInput || inputPrice <= 0 || billingMode == "image" || billingMode == "per_request")
	if fixed {
		entry.QuotaType = 1
		entry.ModelPrice = perRequest
		return entry
	}
	if !hasInput || inputPrice <= 0 {
		if hasPerRequest && perRequest > 0 {
			entry.QuotaType = 1
			entry.ModelPrice = perRequest
		}
		return entry
	}
	entry.QuotaType = 0
	entry.ModelRatio = inputPrice * 500000 // USD/token -> New API ratio ($2/M = 1)
	if hasOutput && outputPrice > 0 {
		entry.CompletionRatio = outputPrice / inputPrice
	}
	if hasCacheRead && cacheRead > 0 {
		entry.CacheRatio = cacheRead / inputPrice
	}
	return entry
}

// yuyuKeyModels lists the models exposed by the 鱼鱼 API key-model endpoint.
func (g *UpstreamGateway) yuyuKeyModels(ctx context.Context, token string) ([]UpstreamModelEntry, error) {
	data, _, err := g.do(ctx, token, http.MethodGet, "/keys/models?include_brand=1", nil)
	if err != nil {
		return nil, err
	}
	items := listFromData(data)
	if len(items) == 0 {
		items = listFromAnyMap(data)
	}
	return modelEntries(items), nil
}

// fillGroupRatio maps upstream groups to their effective multiplier so
// per-group price change tracking works the same way as New API.
func (g *UpstreamGateway) fillGroupRatio(ctx context.Context, token string, result *UpstreamPricing) {
	if result == nil {
		return
	}
	if result.GroupRatio == nil {
		result.GroupRatio = map[string]any{}
	}
	groups, err := g.Groups(ctx, token)
	if err != nil {
		return
	}
	for _, group := range groups {
		factor, ok := floatValue(group.CustomMultiplier)
		if !ok {
			factor, ok = floatValue(group.RateMultiplier)
		}
		if !ok || factor <= 0 {
			factor = 1
		}
		if name := strings.TrimSpace(group.Name); name != "" {
			result.GroupRatio[name] = factor
		}
	}
}

// Pricing returns the upstream model catalogue with group multipliers and
// vendor metadata.
func (g *UpstreamGateway) Pricing(ctx context.Context, token string) (*UpstreamPricing, error) {
	result := &UpstreamPricing{Models: []UpstreamModelEntry{}, GroupRatio: map[string]any{}, QuotaUnit: 500000}
	if g.kind == UpstreamKindSub2API {
		result.QuotaUnit = 1
		// Preferred: the model plaza endpoint (/api/v1/model-plaza) carries both
		// the visible groups with their multipliers and every group's model
		// catalogue. /usage/dashboard/models only lists models already used in
		// the account's usage records and is empty for fresh accounts.
		if plaza, err := g.sub2PlazaPricing(ctx, token); err == nil && (len(plaza.Models) > 0 || len(plaza.GroupRatio) > 0) {
			return plaza, nil
		}
		// Fallback for consoles with the model plaza disabled: the 鱼鱼
		// API-shaped model list, then the legacy usage-derived model list.
		if models, err := g.yuyuKeyModels(ctx, token); err == nil && len(models) > 0 {
			result.Models = models
			g.fillGroupRatio(ctx, token, result)
			return result, nil
		}
		if data, _, err := g.do(ctx, token, http.MethodGet, "/usage/dashboard/models", nil); err == nil {
			items := listFromData(data)
			if len(items) == 0 {
				items = listFromAnyMap(data)
			}
			result.Models = modelEntries(items)
		}
		g.fillGroupRatio(ctx, token, result)
		return result, nil
	}
	if g.isYuyu(ctx) {
		result.QuotaUnit = 1
		if models, err := g.yuyuKeyModels(ctx, token); err == nil && len(models) > 0 {
			result.Models = models
			g.fillGroupRatio(ctx, token, result)
			return result, nil
		}
		if plaza, err := g.sub2PlazaPricing(ctx, token); err == nil && (len(plaza.Models) > 0 || len(plaza.GroupRatio) > 0) {
			return plaza, nil
		}
		g.fillGroupRatio(ctx, token, result)
		return result, nil
	}

	root, err := g.doRoot(ctx, token, http.MethodGet, "/pricing", nil)
	if err != nil {
		return nil, err
	}
	result.GroupRatio = toMap(root["group_ratio"])
	result.UsableGroups = toMap(root["usable_group"])
	if rawVendors, ok := root["vendors"].([]any); ok {
		for _, item := range rawVendors {
			if m := toMap(item); len(m) > 0 {
				result.Vendors = append(result.Vendors, m)
			}
		}
	}
	rawData, _ := common.Marshal(root["data"])
	result.Models = modelEntries(listFromData(rawData))
	if len(result.Models) == 0 {
		// Some forks return models nested under data.models.
		dataMap := toMap(root["data"])
		for _, key := range []string{"models", "items", "list", "records"} {
			if arr, ok := dataMap[key].([]any); ok && len(arr) > 0 {
				result.Models = modelEntries(arr)
				break
			}
		}
	}
	return result, nil
}

// Models returns upstream model pricing entries.
func (g *UpstreamGateway) Models(ctx context.Context, token string) ([]UpstreamModelEntry, error) {
	pricing, err := g.Pricing(ctx, token)
	if err != nil {
		return nil, err
	}
	return pricing.Models, nil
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

// UsageSummary returns a normalized usage summary for the requested period.
func (g *UpstreamGateway) UsageSummary(ctx context.Context, token, period string) (*UpstreamUsageStats, error) {
	if period == "" {
		period = "today"
	}
	stats := &UpstreamUsageStats{Period: period, QuotaUnit: 500000}
	if g.isYuyu(ctx) {
		stats.QuotaUnit = 1
		data, _, err := g.do(ctx, token, http.MethodGet, "/usage/stats?period="+url.QueryEscape(period), nil)
		if err != nil {
			return nil, err
		}
		m := toMap(data)
		stats.Quota = pickAny(m, "total_cost", "cost", "quota", "spent")
		stats.Cost = pickAny(m, "total_cost", "cost")
		stats.RequestCount = pickAny(m, "request_count", "requests", "total_requests", "count")
		stats.PromptTokens = pickAny(m, "prompt_tokens", "input_tokens")
		stats.CompletionTokens = pickAny(m, "completion_tokens", "output_tokens")
		stats.TotalTokens = pickAny(m, "total_tokens", "tokens")
		stats.RPM = m["rpm"]
		stats.TPM = m["tpm"]
		return stats, nil
	}
	if g.kind == UpstreamKindSub2API {
		stats.QuotaUnit = 1
	}
	params := url.Values{}
	now := time.Now()
	switch period {
	case "7d":
		params.Set("start_timestamp", strconv.FormatInt(now.AddDate(0, 0, -7).Unix(), 10))
	case "30d":
		params.Set("start_timestamp", strconv.FormatInt(now.AddDate(0, 0, -30).Unix(), 10))
	case "today":
		y, mo, d := now.Date()
		params.Set("start_timestamp", strconv.FormatInt(time.Date(y, mo, d, 0, 0, 0, 0, now.Location()).Unix(), 10))
	}
	params.Set("end_timestamp", strconv.FormatInt(now.Unix(), 10))
	params.Set("type", "2")
	path := "/log/self/stat"
	if g.kind == UpstreamKindSub2API {
		path = "/usage/stats"
	}
	data, _, err := g.do(ctx, token, http.MethodGet, path+"?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	m := toMap(data)
	stats.Quota = pickAny(m, "quota", "total_cost", "cost")
	stats.Cost = pickAny(m, "total_cost", "cost")
	stats.RequestCount = pickAny(m, "total", "count", "request_count")
	stats.RPM = m["rpm"]
	stats.TPM = m["tpm"]
	stats.QPM = m["qpm"]
	return stats, nil
}

// Logs returns a page of normalized usage records from the upstream console.
func (g *UpstreamGateway) Logs(ctx context.Context, token string, query UpstreamLogQuery) (*UpstreamLogPage, error) {
	if query.Page <= 0 {
		query.Page = 1
	}
	if query.PageSize <= 0 || query.PageSize > 100 {
		query.PageSize = 20
	}
	page := &UpstreamLogPage{Items: []UpstreamLogEntry{}, Page: query.Page, PageSize: query.PageSize}
	if g.kind == UpstreamKindSub2API {
		// Stock Sub2API serves usage records from /api/v1/usage with
		// page/page_size, model, api_key_id, group_id and date filters.
		params := url.Values{}
		params.Set("page", strconv.Itoa(query.Page))
		params.Set("page_size", strconv.Itoa(query.PageSize))
		if query.APIKeyID != "" {
			params.Set("api_key_id", query.APIKeyID)
		}
		if query.ModelName != "" {
			params.Set("model", query.ModelName)
		}
		if query.Group != "" {
			if groups, gerr := g.Groups(ctx, token); gerr == nil {
				for _, group := range groups {
					if strings.EqualFold(strings.TrimSpace(group.Name), strings.TrimSpace(query.Group)) {
						if id := strings.TrimSpace(asString(group.ID)); id != "" {
							params.Set("group_id", id)
						}
						break
					}
				}
			}
		}
		if query.StartTimestamp > 0 {
			params.Set("start_date", time.Unix(query.StartTimestamp, 0).Format("2006-01-02"))
		}
		if query.EndTimestamp > 0 {
			params.Set("end_date", time.Unix(query.EndTimestamp, 0).Format("2006-01-02"))
		}
		if data, _, err := g.do(ctx, token, http.MethodGet, "/usage?"+params.Encode(), nil); err == nil {
			raw, _ := common.Marshal(data)
			fillLogPage(page, raw)
			return page, nil
		}
	}
	if g.isYuyu(ctx) {
		params := url.Values{}
		params.Set("page", strconv.Itoa(query.Page))
		params.Set("page_size", strconv.Itoa(query.PageSize))
		if query.APIKeyID != "" {
			params.Set("api_key_id", query.APIKeyID)
		}
		if query.StartTimestamp > 0 {
			params.Set("start_date", time.Unix(query.StartTimestamp, 0).Format("2006-01-02"))
		}
		if query.EndTimestamp > 0 {
			params.Set("end_date", time.Unix(query.EndTimestamp, 0).Format("2006-01-02"))
		}
		data, _, err := g.do(ctx, token, http.MethodGet, "/usage?"+params.Encode(), nil)
		if err != nil {
			return nil, err
		}
		raw, _ := common.Marshal(data)
		fillLogPage(page, raw)
		return page, nil
	}

	params := url.Values{}
	params.Set("p", strconv.Itoa(query.Page))
	params.Set("page_size", strconv.Itoa(query.PageSize))
	if query.ModelName != "" {
		params.Set("model_name", query.ModelName)
	}
	if query.TokenName != "" {
		params.Set("token_name", query.TokenName)
	}
	if query.Group != "" {
		params.Set("group", query.Group)
	}
	if query.Type != "" {
		params.Set("type", query.Type)
	}
	if query.StartTimestamp > 0 {
		params.Set("start_timestamp", strconv.FormatInt(query.StartTimestamp, 10))
	}
	if query.EndTimestamp > 0 {
		params.Set("end_timestamp", strconv.FormatInt(query.EndTimestamp, 10))
	}
	path := "/log/self"
	if g.kind == UpstreamKindSub2API {
		path = "/usage/logs"
	}
	data, _, err := g.do(ctx, token, http.MethodGet, path+"?"+params.Encode(), nil)
	if err != nil {
		return nil, err
	}
	raw, _ := common.Marshal(data)
	fillLogPage(page, raw)
	return page, nil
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
		id := asString(pickAny(m, "id", "model_name", "model_id", "name"))
		name := asString(pickAny(m, "model_name", "name", "id", "model_id"))
		if id == "" {
			id = name
		}
		if name == "" {
			name = id
		}
		entry := UpstreamModelEntry{
			ID:                 id,
			Name:               name,
			Vendor:             asString(pickAny(m, "vendor", "brand", "owner", "owner_by", "vendor_name")),
			Description:        asString(pickAny(m, "description", "desc")),
			Icon:               asString(m["icon"]),
			Tags:               stringifyTags(m["tags"]),
			QuotaType:          m["quota_type"],
			ModelRatio:         pickAny(m, "model_ratio", "input_ratio", "ratio", "multiplier"),
			CompletionRatio:    pickAny(m, "completion_ratio", "output_ratio"),
			CacheRatio:         pickAny(m, "cache_ratio", "cache_read_ratio"),
			ModelPrice:         pickAny(m, "model_price", "price", "unit_price", "fixed_price"),
			EnableGroups:       toStringList(pickAny(m, "enable_groups", "groups")),
			SupportedEndpoints: toStringList(pickAny(m, "supported_endpoint_types", "supported_endpoints", "endpoints")),
			OwnerBy:            asString(m["owner_by"]),
			Raw:                m,
		}
		entries = append(entries, entry)
	}
	return entries
}

func stringifyTags(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case []any:
		parts := make([]string, 0, len(t))
		for _, item := range t {
			if s := asString(item); s != "" {
				parts = append(parts, s)
			}
		}
		return strings.Join(parts, ",")
	default:
		return asString(v)
	}
}

// listFromAnyMap falls back to scanning a map payload for a list of models.
func listFromAnyMap(data json.RawMessage) []any {
	m := toMap(data)
	for _, key := range []string{"models", "items", "list", "records", "data", "brands", "model_list"} {
		switch t := m[key].(type) {
		case []any:
			if len(t) > 0 {
				return t
			}
		case map[string]any:
			for _, v := range t {
				if arr, ok := v.([]any); ok && len(arr) > 0 {
					return arr
				}
			}
		}
	}
	return nil
}

// fillLogPage parses logs from either classic New API ({items,total,page}) or
// aggregator payloads (items/records/list or flat arrays).
func fillLogPage(page *UpstreamLogPage, raw json.RawMessage) {
	m := toMap(raw)
	items := listFromData(raw)
	if len(items) == 0 {
		for _, key := range []string{"list", "data", "logs", "usage", "rows"} {
			if arr, ok := m[key].([]any); ok && len(arr) > 0 {
				items = arr
				break
			}
		}
	}
	page.Items = make([]UpstreamLogEntry, 0, len(items))
	for _, item := range items {
		page.Items = append(page.Items, normalizeLogEntry(toMap(item)))
	}
	if total, ok := intValue(pickAny(m, "total", "count")); ok {
		page.Total = int64(total)
	}
	if totalFloat, ok := floatValue(pickAny(m, "total", "count")); ok {
		page.Total = int64(totalFloat)
	}
	if len(items) > 0 && page.Total == 0 {
		page.Total = int64(page.PageSize)
		if len(items) < page.PageSize && page.Page == 1 {
			page.Total = int64(len(items))
		}
	}
}

func normalizeLogEntry(m map[string]any) UpstreamLogEntry {
	entry := UpstreamLogEntry{
		ID:               pickAny(m, "id", "request_id", "log_id"),
		CreatedAt:        int64Value(pickAny(m, "created_at", "created_time", "timestamp", "time", "request_time")),
		Type:             m["type"],
		ModelName:        asString(pickAny(m, "model_name", "model", "model_id")),
		TokenName:        asString(pickAny(m, "token_name", "token")),
		KeyName:          asString(pickAny(m, "key_name", "api_key_name", "api_key")),
		Group:            asString(m["group"]),
		Channel:          pickAny(m, "channel", "channel_id", "channel_name", "vendor"),
		PromptTokens:     int(int64Value(pickAny(m, "prompt_tokens", "input_tokens", "prompt"))),
		CompletionTokens: int(int64Value(pickAny(m, "completion_tokens", "output_tokens", "completion"))),
		Quota:            m["quota"],
		Cost:             pickAny(m, "cost", "total_cost", "amount", "charge", "price"),
		Content:          asString(pickAny(m, "content", "detail", "error_message")),
		RequestID:        asString(pickAny(m, "request_id", "requestId")),
		IP:               asString(m["ip"]),
		IsStream:         asBool(m["is_stream"]),
		DurationMS:       pickAny(m, "duration_ms", "use_time", "latency_ms", "elapsed_ms"),
		Status:           pickAny(m, "status", "status_code", "success", "error_code"),
	}
	return entry
}

func int64Value(v any) int64 {
	switch t := v.(type) {
	case float64:
		return int64(t)
	case int:
		return int64(t)
	case int64:
		return t
	case json.Number:
		n, _ := t.Int64()
		return n
	case string:
		n, _ := strconv.ParseInt(strings.TrimSpace(t), 10, 64)
		if n == 0 {
			if f, err := strconv.ParseFloat(strings.TrimSpace(t), 64); err == nil {
				return int64(f)
			}
		}
		return n
	default:
		return 0
	}
}

func floatValue(v any) (float64, bool) {
	switch t := v.(type) {
	case float64:
		return t, true
	case int:
		return float64(t), true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(t), 64)
		return f, err == nil
	default:
		return 0, false
	}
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
