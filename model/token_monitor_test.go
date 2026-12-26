package model

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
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

func setMonitoredTokenConfig(t *testing.T, tokenId int, cfg TokenMonitorConfig) {
	t.Helper()
	var token Token
	require.NoError(t, DB.First(&token, "id = ?", tokenId).Error)
	require.NoError(t, SetTokenMonitorConfig(&token, cfg))
	require.NoError(t, DB.Model(&Token{}).Where("id = ?", tokenId).Update("monitor_config", token.MonitorConfig).Error)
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
	assert.False(t, cfg.BillingEnabled)
	assert.False(t, cfg.CacheEnabled)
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
	require.NoError(t, recordTokenMonitorEvent(token.Id, monitoredParams(token.Id, 750000)))
	require.NoError(t, recordTokenMonitorEvent(token.Id, monitoredParams(token.Id, 750000)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// One strict excess is allowed (k=1).
	require.NoError(t, recordTokenMonitorEvent(token.Id, monitoredParams(token.Id, 750001)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// Second excess within the last 3 triggers and disables even an unlimited key.
	require.NoError(t, recordTokenMonitorEvent(token.Id, monitoredParams(token.Id, 750001)))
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
		require.NoError(t, recordTokenMonitorEvent(token.Id, cacheParams(100, 0, false)))
		require.NoError(t, recordTokenMonitorEvent(token.Id, cacheParams(0, 0, true)))
	}
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// Equal threshold (50%) is normal; one low request is allowed.
	require.NoError(t, recordTokenMonitorEvent(token.Id, cacheParams(100, 50, true)))
	require.NoError(t, recordTokenMonitorEvent(token.Id, cacheParams(100, 49, true)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// Explicit zero cache (0/100) is valid telemetry and becomes the second low hit.
	require.NoError(t, recordTokenMonitorEvent(token.Id, cacheParams(100, 0, true)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusDisabled, token.Status)
	assert.Equal(t, TokenMonitorRuleCacheHit, token.MonitorTriggeredRule)
}

func TestTokenMonitorConsecutiveCacheRuleDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(filepath.Join(t.TempDir(), "monitor.db") + "?_pragma=busy_timeout(30000)&_pragma=journal_mode(WAL)&_txlock=immediate")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(4)
			oldDB, oldType, oldRedis := DB, common.MainDatabaseType(), common.RedisEnabled
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			common.RedisEnabled = false
			initCol()
			t.Cleanup(func() {
				DB = oldDB
				common.SetMainDatabaseType(oldType)
				common.RedisEnabled = oldRedis
				initCol()
				assert.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(&Token{}, &TokenMonitorState{}))
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database version: %s", version)

			cfg := NewTokenMonitorConfig()
			cfg.Enabled = true
			cfg.CacheEnabled = true
			token := createMonitoredToken(t, cfg, true)
			otherToken := Token{UserId: token.UserId, Key: token.Key + "-other", Name: "untouched", UnlimitedQuota: true}
			require.NoError(t, db.Create(&otherToken).Error)
			t.Cleanup(func() {
				ids := []int{token.Id, otherToken.Id}
				assert.NoError(t, db.Where("token_id IN ?", ids).Delete(&TokenMonitorState{}).Error)
				assert.NoError(t, db.Unscoped().Delete(&Token{}, ids).Error)
			})

			staleEdit := loadMonitoredToken(t, token.Id)
			low := RecordConsumeLogParams{TokenId: token.Id, CacheTelemetryAvailable: true, CacheInputTokens: 100, CacheHitTokens: 64}
			atThreshold := low
			atThreshold.CacheHitTokens = 65
			unknown := low
			unknown.CacheTelemetryAvailable = false
			for _, sample := range []RecordConsumeLogParams{low, low, atThreshold, low, unknown, low, low, low} {
				require.NoError(t, recordTokenMonitorEvent(token.Id, sample))
			}
			_, err = ValidateUserToken(token.Key)
			require.NoError(t, err, "a hit at the threshold resets the streak")
			require.NoError(t, recordTokenMonitorEvent(token.Id, low))
			disabled, err := ValidateUserToken(token.Key)
			require.ErrorIs(t, err, ErrTokenMonitorDisabled, "unreported telemetry does not break the streak")
			assert.Equal(t, TokenMonitorRuleCacheHit, disabled.MonitorTriggeredRule)
			staleEdit.Name = "renamed"
			require.NoError(t, staleEdit.Update())
			disabled, err = ValidateUserToken(token.Key)
			require.ErrorIs(t, err, ErrTokenMonitorDisabled, "saving metadata cannot undo a stop")
			assert.Equal(t, "renamed", disabled.Name)
			assert.Equal(t, TokenMonitorRuleCacheHit, disabled.MonitorTriggeredRule)
			_, err = ValidateUserToken(strings.ToUpper(token.Key))
			assert.ErrorIs(t, err, ErrTokenInvalid)
			_, err = ValidateUserToken(otherToken.Key)
			assert.NoError(t, err, "other keys are not disabled")

			oldStatus, err := disabled.UpdateStatus(common.TokenStatusEnabled)
			require.NoError(t, err)
			assert.Equal(t, common.TokenStatusDisabled, oldStatus)
			assert.Empty(t, disabled.MonitorTriggeredRule)
			require.NoError(t, recordTokenMonitorEvent(token.Id, low))
			_, err = ValidateUserToken(token.Key)
			require.NoError(t, err, "manual recovery clears the streak")

			var wg sync.WaitGroup
			errs := make(chan error, 4)
			for range cap(errs) {
				wg.Go(func() { errs <- recordTokenMonitorEvent(token.Id, low) })
			}
			wg.Wait()
			close(errs)
			for err := range errs {
				require.NoError(t, err)
			}
			_, err = ValidateUserToken(token.Key)
			assert.ErrorIs(t, err, ErrTokenMonitorDisabled, "concurrent samples must all count")
		})
	}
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
	require.NoError(t, recordTokenMonitorEvent(token.Id, cacheLow))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// A normal billing event does not trigger billing; still enabled.
	require.NoError(t, recordTokenMonitorEvent(token.Id, monitoredParams(token.Id, 100)))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)

	// Now a high charge triggers billing while cache is still triggered -> both true.
	require.NoError(t, recordTokenMonitorEvent(token.Id, monitoredParams(token.Id, 750001)))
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

	// Master off never disables or records state, even if an old task still
	// carries an active config in its context.
	off := cfg
	off.Enabled = false
	require.NoError(t, recordTokenMonitorEvent(token.Id, low))
	setMonitoredTokenConfig(t, token.Id, off)
	require.NoError(t, recordTokenMonitorEvent(token.Id, low))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)
	var state TokenMonitorState
	require.NoError(t, DB.First(&state, "token_id = ?", token.Id).Error)
	assert.JSONEq(t, `[true]`, state.CacheWindow, "disabled config must not append events")

	// Changing the threshold resets the previous single low event.
	changed := cfg
	changed.CacheHitThresholdPercent = 60
	setMonitoredTokenConfig(t, token.Id, changed)
	require.NoError(t, recordTokenMonitorEvent(token.Id, low))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)
	require.NoError(t, recordTokenMonitorEvent(token.Id, low))
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusDisabled, token.Status)
	assert.Equal(t, TokenMonitorRuleCacheHit, token.MonitorTriggeredRule)
}

