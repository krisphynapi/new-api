package model

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	TokenMonitorRuleUsageCharge = "usage_charge"
	TokenMonitorRuleCacheHit    = "cache_hit_rate"
	TokenMonitorRuleBoth        = "both"

	TokenMonitorDefaultWindowN      = 10
	TokenMonitorDefaultAllowed      = 4
	TokenMonitorDefaultBillingUSD   = 1.5
	TokenMonitorDefaultCachePercent = 50.0
	TokenMonitorMaxWindowN          = 1000
	TokenMonitorCacheProbeLimit     = 12
	TokenMonitorStateTableName      = "token_monitor_states"
	tokenMonitorConfigColumn        = "monitor_config"
	tokenMonitorTriggeredRuleColumn = "monitor_triggered_rule"
	tokenMonitorTriggeredAtColumn   = "monitor_triggered_at"
)

// TokenMonitorConfig is stored as JSON in tokens.monitor_config. Numeric
// defaults mirror the reference UI. Enabled is an overall gate: when it is
// false neither rule runs. When both rules are enabled, a key is disabled only
// if both rules are triggered at the same evaluation.
type TokenMonitorConfig struct {
	Enabled                  bool    `json:"enabled"`
	BillingEnabled           bool    `json:"billing_enabled"`
	BillingWindowN           int     `json:"billing_window_n"`
	BillingMaxHigh           int     `json:"billing_max_high"`
	BillingThresholdUSD      float64 `json:"billing_threshold_usd"`
	CacheEnabled             bool    `json:"cache_enabled"`
	CacheWindowN             int     `json:"cache_window_n"`
	CacheMaxLow              int     `json:"cache_max_low"`
	CacheHitThresholdPercent float64 `json:"cache_hit_threshold_percent"`
}

// TokenMonitorState keeps the sliding windows for a single API key. One row
// per token is locked during settlement so concurrent requests cannot lose
// events or disable a key with a stale window.
type TokenMonitorState struct {
	TokenId       int    `gorm:"primaryKey;autoIncrement:false"`
	RuleHash      string `gorm:"type:varchar(64)"`
	BillingWindow string `gorm:"type:text"`
	CacheWindow   string `gorm:"type:text"`
	// CacheProbe stores the most recent reliable cache hit-rate samples
	// (JSON array of TokenMonitorCacheSample) for the key-detail mini probe.
	CacheProbe       string `gorm:"type:text"`
	BillingTriggered bool
	CacheTriggered   bool
	UpdatedAt        int64 `gorm:"bigint"`
}

// TokenMonitorCacheSample is one reliable upstream cache observation.
// Rate is a percentage in [0, 100].
type TokenMonitorCacheSample struct {
	Rate float64 `json:"rate"`
	At   int64   `json:"at,omitempty"`
}

// TokenMonitorRuntime is the read-only monitoring view returned with a token.
type TokenMonitorRuntime struct {
	CacheSamples []TokenMonitorCacheSample `json:"cache_samples"`
}

func (TokenMonitorState) TableName() string {
	return TokenMonitorStateTableName
}

func DefaultTokenMonitorConfig() TokenMonitorConfig {
	return TokenMonitorConfig{
		Enabled:                  false,
		BillingEnabled:           false,
		BillingWindowN:           TokenMonitorDefaultWindowN,
		BillingMaxHigh:           TokenMonitorDefaultAllowed,
		BillingThresholdUSD:      TokenMonitorDefaultBillingUSD,
		CacheEnabled:             false,
		CacheWindowN:             TokenMonitorDefaultWindowN,
		CacheMaxLow:              TokenMonitorDefaultAllowed,
		CacheHitThresholdPercent: TokenMonitorDefaultCachePercent,
	}
}

func (cfg TokenMonitorConfig) normalized() TokenMonitorConfig {
	def := DefaultTokenMonitorConfig()
	if cfg.BillingWindowN == 0 {
		cfg.BillingWindowN = def.BillingWindowN
	}
	if cfg.BillingThresholdUSD == 0 {
		cfg.BillingThresholdUSD = def.BillingThresholdUSD
	}
	if cfg.CacheWindowN == 0 {
		cfg.CacheWindowN = def.CacheWindowN
	}
	if cfg.CacheHitThresholdPercent == 0 {
		cfg.CacheHitThresholdPercent = def.CacheHitThresholdPercent
	}
	return cfg
}

func ParseTokenMonitorConfig(raw string) (TokenMonitorConfig, error) {
	cfg := DefaultTokenMonitorConfig()
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return cfg, nil
	}
	if err := json.Unmarshal([]byte(trimmed), &cfg); err != nil {
		return DefaultTokenMonitorConfig(), fmt.Errorf("invalid token monitor config: %w", err)
	}
	return cfg.normalized(), nil
}

