package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupTokenMonitorTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	oldDB := DB
	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Token{}, &TokenMonitorState{}))
	DB = db
	t.Cleanup(func() {
		DB = oldDB
		common.QuotaPerUnit = oldQuotaPerUnit
	})
	return db
}

func createMonitoredToken(t *testing.T, cfg TokenMonitorConfig, unlimited bool) Token {
	t.Helper()
	token := Token{
		UserId:         1,
		Key:            "monitor-key-" + t.Name(),
		Status:         common.TokenStatusEnabled,
		Name:           "monitored",
		UnlimitedQuota: unlimited,
	}
	require.NoError(t, SetTokenMonitorConfig(&token, cfg))
	require.NoError(t, DB.Create(&token).Error)
	return token
}

func monitoredParams(tokenId int, quota int) RecordConsumeLogParams {
	return RecordConsumeLogParams{TokenId: tokenId, Quota: quota}
}

func loadMonitoredToken(t *testing.T, id int) Token {
	t.Helper()
	var token Token
	require.NoError(t, DB.First(&token, "id = ?", id).Error)
	return token
}

func TestTokenMonitorConfigDefaultsAndValidation(t *testing.T) {
	cfg := DefaultTokenMonitorConfig()
	assert.False(t, cfg.Enabled)
	assert.Equal(t, 10, cfg.BillingWindowN)
	assert.Equal(t, 4, cfg.BillingMaxHigh)
	assert.Equal(t, 1.5, cfg.BillingThresholdUSD)
	assert.Equal(t, 10, cfg.CacheWindowN)
	assert.Equal(t, 4, cfg.CacheMaxLow)
	assert.Equal(t, 50.0, cfg.CacheHitThresholdPercent)
	require.NoError(t, ValidateTokenMonitorConfig(cfg))

	invalid := cfg
	invalid.BillingMaxHigh = invalid.BillingWindowN
	assert.Error(t, ValidateTokenMonitorConfig(invalid))
	invalid = cfg
	invalid.CacheMaxLow = invalid.CacheWindowN
	assert.Error(t, ValidateTokenMonitorConfig(invalid))
	invalid = cfg
	invalid.BillingThresholdUSD = 0
	assert.Error(t, ValidateTokenMonitorConfig(invalid))
	invalid = cfg
	invalid.CacheHitThresholdPercent = 101
	assert.Error(t, ValidateTokenMonitorConfig(invalid))

	parsed, err := ParseTokenMonitorConfig("")
	require.NoError(t, err)
	assert.Equal(t, cfg, parsed)
}

func TestTokenMonitorBillingRuleDisablesAtStrictThreshold(t *testing.T) {
	setupTokenMonitorTestDB(t)
	cfg := DefaultTokenMonitorConfig()
	cfg.Enabled = true
	cfg.BillingEnabled = true
	cfg.CacheEnabled = false
	cfg.BillingWindowN = 3
	cfg.BillingMaxHigh = 1
	cfg.BillingThresholdUSD = 1.5
	token := createMonitoredToken(t, cfg, true)

	// Equal to the threshold is not an anomaly.
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, monitoredParams(token.Id, 750000)))
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, monitoredParams(token.Id, 750000)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// One strict excess is allowed (k=1).
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, monitoredParams(token.Id, 750001)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// Second excess within the last 3 triggers and disables even an unlimited key.
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, monitoredParams(token.Id, 750001)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusDisabled, token.Status)
	assert.Equal(t, TokenMonitorRuleUsageCharge, token.MonitorTriggeredRule)
	assert.NotZero(t, token.MonitorTriggeredAt)

	var state TokenMonitorState
	require.NoError(t, DB.First(&state, "token_id = ?", token.Id).Error)
	assert.True(t, state.BillingTriggered)
	assert.False(t, state.CacheTriggered)
}