func TestTokenMonitorCacheProbeKeepsReliableSamples(t *testing.T) {
	setupTokenMonitorTestDB(t)
	cfg := DefaultTokenMonitorConfig()
	cfg.Enabled = true
	cfg.BillingEnabled = false
	cfg.CacheEnabled = true
	cfg.CacheWindowN = 100
	cfg.CacheMaxLow = 99
	cfg.CacheHitThresholdPercent = 50
	token := createMonitoredToken(t, cfg, false)

	// Missing telemetry and zero-input requests never become probe samples.
	require.NoError(t, recordTokenMonitorEvent(token.Id, RecordConsumeLogParams{
		TokenId: token.Id, Quota: 1, CacheTelemetryAvailable: false, CacheInputTokens: 100,
	}))
	require.NoError(t, recordTokenMonitorEvent(token.Id, RecordConsumeLogParams{
		TokenId: token.Id, Quota: 1, CacheTelemetryAvailable: true, CacheInputTokens: 0,
	}))

	for i := 0; i < 14; i++ {
		require.NoError(t, recordTokenMonitorEvent(token.Id, RecordConsumeLogParams{
			TokenId:                 token.Id,
			Quota:                   1,
			CacheTelemetryAvailable: true,
			CacheInputTokens:        100,
			CacheHitTokens:          i * 7,
		}))
	}

	runtime := GetTokenMonitorRuntime(token.Id)
	require.Len(t, runtime.CacheSamples, TokenMonitorCacheProbeLimit)
	assert.Equal(t, 14.0, runtime.CacheSamples[0].Rate)
	assert.Equal(t, 91.0, runtime.CacheSamples[11].Rate)
	assert.NotZero(t, runtime.CacheSamples[11].At)

	var state TokenMonitorState
	require.NoError(t, DB.First(&state, "token_id = ?", token.Id).Error)
	assert.NotEmpty(t, state.CacheProbe)

	// Changing any rule resets the statistics including probe history.
	changed := cfg
	changed.CacheHitThresholdPercent = 60
	setMonitoredTokenConfig(t, token.Id, changed)
	require.NoError(t, recordTokenMonitorEvent(token.Id, RecordConsumeLogParams{
		TokenId: token.Id, Quota: 1, CacheTelemetryAvailable: true, CacheInputTokens: 100, CacheHitTokens: 80,
	}))
	runtime = GetTokenMonitorRuntime(token.Id)
	require.Len(t, runtime.CacheSamples, 1)
	assert.Equal(t, 80.0, runtime.CacheSamples[0].Rate)
}

