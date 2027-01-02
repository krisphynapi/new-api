package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestLogFinalizationBackfillAndPaginationStats(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Log{}))
	oldDB, oldLogDB := DB, LOG_DB
	oldMaster, oldMemory := common.IsMasterNode, common.MemoryCacheEnabled
	oldLogType := common.LogDatabaseType()
	DB, LOG_DB = db, db
	common.IsMasterNode, common.MemoryCacheEnabled = true, false
	common.SetLogDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		DB, LOG_DB = oldDB, oldLogDB
		common.IsMasterNode, common.MemoryCacheEnabled = oldMaster, oldMemory
		common.SetLogDatabaseType(oldLogType)
	})

	// Simulate legacy rows written before is_final existed: all default true.
	oldTime := time.Now().Unix() - 3600
	legacy := []Log{
		{UserId: 7, CreatedAt: oldTime, Type: LogTypeError, RequestId: "retry-legacy", Quota: 0, Content: "old attempt"},
		{UserId: 7, CreatedAt: oldTime, Type: LogTypeConsume, RequestId: "retry-legacy", Quota: 10, PromptTokens: 5, CompletionTokens: 5, Content: "final attempt"},
		{UserId: 7, CreatedAt: oldTime, Type: LogTypeConsume, RequestId: "", Quota: 20, PromptTokens: 10, CompletionTokens: 10, Content: "legacy no request id"},
	}
	for i := range legacy {
		require.NoError(t, db.Create(&legacy[i]).Error)
	}
	require.NoError(t, migrateLogFinalization(db))
	// A restart must not rerun the one-time backfill.
	require.NoError(t, migrateLogFinalization(db))

	var finalCount int64
	require.NoError(t, db.Model(&Log{}).Where("is_final = true").Count(&finalCount).Error)
	require.EqualValues(t, 2, finalCount)

	stat, err := SumUsedQuota(LogFilter{UserId: 7})
	require.NoError(t, err)
	require.Equal(t, Stat{Total: 2, Quota: 30}, Stat{Total: stat.Total, Quota: stat.Quota})

	// New writes finalize the previous attempt at creation time.
	newAttempt := &Log{UserId: 7, Type: LogTypeConsume, RequestId: "retry-legacy", Quota: 40, PromptTokens: 3, CompletionTokens: 2, CreatedAt: time.Now().Unix(), Content: "new final"}
	require.NoError(t, createLog(newAttempt))
	var previous Log
	require.NoError(t, db.Where("content = ?", "final attempt").First(&previous).Error)
	require.False(t, previous.IsFinal)
	require.True(t, newAttempt.IsFinal)

	stat, err = SumUsedQuota(LogFilter{UserId: 7})
	require.NoError(t, err)
	require.Equal(t, Stat{Total: 2, Quota: 60, Rpm: 1, Tpm: 5, Qpm: 40}, stat)
}
