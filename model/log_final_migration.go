package model

import (
	"time"

	"gorm.io/gorm"
)

const logIsFinalMigrationName = "log_is_final_v1"

// logSchemaMigration records log-database migrations that are too expensive
// to run on every process start (such as one-time backfills over a large logs
// table).
type logSchemaMigration struct {
	Name      string `gorm:"primaryKey;size:128"`
	AppliedAt int64  `gorm:"not null;default:0"`
}

func (logSchemaMigration) TableName() string {
	return "log_schema_migrations"
}

func migrateLogFinalization(db *gorm.DB) error {
	if err := db.AutoMigrate(&logSchemaMigration{}); err != nil {
		return err
	}
	var completed int64
	if err := db.Model(&logSchemaMigration{}).
		Where("name = ?", logIsFinalMigrationName).
		Count(&completed).Error; err != nil {
		return err
	}
	if completed > 0 {
		return nil
	}
	if err := backfillLogIsFinal(db); err != nil {
		return err
	}
	if err := ensureLogStatsIndexes(db); err != nil {
		return err
	}
	return db.Create(&logSchemaMigration{
		Name:      logIsFinalMigrationName,
		AppliedAt: time.Now().Unix(),
	}).Error
}

// backfillLogIsFinal marks every older retry attempt as non-final. It first
// asks the request_id index for duplicate request IDs, then resolves only
// those candidates in batches, avoiding a full table scan/window sort of the
// multi-gigabyte logs table on every fresh migration.
func backfillLogIsFinal(db *gorm.DB) error {
	rows, err := db.Table("logs").
		Select("request_id").
		Where("request_id IS NOT NULL AND request_id <> ''").
		Group("request_id").
		Having("COUNT(*) > 1").
		Rows()
	if err != nil {
		return err
	}
	var requestIDs []string
	for rows.Next() {
		var requestID string
		if err := rows.Scan(&requestID); err != nil {
			_ = rows.Close()
			return err
		}
		requestIDs = append(requestIDs, requestID)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}

	type logAttempt struct {
		Id        int
		UserId    int
		RequestId string
	}
	type attemptKey struct {
		userId    int
		requestId string
	}
	const chunkSize = 500
	updateBatch := func(ids []int) error {
		const updateSize = 500
		for start := 0; start < len(ids); start += updateSize {
			end := start + updateSize
			if end > len(ids) {
				end = len(ids)
			}
			if err := db.Table("logs").
				Where("id IN ?", ids[start:end]).
				UpdateColumn("is_final", false).Error; err != nil {
				return err
			}
		}
		return nil
	}

	for start := 0; start < len(requestIDs); start += chunkSize {
		end := start + chunkSize
		if end > len(requestIDs) {
			end = len(requestIDs)
		}
		var attempts []logAttempt
		if err := db.Table("logs").
			Select("id, user_id, request_id").
			Where("request_id IN ?", requestIDs[start:end]).
			Order("id DESC").
			Find(&attempts).Error; err != nil {
			return err
		}
		seen := make(map[attemptKey]struct{}, len(attempts))
		olderIDs := make([]int, 0)
		for _, attempt := range attempts {
			key := attemptKey{userId: attempt.UserId, requestId: attempt.RequestId}
			if _, ok := seen[key]; ok {
				olderIDs = append(olderIDs, attempt.Id)
				continue
			}
			seen[key] = struct{}{}
		}
		if err := updateBatch(olderIDs); err != nil {
			return err
		}
	}
	return nil
}

// ensureLogStatsIndexes adds covering partial indexes used by the log summary
// endpoint. PostgreSQL-only: INCLUDE and partial indexes are not portable to
// SQLite/MySQL/ClickHouse. CONCURRENTLY keeps production writes unblocked.
func ensureLogStatsIndexes(db *gorm.DB) error {
	if db.Dialector.Name() != "postgres" {
		return nil
	}
	statements := []string{
		`CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_logs_stats_final_cover
ON logs (created_at, id)
INCLUDE (user_id, type, username, model_name, token_name, channel_id, "group", quota, prompt_tokens, completion_tokens)
WHERE is_final = true`,
		`CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_logs_user_stats_final_cover
ON logs (user_id, created_at, id)
INCLUDE (type, username, model_name, token_name, channel_id, "group", quota, prompt_tokens, completion_tokens)
WHERE is_final = true`,
	}
	for _, statement := range statements {
		if err := db.Exec(statement).Error; err != nil {
			return err
		}
	}
	return nil
}