func TestTokenMonitorRuntimeEmptySamplesAreArray(t *testing.T) {
	setupTokenMonitorTestDB(t)
	token := createMonitoredToken(t, DefaultTokenMonitorConfig(), false)
	runtime := GetTokenMonitorRuntime(token.Id)
	require.NotNil(t, runtime)
	assert.NotNil(t, runtime.CacheSamples)
	assert.Empty(t, runtime.CacheSamples)
}

func TestTokenUpdateAndDeleteResetMonitorState(t *testing.T) {
	setupTokenMonitorTestDB(t)
	cfg := DefaultTokenMonitorConfig()
	cfg.Enabled = true
	cfg.CacheEnabled = true
	cfg.CacheWindowN = 4
	cfg.CacheMaxLow = 1
	cfg.CacheHitThresholdPercent = 50
	token := createMonitoredToken(t, cfg, true)
	params := RecordConsumeLogParams{
		TokenId:                 token.Id,
		Quota:                   100,
		CacheTelemetryAvailable: true,
		CacheInputTokens:        100,
		CacheHitTokens:          20,
	}
	require.NoError(t, recordTokenMonitorEvent(token.Id, params))
	assert.NotEmpty(t, GetTokenMonitorRuntime(token.Id).CacheSamples)

	changed := cfg
	changed.CacheHitThresholdPercent = 60
	require.NoError(t, SetTokenMonitorConfig(&token, changed))
	require.NoError(t, token.UpdateWithMonitorReset())
	assert.Empty(t, GetTokenMonitorRuntime(token.Id).CacheSamples)

	params.CacheHitTokens = 10
	require.NoError(t, recordTokenMonitorEvent(token.Id, params))
	assert.Len(t, GetTokenMonitorRuntime(token.Id).CacheSamples, 1)
	require.NoError(t, token.Delete())
	var count int64
	require.NoError(t, DB.Model(&TokenMonitorState{}).Where("token_id = ?", token.Id).Count(&count).Error)
	assert.Zero(t, count)
}