func TestTokenMonitorCacheRuleStrictThresholdAndTelemetry(t *testing.T) {
	setupTokenMonitorTestDB(t)
	cfg := DefaultTokenMonitorConfig()
	cfg.Enabled = true
	cfg.BillingEnabled = false
	cfg.CacheEnabled = true
	cfg.CacheWindowN = 4
	cfg.CacheMaxLow = 1
	cfg.CacheHitThresholdPercent = 50
	token := createMonitoredToken(t, cfg, false)

	cacheParams := func(input, hit int, available bool) RecordConsumeLogParams {
		return RecordConsumeLogParams{
			TokenId:                 token.Id,
			Quota:                   100,
			CacheTelemetryAvailable: available,
			CacheInputTokens:        input,
			CacheHitTokens:          hit,
		}
	}

	// Missing cache telemetry / zero input never enter the cache window.
	for i := 0; i < 5; i++ {
		require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, cacheParams(100, 0, false)))
		require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, cacheParams(0, 0, true)))
	}
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// Equal threshold (50%) is normal; one low request is allowed.
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, cacheParams(100, 50, true)))
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, cacheParams(100, 49, true)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// Explicit zero cache (0/100) is valid telemetry and becomes the second low hit.
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, cacheParams(100, 0, true)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusDisabled, token.Status)
	assert.Equal(t, TokenMonitorRuleCacheHit, token.MonitorTriggeredRule)
}

func TestTokenMonitorBothRulesRequireBothTriggered(t *testing.T) {
	setupTokenMonitorTestDB(t)
	cfg := DefaultTokenMonitorConfig()
	cfg.Enabled = true
	cfg.BillingEnabled = true
	cfg.CacheEnabled = true
	cfg.BillingWindowN = 3
	cfg.BillingMaxHigh = 0
	cfg.BillingThresholdUSD = 1.5
	cfg.CacheWindowN = 3
	cfg.CacheMaxLow = 0
	cfg.CacheHitThresholdPercent = 50
	token := createMonitoredToken(t, cfg, false)

	// Only cache triggers first: both-rules mode must keep the key enabled.
	cacheLow := RecordConsumeLogParams{
		TokenId:                 token.Id,
		Quota:                   100,
		CacheTelemetryAvailable: true,
		CacheInputTokens:        100,
		CacheHitTokens:          10,
	}
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, cacheLow))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// A normal billing event does not trigger billing; still enabled.
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, monitoredParams(token.Id, 100)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// Now a high charge triggers billing while cache is still triggered -> both true.
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, monitoredParams(token.Id, 750001)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusDisabled, token.Status)
	assert.Equal(t, TokenMonitorRuleBoth, token.MonitorTriggeredRule)
}

func TestTokenMonitorRuleChangeResetsWindowAndMasterGate(t *testing.T) {
	setupTokenMonitorTestDB(t)
	cfg := DefaultTokenMonitorConfig()
	cfg.Enabled = true
	cfg.BillingEnabled = false
	cfg.CacheEnabled = true
	cfg.CacheWindowN = 4
	cfg.CacheMaxLow = 1
	cfg.CacheHitThresholdPercent = 50
	token := createMonitoredToken(t, cfg, false)
	low := RecordConsumeLogParams{
		TokenId:                 token.Id,
		Quota:                   100,
		CacheTelemetryAvailable: true,
		CacheInputTokens:        100,
		CacheHitTokens:          0,
	}

	// Master off never disables and records no state.
	off := cfg
	off.Enabled = false
	require.NoError(t, recordTokenMonitorEvent(token.Id, cfg, low))
	require.NoError(t, recordTokenMonitorEvent(token.Id, off, low))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// Changing the threshold resets the previous single low event.
	changed := cfg
	changed.CacheHitThresholdPercent = 60
	require.NoError(t, recordTokenMonitorEvent(token.Id, changed, low))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)
	require.NoError(t, recordTokenMonitorEvent(token.Id, changed, low))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusDisabled, token.Status)
	assert.Equal(t, TokenMonitorRuleCacheHit, token.MonitorTriggeredRule)
}
