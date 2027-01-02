package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestLogListHidesIntermediateRetryAttemptsByDefault(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Log{}))
	oldDB, oldLogDB := DB, LOG_DB
	oldMaster, oldMemory := common.IsMasterNode, common.MemoryCacheEnabled
	DB, LOG_DB = db, db
	common.IsMasterNode, common.MemoryCacheEnabled = true, false
	t.Cleanup(func() {
		DB, LOG_DB = oldDB, oldLogDB
		common.IsMasterNode, common.MemoryCacheEnabled = oldMaster, oldMemory
	})
	rows := []Log{
		{UserId: 7, Type: LogTypeError, RequestId: "retry-1", Content: "attempt 1"},
		{UserId: 7, Type: LogTypeError, RequestId: "retry-1", Content: "attempt 2"},
		{UserId: 7, Type: LogTypeConsume, RequestId: "retry-1", Content: "final"},
		{UserId: 7, Type: LogTypeConsume, RequestId: "", Content: "legacy-1"},
		{UserId: 7, Type: LogTypeConsume, RequestId: "", Content: "legacy-2"},
	}
	for i := range rows {
		if rows[i].RequestId == "" {
			// Legacy rows bypass createLog and have no request id.
			require.NoError(t, db.Create(&rows[i]).Error)
			continue
		}
		require.NoError(t, createLog(&rows[i]))
	}
	userID := 7
	logs, total, err := GetUserLogs(userID, LogFilter{}, 0, 20)
	require.NoError(t, err)
	require.EqualValues(t, 3, total)
	require.Len(t, logs, 3)
	contents := make([]string, 0, len(logs))
	for _, l := range logs {
		contents = append(contents, l.Content)
	}
	require.ElementsMatch(t, []string{"final", "legacy-1", "legacy-2"}, contents)

	all, total, err := GetUserLogs(userID, LogFilter{IncludeRetries: true}, 0, 20)
	require.NoError(t, err)
	require.EqualValues(t, 5, total)
	require.Len(t, all, 5)
}