func TestObserveTokenConsumeUsesPersistedConfig(t *testing.T) {
	setupTokenMonitorTestDB(t)
	cfg := DefaultTokenMonitorConfig()
	cfg.Enabled = true
	cfg.CacheEnabled = true
	cfg.CacheWindowN = 4
	cfg.CacheMaxLow = 1
	cfg.CacheHitThresholdPercent = 50
	token := createMonitoredToken(t, cfg, false)

	c, _ := gin.CreateTestContext(nil)
	common.SetContextKey(c, constant.ContextKeyTokenMonitorConfig, cfg)
	params := RecordConsumeLogParams{
		TokenId:                 token.Id,
		Quota:                   100,
		CacheTelemetryAvailable: true,
		CacheInputTokens:        100,
		CacheHitTokens:          55,
	}

	// An in-flight request still carries an active context after monitoring is
	// switched off. Persisted config wins, so no state is created.
	off := cfg
	off.Enabled = false
	setMonitoredTokenConfig(t, token.Id, off)
	observeTokenConsume(c, params)
	var count int64
	require.NoError(t, DB.Model(&TokenMonitorState{}).Where("token_id = ?", token.Id).Count(&count).Error)
	assert.Zero(t, count)

	// A stale 50% context must not override a persisted 60% threshold: 55% is
	// a low hit only under the new persisted rule.
	changed := cfg
	changed.CacheHitThresholdPercent = 60
	setMonitoredTokenConfig(t, token.Id, changed)
	observeTokenConsume(c, params)
	var state TokenMonitorState
	require.NoError(t, DB.First(&state, "token_id = ?", token.Id).Error)
	assert.JSONEq(t, `[true]`, state.CacheWindow)
}

func TestTokenMonitorRejectsImpossibleCacheTelemetry(t *testing.T) {
	setupTokenMonitorTestDB(t)
	cfg := DefaultTokenMonitorConfig()
	cfg.Enabled = true
	cfg.CacheEnabled = true
	cfg.CacheWindowN = 4
	cfg.CacheMaxLow = 0
	cfg.CacheHitThresholdPercent = 50
	token := createMonitoredToken(t, cfg, false)

	for _, hit := range []int{-1, 101} {
		require.NoError(t, recordTokenMonitorEvent(token.Id, RecordConsumeLogParams{
			TokenId:                 token.Id,
			Quota:                   100,
			CacheTelemetryAvailable: true,
			CacheInputTokens:        100,
			CacheHitTokens:          hit,
		}))
	}
	assert.Empty(t, GetTokenMonitorRuntime(token.Id).CacheSamples)
	token = loadMonitoredToken(t, token.Id)
	assert.Equal(t, common.TokenStatusEnabled, token.Status)
}

func TestTokenMonitorCacheProbeSanitizesStoredSamples(t *testing.T) {
	setupTokenMonitorTestDB(t)
	token := createMonitoredToken(t, DefaultTokenMonitorConfig(), false)
	raw := make([]string, 0, 17)
	for i := 0; i < 14; i++ {
		raw = append(raw, `{"rate":50,"at":1}`)
	}
	raw = append(raw, `{"rate":120}`, `{"rate":-1}`, `{"rate":75.04}`)
	require.NoError(t, DB.Create(&TokenMonitorState{
		TokenId:    token.Id,
		CacheProbe: "[" + strings.Join(raw, ",") + "]",
	}).Error)

	runtime := GetTokenMonitorRuntime(token.Id)
	require.Len(t, runtime.CacheSamples, TokenMonitorCacheProbeLimit)
	assert.Equal(t, 75.0, runtime.CacheSamples[TokenMonitorCacheProbeLimit-1].Rate)
}