func (token *Token) GetMonitorConfig() TokenMonitorConfig {
	cfg, err := ParseTokenMonitorConfig(token.MonitorConfig)
	if err != nil {
		return DefaultTokenMonitorConfig()
	}
	return cfg
}

func (token *Token) GetMonitorConfigJSON() string {
	if token == nil {
		return "{}"
	}
	raw := strings.TrimSpace(token.MonitorConfig)
	if raw == "" {
		// Auth context gets a non-empty marker even for legacy keys so
		// settlement can distinguish "disabled default" from "not loaded".
		if data, err := json.Marshal(DefaultTokenMonitorConfig()); err == nil {
			return string(data)
		}
		return "{}"
	}
	return raw
}

func SetTokenMonitorConfig(token *Token, cfg TokenMonitorConfig) error {
	normalized := cfg.normalized()
	data, err := json.Marshal(normalized)
	if err != nil {
		return err
	}
	token.MonitorConfig = string(data)
	return nil
}

func NormalizeTokenMonitorConfig(cfg TokenMonitorConfig) TokenMonitorConfig {
	return cfg.normalized()
}

func ValidateTokenMonitorConfig(cfg TokenMonitorConfig) error {
	if cfg.BillingWindowN < 1 || cfg.BillingWindowN > TokenMonitorMaxWindowN {
		return fmt.Errorf("billing monitor window must be between 1 and %d", TokenMonitorMaxWindowN)
	}
	if cfg.BillingMaxHigh < 0 || cfg.BillingMaxHigh >= cfg.BillingWindowN {
		return fmt.Errorf("billing monitor allowed high-charge count must be between 0 and window minus 1")
	}
	if math.IsNaN(cfg.BillingThresholdUSD) || math.IsInf(cfg.BillingThresholdUSD, 0) || cfg.BillingThresholdUSD <= 0 {
		return fmt.Errorf("billing monitor threshold must be greater than 0 USD")
	}
	if cfg.CacheWindowN < 1 || cfg.CacheWindowN > TokenMonitorMaxWindowN {
		return fmt.Errorf("cache monitor window must be between 1 and %d", TokenMonitorMaxWindowN)
	}
	if cfg.CacheMaxLow < 0 || cfg.CacheMaxLow >= cfg.CacheWindowN {
		return fmt.Errorf("cache monitor allowed low-hit count must be between 0 and window minus 1")
	}
	if math.IsNaN(cfg.CacheHitThresholdPercent) || math.IsInf(cfg.CacheHitThresholdPercent, 0) ||
		cfg.CacheHitThresholdPercent <= 0 || cfg.CacheHitThresholdPercent > 100 {
		return fmt.Errorf("cache monitor hit-rate threshold must be greater than 0 and at most 100")
	}
	return nil
}

