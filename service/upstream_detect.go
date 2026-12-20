package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"regexp"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// Upstream console kinds recognized by the detector.
//
//   - newapi:  QuantumNous/new-api style console (`/api/user/login`, `/api/token/`)
//   - oneapi:  songquanpeng/one-api style console (classic envelope, array token list)
//   - sub2api: sub2-api style panel (`/api/v1/auth/login`, `/api/v1/keys`)
//   - aggregator: aggregated marketplace built on a sub2api-shaped or newapi-shaped
//     shell with marketplace extensions (鱼鱼 API / ShareLLM)
//   - custom:  opaque / heavily modified upstream; no standard console shape matched
const (
	UpstreamKindNewAPI     = "newapi"
	UpstreamKindSub2API    = "sub2api"
	UpstreamKindOneAPI     = "oneapi"
	UpstreamKindAggregator = "aggregator"
	UpstreamKindCustom     = "custom"
)

// Flavor tags for the aggregator kind.
const (
	// AggregatorFlavorYuyu is the 鱼鱼 API marketplace (`/api/v1/settings/public`,
	// `/api/v1/auth/login`, `/api/v1/keys`).
	AggregatorFlavorYuyu = "yuyu"
	// AggregatorFlavorShareLLM is the ShareLLM marketplace (New API fork; `/api`
	// prefix, cookie session, password login gated by Cloudflare Turnstile).
	AggregatorFlavorShareLLM = "sharellm"
)

// UpstreamDetection is the classify result returned to the admin console.
type UpstreamDetection struct {
	Kind          string   `json:"kind"`
	Flavor        string   `json:"flavor,omitempty"` // aggregator sub-family (yuyu | sharellm)
	Confidence    string   `json:"confidence"`       // high | medium | low
	Authenticated bool     `json:"authenticated"`
	Evidence      []string `json:"evidence"`
	Message       string   `json:"message"`
}

var upstreamTitleRe = regexp.MustCompile(`(?is)<title[^>]*>([^<]*)</title>`)

type detectProbe struct {
	baseURL  string
	client   *http.Client
	evidence []string
}

func (p *detectProbe) add(format string, args ...any) {
	p.evidence = append(p.evidence, fmt.Sprintf(format, args...))
}

