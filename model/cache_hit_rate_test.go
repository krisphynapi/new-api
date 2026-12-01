package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupCacheHitRateTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB, previousLogs := DB, LOG_DB
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Log{}))
	DB, LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	InitColumnNamesForTest()
	t.Cleanup(func() {
		DB, LOG_DB = previousDB, previousLogs
		common.SetDatabaseTypes(previousMainType, previousLogType)
		InitColumnNamesForTest()
		sqlDB, _ := db.DB()
		_ = sqlDB.Close()
	})
	return db
}

func jsonCacheTokens(tokens int) string {
	return `{"cache_tokens":` + itoa(tokens) + `}`
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	digits := ""
	for n > 0 {
		digits = string(rune('0'+n%10)) + digits
		n /= 10
	}
	return digits
}

func insertWeightedLog(t *testing.T, createdAt int64, prompt, cache int, group, modelName string) {
	t.Helper()
	require.NoError(t, LOG_DB.Create(&Log{
		Type: LogTypeConsume, Group: group, ModelName: modelName,
		PromptTokens: prompt, Other: jsonCacheTokens(cache), CreatedAt: createdAt,
	}).Error)
}

func TestCacheRateTokenWeighted(t *testing.T) {
	setupCacheHitRateTestDB(t)
	now := time.Now().Unix()
	// two real requests: 100k@50% and 100k@100% => (50k+100k)/200k = 75%
	insertWeightedLog(t, now-60, 100000, 50000, "g", "m")
	insertWeightedLog(t, now-60, 100000, 100000, "g", "m")
	rate, err := recentCacheHitRate("g", "m")
	require.NoError(t, err)
	require.NotNil(t, rate)
	require.Equal(t, 75.0, *rate)
}

func TestCacheRateExcludesProbes(t *testing.T) {
	setupCacheHitRateTestDB(t)
	now := time.Now().Unix()
	// many tiny probe requests (16 tokens, 0 cache) must not drag rate down
	for i := 0; i < 500; i++ {
		insertWeightedLog(t, now-60, 16, 0, "g", "m")
	}
	// one real request 100k @ 100%
	insertWeightedLog(t, now-60, 100000, 100000, "g", "m")
	rate, err := recentCacheHitRate("g", "m")
	require.NoError(t, err)
	require.NotNil(t, rate)
	require.Equal(t, 100.0, *rate, "probes must be excluded")
}

func TestCacheRateInsufficientByTokenVolume(t *testing.T) {
	setupCacheHitRateTestDB(t)
	now := time.Now().Unix()
	// 10 requests of 10000 tokens = 100000 total but below threshold after probe exclusion
	// use 9 requests => 90000 < 100000 -> nil
	for i := 0; i < 9; i++ {
		insertWeightedLog(t, now-60, 10000, 5000, "g", "m")
	}
	rate, err := recentCacheHitRate("g", "m")
	require.NoError(t, err)
	require.Nil(t, rate, "below token threshold must return nil")
	// add one more -> 100000 -> sufficient
	insertWeightedLog(t, now-60, 10000, 5000, "g", "m")
	rate, err = recentCacheHitRate("g", "m")
	require.NoError(t, err)
	require.NotNil(t, rate)
	require.Equal(t, 50.0, *rate)
}

func TestCacheRateExcludesOutOfWindow(t *testing.T) {
	setupCacheHitRateTestDB(t)
	now := time.Now().Unix()
	old := now - int64(cacheHitSampleWindowHours)*3600 - 10
	insertWeightedLog(t, old, 100000, 0, "g", "m")
	insertWeightedLog(t, now-60, 100000, 80000, "g", "m")
	rate, err := recentCacheHitRate("g", "m")
	require.NoError(t, err)
	require.NotNil(t, rate)
	require.Equal(t, 80.0, *rate, "out-of-window samples must be excluded")
}

func TestCacheRateInvalidOtherCountsAsZero(t *testing.T) {
	setupCacheHitRateTestDB(t)
	now := time.Now().Unix()
	for i := 0; i < 2; i++ {
		require.NoError(t, LOG_DB.Create(&Log{
			Type: LogTypeConsume, Group: "g", ModelName: "m",
			PromptTokens: 50000, Other: "not-json", CreatedAt: now - 60,
		}).Error)
	}
	rate, err := recentCacheHitRate("g", "m")
	require.NoError(t, err)
	require.NotNil(t, rate)
	require.Equal(t, 0.0, *rate)
}

func TestCacheRateScopesConsistent(t *testing.T) {
	setupCacheHitRateTestDB(t)
	now := time.Now().Unix()
	insertWeightedLog(t, now-60, 100000, 60000, "g", "m")
	byGroup, err := recentCacheHitRate("g", "")
	require.NoError(t, err)
	byModel, err := recentCacheHitRate("g", "m")
	require.NoError(t, err)
	require.NotNil(t, byGroup)
	require.NotNil(t, byModel)
	require.Equal(t, *byGroup, *byModel)
}