func TokenMonitorConfigHash(cfg TokenMonitorConfig) string {
	data, _ := json.Marshal(cfg.normalized())
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// TokenMonitorConfigActive reports whether the master gate and at least one
// monitoring rule are all enabled. Legacy configs saved while the master gate
// was off stay inactive even if their old sub-rule flags are still true.
func TokenMonitorConfigActive(cfg TokenMonitorConfig) bool {
	return cfg.Enabled && (cfg.BillingEnabled || cfg.CacheEnabled)
}

func parseCacheProbeSamples(raw string) []TokenMonitorCacheSample {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var samples []TokenMonitorCacheSample
	if err := json.Unmarshal([]byte(raw), &samples); err != nil {
		return nil
	}
	return samples
}

func appendCacheProbeSample(samples []TokenMonitorCacheSample, sample TokenMonitorCacheSample) []TokenMonitorCacheSample {
	samples = append(samples, sample)
	if len(samples) > TokenMonitorCacheProbeLimit {
		samples = samples[len(samples)-TokenMonitorCacheProbeLimit:]
	}
	return samples
}

func encodeCacheProbeSamples(samples []TokenMonitorCacheSample) string {
	if len(samples) == 0 {
		return ""
	}
	data, _ := json.Marshal(samples)
	return string(data)
}

// GetTokenMonitorRuntimes returns runtime monitoring views for a batch of
// token IDs in one query, avoiding an N+1 lookup on the API-key list.
func GetTokenMonitorRuntimes(tokenIds []int) map[int]*TokenMonitorRuntime {
	runtimes := make(map[int]*TokenMonitorRuntime, len(tokenIds))
	if DB == nil || len(tokenIds) == 0 {
		return runtimes
	}
	var states []TokenMonitorState
	if err := DB.Select("token_id", "cache_probe").Where("token_id IN ?", tokenIds).Find(&states).Error; err != nil {
		return runtimes
	}
	for _, state := range states {
		samples := parseCacheProbeSamples(state.CacheProbe)
		if samples == nil {
			samples = []TokenMonitorCacheSample{}
		}
		runtimes[state.TokenId] = &TokenMonitorRuntime{CacheSamples: samples}
	}
	return runtimes
}

// GetTokenMonitorRuntime returns the runtime monitoring view for one token.
func GetTokenMonitorRuntime(tokenId int) *TokenMonitorRuntime {
	if runtime := GetTokenMonitorRuntimes([]int{tokenId})[tokenId]; runtime != nil {
		return runtime
	}
	return &TokenMonitorRuntime{CacheSamples: []TokenMonitorCacheSample{}}
}

func parseMonitorWindow(raw string) []bool {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var events []bool
	if err := json.Unmarshal([]byte(raw), &events); err != nil {
		return nil
	}
	return events
}

func appendMonitorWindow(events []bool, event bool, window int) []bool {
	if window < 1 {
		window = 1
	}
	events = append(events, event)
	if len(events) > window {
		events = events[len(events)-window:]
	}
	return events
}

func countTrue(events []bool) int {
	count := 0
	for _, event := range events {
		if event {
			count++
		}
	}
	return count
}

func encodeMonitorWindow(events []bool) string {
	if len(events) == 0 {
		return ""
	}
	data, _ := json.Marshal(events)
	return string(data)
}

func tokenMonitorShouldDisable(cfg TokenMonitorConfig, billingTriggered, cacheTriggered bool) (bool, string) {
	if !cfg.Enabled {
		return false, ""
	}
	if cfg.BillingEnabled && cfg.CacheEnabled {
		if billingTriggered && cacheTriggered {
			return true, TokenMonitorRuleBoth
		}
		return false, ""
	}
	if cfg.BillingEnabled {
		if billingTriggered {
			return true, TokenMonitorRuleUsageCharge
		}
		return false, ""
	}
	if cfg.CacheEnabled {
		if cacheTriggered {
			return true, TokenMonitorRuleCacheHit
		}
		return false, ""
	}
	return false, ""
}

func isTokenMonitorCacheLow(cfg TokenMonitorConfig, inputTokens, hitTokens int) bool {
	if inputTokens <= 0 || hitTokens < 0 {
		return false
	}
	// Compare with integers/decimals to avoid floating-point boundary errors:
	// hitRate < threshold  <=>  hit*100 < threshold*input. Equal is normal.
	left := decimal.NewFromInt(int64(hitTokens) * 100)
	right := decimal.NewFromFloat(cfg.CacheHitThresholdPercent).Mul(decimal.NewFromInt(int64(inputTokens)))
	return left.LessThan(right)
}

func observeTokenConsume(c *gin.Context, params RecordConsumeLogParams) {
	if c == nil || params.TokenId <= 0 || params.SkipTokenMonitor {
		return
	}
	rawCfg := common.GetContextKeyString(c, constant.ContextKeyTokenMonitorConfig)
	if strings.TrimSpace(rawCfg) == "" {
		// Requests not authenticated through TokenAuth (internal tests, channel
		// tests, etc.) have no monitor config attached and are skipped.
		return
	}
	cfg, err := ParseTokenMonitorConfig(rawCfg)
	if err != nil {
		return
	}
	if !cfg.Enabled || (!cfg.BillingEnabled && !cfg.CacheEnabled) {
		return
	}
	if cfg.BillingEnabled || cfg.CacheEnabled {
		if err := recordTokenMonitorEvent(params.TokenId, cfg, params); err != nil {
			common.SysLog(common.LogText("token monitor event failed token=%d: %s", params.TokenId, err.Error()))
		}
	}
}

func recordTokenMonitorEvent(tokenId int, cfg TokenMonitorConfig, params RecordConsumeLogParams) error {
	if DB == nil || tokenId <= 0 {
		return nil
	}
	cfg = cfg.normalized()
	if !cfg.Enabled || (!cfg.BillingEnabled && !cfg.CacheEnabled) {
		return nil
	}
	hash := TokenMonitorConfigHash(cfg)
	now := common.GetTimestamp()

	return DB.Transaction(func(tx *gorm.DB) error {
		// Ensure a row exists without racing on the primary key, then lock it
		// for the remainder of the transaction on databases that support row
		// locks (PostgreSQL in production).
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).
			Create(&TokenMonitorState{TokenId: tokenId, RuleHash: hash, UpdatedAt: now}).Error; err != nil {
			return err
		}
		query := tx
		if tx.Dialector.Name() != "sqlite" {
			query = query.Clauses(clause.Locking{Strength: "UPDATE"})
		}
		var state TokenMonitorState
		if err := query.First(&state, "token_id = ?", tokenId).Error; err != nil {
			return err
		}
		if state.RuleHash != hash {
			// Any rule edit restarts both windows; the hash catches direct
			// database changes as well as controller-side resets.
			state.RuleHash = hash
			state.BillingWindow = ""
			state.CacheWindow = ""
			state.CacheProbe = ""
			state.BillingTriggered = false
			state.CacheTriggered = false
		}

		billingEvents := parseMonitorWindow(state.BillingWindow)
		cacheEvents := parseMonitorWindow(state.CacheWindow)
		cacheProbe := parseCacheProbeSamples(state.CacheProbe)

		if cfg.BillingEnabled {
			quotaLimit := decimal.NewFromFloat(cfg.BillingThresholdUSD).Mul(decimal.NewFromFloat(common.QuotaPerUnit))
			isHigh := decimal.NewFromInt(int64(params.Quota)).GreaterThan(quotaLimit)
			billingEvents = appendMonitorWindow(billingEvents, isHigh, cfg.BillingWindowN)
		}
		if cfg.CacheEnabled && params.CacheTelemetryAvailable && params.CacheInputTokens > 0 {
			isLow := isTokenMonitorCacheLow(cfg, params.CacheInputTokens, params.CacheHitTokens)
			cacheEvents = appendMonitorWindow(cacheEvents, isLow, cfg.CacheWindowN)
			rate := float64(params.CacheHitTokens) * 100 / float64(params.CacheInputTokens)
			rate = math.Max(0, math.Min(100, math.Round(rate*10)/10))
			cacheProbe = appendCacheProbeSample(cacheProbe, TokenMonitorCacheSample{Rate: rate, At: now})
		}

		billingTriggered := cfg.BillingEnabled && countTrue(billingEvents) > cfg.BillingMaxHigh
		cacheTriggered := cfg.CacheEnabled && countTrue(cacheEvents) > cfg.CacheMaxLow
		shouldDisable, rule := tokenMonitorShouldDisable(cfg, billingTriggered, cacheTriggered)

		state.BillingWindow = encodeMonitorWindow(billingEvents)
		state.CacheWindow = encodeMonitorWindow(cacheEvents)
		state.CacheProbe = encodeCacheProbeSamples(cacheProbe)
		state.BillingTriggered = billingTriggered
		state.CacheTriggered = cacheTriggered
		state.UpdatedAt = now
		if err := tx.Model(&TokenMonitorState{}).Where("token_id = ?", tokenId).Updates(map[string]any{
			"rule_hash":         state.RuleHash,
			"billing_window":    state.BillingWindow,
			"cache_window":      state.CacheWindow,
			"cache_probe":       state.CacheProbe,
			"billing_triggered": state.BillingTriggered,
			"cache_triggered":   state.CacheTriggered,
			"updated_at":        state.UpdatedAt,
		}).Error; err != nil {
			return err
		}
		if !shouldDisable {
			return nil
		}

		var token Token
		if err := tx.Select("id", "key", "status", "name").First(&token, "id = ?", tokenId).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				return nil
			}
			return err
		}
		if token.Status != common.TokenStatusEnabled {
			return nil
		}
		// Follow Token.Update's fence-before-write pattern: the fence stops
		// concurrent readers from repopulating the cache with the pre-disable
		// snapshot between cache invalidation and transaction commit.
		if cacheErr := invalidateTokenCacheForMutation(token.Key); cacheErr != nil {
			common.SysLog(common.LogText("failed to invalidate token cache before monitor disable: %s", cacheErr.Error()))
		}
		result := tx.Model(&Token{}).
			Where("id = ? AND status = ?", token.Id, common.TokenStatusEnabled).
			Updates(map[string]any{
				"status":                        common.TokenStatusDisabled,
				tokenMonitorTriggeredRuleColumn: rule,
				tokenMonitorTriggeredAtColumn:   now,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected > 0 {
			common.SysLog(fmt.Sprintf("token %d (%s) auto-disabled by monitor rule %s", token.Id, token.Name, rule))
		}
		return nil
	})
}

// ResetTokenMonitorState clears the sliding windows and trigger bookkeeping
// for a key. It is called whenever the key's monitoring rules change or the
// key is manually re-enabled.
func ResetTokenMonitorState(tokenId int) error {
	if DB == nil || tokenId <= 0 {
		return nil
	}
	return DB.Where("token_id = ?", tokenId).Delete(&TokenMonitorState{}).Error
}

// ResetTokenMonitorStateTx is the transaction-aware variant used when a
// caller already owns a database transaction.
func ResetTokenMonitorStateTx(tx *gorm.DB, tokenId int) error {
	if tx == nil || tokenId <= 0 {
		return nil
	}
	return tx.Where("token_id = ?", tokenId).Delete(&TokenMonitorState{}).Error
}