func (p *detectProbe) do(ctx context.Context, method, path, token string, payload any) ([]byte, int, http.Header, error) {
	var reader io.Reader
	if payload != nil {
		b, err := common.Marshal(payload)
		if err != nil {
			return nil, 0, nil, err
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, p.baseURL+path, reader)
	if err != nil {
		return nil, 0, nil, err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" && token != cookieSessionToken {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := p.client.Do(req)
	if err != nil {
		return nil, 0, nil, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if isCloudflareChallenge(resp.StatusCode, resp.Header, body) {
		return body, resp.StatusCode, resp.Header, ErrCloudflareProtected
	}
	return body, resp.StatusCode, resp.Header, nil
}

// DetectUpstream fingerprints the console behind baseURL and, when credentials
// are supplied, tries a login against each known console shape. The returned
// evidence list records every probe that ran, so the admin can see why a kind
// was chosen.
func DetectUpstream(ctx context.Context, baseURL, username, password string) *UpstreamDetection {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base != "" && !strings.HasPrefix(base, "http://") && !strings.HasPrefix(base, "https://") {
		base = "https://" + base
	}
	if base == "" {
		return &UpstreamDetection{
			Kind:       UpstreamKindCustom,
			Confidence: "low",
			Message:    "base_url is required",
		}
	}

	jar, _ := cookiejar.New(nil)
	p := &detectProbe{
		baseURL: base,
		client:  &http.Client{Timeout: 15 * time.Second, Jar: jar},
	}

	statusOK, sub2Panel, newapiSPA, vueSPA := p.fingerprint(ctx)
	aggYuyu, aggShareLLM := p.aggregatorFingerprint(ctx)

	hasCreds := strings.TrimSpace(username) != "" && password != ""
	if hasCreds {
		if _, ok := p.trySub2Login(ctx, username, password); ok {
			if aggYuyu {
				return &UpstreamDetection{
					Kind:          UpstreamKindAggregator,
					Flavor:        AggregatorFlavorYuyu,
					Confidence:    "high",
					Authenticated: true,
					Evidence:      p.evidence,
					Message:       "aggregator console (鱼鱼 API) login succeeded",
				}
			}
			return &UpstreamDetection{
				Kind:          UpstreamKindSub2API,
				Confidence:    "high",
				Authenticated: true,
				Evidence:      p.evidence,
				Message:       "sub2api console login succeeded",
			}
		}
		if token, ok := p.tryClassicLogin(ctx, username, password); ok {
			if aggShareLLM {
				return &UpstreamDetection{
					Kind:          UpstreamKindAggregator,
					Flavor:        AggregatorFlavorShareLLM,
					Confidence:    "high",
					Authenticated: true,
					Evidence:      p.evidence,
					Message:       "aggregator console (ShareLLM) login succeeded",
				}
			}
			kind := p.classicPanelKind(ctx, token)
			return &UpstreamDetection{
				Kind:          kind,
				Confidence:    "high",
				Authenticated: true,
				Evidence:      p.evidence,
				Message:       "classic console login succeeded",
			}
		}
	}

	switch {
	case aggYuyu:
		return &UpstreamDetection{
			Kind:       UpstreamKindAggregator,
			Flavor:     AggregatorFlavorYuyu,
			Confidence: "medium",
			Evidence:   p.evidence,
			Message:    "aggregator console (鱼鱼 API) fingerprint detected without login",
		}
	case aggShareLLM:
		return &UpstreamDetection{
			Kind:       UpstreamKindAggregator,
			Flavor:     AggregatorFlavorShareLLM,
			Confidence: "medium",
			Evidence:   p.evidence,
			Message:    "aggregator console (ShareLLM) fingerprint detected; password login requires a Cloudflare Turnstile challenge",
		}
	case sub2Panel:
		return &UpstreamDetection{
			Kind:       UpstreamKindSub2API,
			Confidence: "medium",
			Evidence:   p.evidence,
			Message:    "sub2api panel API detected without login",
		}
	case statusOK && newapiSPA:
		return &UpstreamDetection{
			Kind:       UpstreamKindNewAPI,
			Confidence: "medium",
			Evidence:   p.evidence,
			Message:    "newapi console fingerprint detected without login",
		}
	case vueSPA:
		return &UpstreamDetection{
			Kind:       UpstreamKindSub2API,
			Confidence: "low",
			Evidence:   p.evidence,
			Message:    "Vue panel fingerprint; console type not confirmed",
		}
	default:
		return &UpstreamDetection{
			Kind:       UpstreamKindCustom,
			Confidence: "low",
			Evidence:   p.evidence,
			Message:    "no standard newapi/oneapi/sub2api console shape recognized",
		}
	}
}

// fingerprint probes unauthenticated public endpoints and the SPA shell.
func (p *detectProbe) fingerprint(ctx context.Context) (statusOK bool, sub2Panel bool, newapiSPA bool, vueSPA bool) {
	if body, status, _, err := p.do(ctx, http.MethodGet, "/api/status", "", nil); err == nil {
		statusOK = status >= 200 && status < 300 && strings.HasPrefix(strings.TrimSpace(string(body)), "{")
		p.add("GET /api/status → %d", status)
	} else {
		p.add("GET /api/status unreachable: %v", err)
	}

	if body, status, _, err := p.do(ctx, http.MethodGet, "/api/v1/keys", "", nil); err == nil {
		if status == http.StatusUnauthorized || status == http.StatusForbidden {
			var env struct {
				Code json.RawMessage `json:"code"`
			}
			if common.Unmarshal(body, &env) == nil && env.Code != nil {
				sub2Panel = true
				p.add("GET /api/v1/keys → %d, panel JSON envelope (sub2api marker)", status)
			} else {
				p.add("GET /api/v1/keys → %d, no panel envelope", status)
			}
		} else {
			p.add("GET /api/v1/keys → %d", status)
		}
	} else {
		p.add("GET /api/v1/keys unreachable: %v", err)
	}

	if body, status, _, err := p.do(ctx, http.MethodGet, "/", "", nil); err == nil {
		html := string(body)
		p.add("GET / → %d, %d bytes", status, len(html))
		title := ""
		if m := upstreamTitleRe.FindStringSubmatch(html); len(m) == 2 {
			title = strings.TrimSpace(m[1])
		}
		if title != "" {
			p.add("SPA title: %q", title)
		}
		newapiSPA = strings.Contains(html, "/static/js/") || strings.EqualFold(title, "New API")
		vueSPA = strings.Contains(html, "vendor-vue") || strings.Contains(html, "vendor-i18n")
	} else {
		p.add("GET / unreachable: %v", err)
	}

	return statusOK, sub2Panel, newapiSPA, vueSPA
}

// stockSub2PublicSettingKeys lists fields that only the stock Sub2API
// public-settings payload carries. 鱼鱼 API's marketplace shell exposes just a
// minimal subset (registration_enabled / site_name), so seeing any of these
// keys means the site is a regular Sub2API console instead.
var stockSub2PublicSettingKeys = []string{
	"email_verify_enabled",
	"totp_enabled",
	"passkey_enabled",
	"model_plaza_enabled",
	"available_channels_enabled",
	"server_timezone",
	"table_default_page_size",
	"site_subtitle",
}

func isStockSub2PublicSettings(m map[string]any) bool {
	for _, key := range stockSub2PublicSettingKeys {
		if _, ok := m[key]; ok {
			return true
		}
	}
	return false
}

// aggregatorFingerprint detects the two aggregated-marketplace shells:
//
//   - 鱼鱼 API: sub2api-shaped panel exposing unauthenticated
//     GET /api/v1/settings/public with a `{code:0,data:{...}}` envelope and
//     only the minimal marketplace settings payload.
//   - ShareLLM: New API fork whose GET /api/status carries marketplace-only
//     keys (platform_commission_rate / contributor_earnings_freeze_hours /
//     private_channel_traffic_price).
//
// Stock Sub2API consoles also answer /api/v1/settings/public, but with the
// full Sub2API public-settings schema; those must stay classified as sub2api.
func (p *detectProbe) aggregatorFingerprint(ctx context.Context) (yuyu bool, sharellm bool) {
	if body, status, _, err := p.do(ctx, http.MethodGet, "/api/v1/settings/public", "", nil); err == nil && status == http.StatusOK {
		var env struct {
			Code json.RawMessage `json:"code"`
			Data map[string]any  `json:"data"`
		}
		if common.Unmarshal(body, &env) == nil && strings.Trim(strings.TrimSpace(string(env.Code)), `"`) == "0" && env.Data != nil {
			if isStockSub2PublicSettings(env.Data) {
				p.add("GET /api/v1/settings/public → %d, full Sub2API public settings", status)
			} else {
				yuyu = true
				p.add("GET /api/v1/settings/public → %d, minimal marketplace public settings (鱼鱼 API marker)", status)
			}
		}
	}
	if body, status, _, err := p.do(ctx, http.MethodGet, "/api/status", "", nil); err == nil && status == http.StatusOK {
		text := string(body)
		if strings.Contains(text, "platform_commission_rate") ||
			strings.Contains(text, "contributor_earnings_freeze_hours") ||
			strings.Contains(text, "private_channel_traffic_price") {
			sharellm = true
			p.add("GET /api/status → %d, marketplace commission fields (ShareLLM marker)", status)
		}
	}
	return
}

func (p *detectProbe) trySub2Login(ctx context.Context, username, password string) (string, bool) {
	body, status, _, err := p.do(ctx, http.MethodPost, "/api/v1/auth/login", "", map[string]string{
		"email":    username,
		"password": password,
	})
	if err != nil {
		p.add("sub2api login probe error: %v", err)
		return "", false
	}
	var resp struct {
		Code int `json:"code"`
		Data struct {
			AccessToken string `json:"access_token"`
		} `json:"data"`
	}
	if common.Unmarshal(body, &resp) == nil && resp.Code == 0 && resp.Data.AccessToken != "" {
		p.add("POST /api/v1/auth/login → %d, access_token issued", status)
		return resp.Data.AccessToken, true
	}
	p.add("POST /api/v1/auth/login → %d, token not issued", status)
	return "", false
}

func (p *detectProbe) tryClassicLogin(ctx context.Context, username, password string) (string, bool) {
	body, status, _, err := p.do(ctx, http.MethodPost, "/api/user/login?turnstile=", "", map[string]string{
		"username": username,
		"password": password,
	})
	if err != nil {
		p.add("classic login probe error: %v", err)
		return "", false
	}
	var resp struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
		Data    struct {
			AccessToken string `json:"access_token"`
			Token       string `json:"token"`
		} `json:"data"`
	}
	if common.Unmarshal(body, &resp) == nil && resp.Success {
		token := resp.Data.AccessToken
		if token == "" {
			token = resp.Data.Token
		}
		if token == "" {
			// Stock OneAPI and older New API return only the user object and
			// keep authentication in the session cookie stored in the jar.
			token = cookieSessionToken
			p.add("POST /api/user/login → %d, cookie session issued", status)
			return token, true
		}
		p.add("POST /api/user/login → %d, access_token issued", status)
		return token, true
	}
	if resp.Message != "" && strings.Contains(strings.ToLower(resp.Message), "turnstile") {
		p.add("POST /api/user/login → %d, %s", status, resp.Message)
	} else {
		p.add("POST /api/user/login → %d, token not issued", status)
	}
	return "", false
}

// classicPanelKind splits a logged-in classic console into newapi vs oneapi by
// the token list envelope shape.
func (p *detectProbe) classicPanelKind(ctx context.Context, token string) string {
	body, status, _, err := p.do(ctx, http.MethodGet, "/api/token/", token, nil)
	if err != nil {
		p.add("token list probe error: %v", err)
		return UpstreamKindNewAPI
	}
	var wrap struct {
		Data json.RawMessage `json:"data"`
	}
	if common.Unmarshal(body, &wrap) != nil {
		p.add("GET /api/token/ → %d, envelope unparsable", status)
		return UpstreamKindNewAPI
	}

	var obj struct {
		Items json.RawMessage `json:"items"`
	}
	if common.Unmarshal(wrap.Data, &obj) == nil && obj.Items != nil {
		p.add("GET /api/token/ → %d, items-shaped list (newapi)", status)
		return UpstreamKindNewAPI
	}

	var arr []json.RawMessage
	if common.Unmarshal(wrap.Data, &arr) == nil {
		p.add("GET /api/token/ → %d, array-shaped list (oneapi)", status)
		return UpstreamKindOneAPI
	}

	p.add("GET /api/token/ → %d, list shape unknown", status)
	return UpstreamKindNewAPI
}
