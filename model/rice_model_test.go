package model

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRiceModelTestDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&RiceBalance{}, &RiceModelLimit{}, &RiceDailyAdmission{}, &Log{}))
	oldDB, oldLogDB := DB, LOG_DB
	DB, LOG_DB = db, db
	clearRiceUsageCache()
	InitColumnNamesForTest()
	t.Cleanup(func() {
		DB, LOG_DB = oldDB, oldLogDB
		clearRiceUsageCache()
		InitColumnNamesForTest()
	})
}

// TestGetRiceModelUsageForUserComputesRemaining 校验用户侧模型额度的口径：
// 只统计 Rice 分组、区分全站与本人、剩余为 -1 表示该维度不限。
func TestGetRiceModelUsageForUserComputesRemaining(t *testing.T) {
	setupRiceModelTestDB(t)
	withRiceSetting(t, 1, 3, 200, 1)

	require.NoError(t, SetRiceModelLimit("luna-model", 0, 600_000_000))
	require.NoError(t, SetRiceModelLimit("glm-model", 10_000_000, 0))

	now := time.Now().Unix()
	rows := []Log{
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 300_000_000, CompletionTokens: 100_000_000},
		{UserId: 9, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 80_000_000, CompletionTokens: 20_000_000},
		// 付费分组不计入模型额度
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Luna", PromptTokens: 900_000_000},
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "glm-model", Group: "Rice", PromptTokens: 4_000_000},
		// 昨天的用量不计入
		{UserId: 7, CreatedAt: now - 48*3600, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 500_000_000},
	}
	require.NoError(t, DB.Create(&rows).Error)

	items, err := GetRiceModelUsageForUser(7, 0)
	require.NoError(t, err)

	byName := map[string]RiceModelUserRow{}
	for _, item := range items {
		byName[item.ModelName] = item
	}

	luna, ok := byName["luna-model"]
	require.True(t, ok)
	assert.EqualValues(t, 500_000_000, luna.Tokens, "全站只统计 Rice 分组当天")
	assert.EqualValues(t, 400_000_000, luna.MyTokens)
	assert.EqualValues(t, 600_000_000, luna.GlobalLimitTokens)
	assert.EqualValues(t, 100_000_000, luna.GlobalRemainingTokens)
	assert.EqualValues(t, 0, luna.UserLimitTokens)
	assert.EqualValues(t, RiceRemainingUnlimited, luna.UserRemainingTokens, "个人不限额时剩余用 -1 表示")

	glm, ok := byName["glm-model"]
	require.True(t, ok)
	assert.EqualValues(t, 4_000_000, glm.MyTokens)
	assert.EqualValues(t, 10_000_000, glm.UserLimitTokens)
	assert.EqualValues(t, 6_000_000, glm.UserRemainingTokens)
	assert.EqualValues(t, RiceRemainingUnlimited, glm.GlobalRemainingTokens)
}

// TestGetRiceModelUsageForUserDisabled 关闭 Rice 时不向用户暴露任何模型额度行。
func TestGetRiceModelUsageForUserDisabled(t *testing.T) {
	setupRiceModelTestDB(t)
	require.NoError(t, SetRiceModelLimit("luna-model", 0, 600_000_000))

	s := operation_setting.GetRiceSetting()
	old := *s
	*s = operation_setting.RiceSetting{Enabled: false}
	t.Cleanup(func() { *s = old })

	items, err := GetRiceModelUsageForUser(7, 0)
	require.NoError(t, err)
	assert.Empty(t, items)
}

func TestRiceReservationLoadsPriorUsageAndHonorsLimitUpdates(t *testing.T) {
	setupRiceModelTestDB(t)
	withRiceSetting(t, 20, 30, 200, 1)

	require.NoError(t, SetRiceModelLimit("luna-model", 0, 600_000_000))
	require.NoError(t, SetRiceModelLimit("glm-model", 500, 1000))

	now := time.Now().Unix()
	require.NoError(t, DB.Create(&[]Log{
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 300_000_000},
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "glm-model", Group: "Rice", PromptTokens: 400},
	}).Error)

	_, err := ReserveRiceQuota(7, "luna-model", 200_000_000)
	require.NoError(t, err)

	_, err = ReserveRiceQuota(7, "luna-model", 150_000_000)
	var quotaErr *RiceModelQuotaError
	require.ErrorAs(t, err, &quotaErr)
	assert.Equal(t, "global", quotaErr.Scope)

	_, err = ReserveRiceQuota(7, "glm-model", 200)
	require.ErrorAs(t, err, &quotaErr)
	assert.Equal(t, "user", quotaErr.Scope)

	// Clearing the limit must invalidate the cached RiceModelLimits immediately.
	require.NoError(t, SetRiceModelLimit("luna-model", 0, 0))
	interim, err := ReserveRiceQuota(7, "luna-model", 999_000_000)
	require.NoError(t, err)
	require.NoError(t, SetRiceModelLimit("luna-model", 0, 600_000_000))
	_, err = ReserveRiceQuota(7, "luna-model", 1)
	require.ErrorAs(t, err, &quotaErr)
	assert.EqualValues(t, 1_499_000_000, quotaErr.Used)
	require.NoError(t, interim.Cancel())
	_, err = ReserveRiceQuota(7, "luna-model", 100_000_000)
	require.NoError(t, err)
}

func TestHasRiceCheckinPassPopulatesPositiveCache(t *testing.T) {
	setupRiceModelTestDB(t)
	require.NoError(t, DB.AutoMigrate(&Checkin{}))

	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.Local
	}
	today := time.Now().In(loc).Format("2006-01-02")
	require.NoError(t, DB.Create(&Checkin{UserId: 17, CheckinDate: today, QuotaAwarded: 100}).Error)

	ok, err := HasRiceCheckinPass(17)
	require.NoError(t, err)
	assert.True(t, ok)
	assert.True(t, hasCheckedInDateCacheHit(DB, today, 17))
}

func TestRiceAdmissionDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dsn := map[string]string{"sqlite": "local", "mysql": os.Getenv("TEST_MYSQL_DSN"), "postgres": os.Getenv("TEST_POSTGRES_DSN")}[dialect]
			if dsn == "" {
				t.Skip("test database DSN not configured")
			}
			oldDB, oldLog, oldPath := DB, LOG_DB, common.SQLitePath
			oldType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
			t.Cleanup(func() {
				DB, LOG_DB, common.SQLitePath = oldDB, oldLog, oldPath
				common.SetDatabaseTypes(oldType, oldLogType)
				initCol()
			})
			common.SQLitePath = filepath.Join(t.TempDir(), "rice.sqlite") + "?_pragma=busy_timeout(10000)&_pragma=journal_mode(WAL)&_txlock=immediate"
			t.Setenv("RICE_TEST_DSN", dsn)
			db, kind, err := chooseDB("RICE_TEST_DSN", false)
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
			sqlDB.SetMaxOpenConns(4)
			DB, LOG_DB = db, db
			common.SetDatabaseTypes(kind, kind)
			initCol()
			var version string
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Log(version)
			for _, table := range []any{&RiceBalance{}, &RiceModelLimit{}, &RiceDailyAdmission{}, &Log{}} {
				require.False(t, db.Migrator().HasTable(table), "use a fresh disposable database")
				require.NoError(t, db.AutoMigrate(table))
				t.Cleanup(func() { assert.NoError(t, db.Migrator().DropTable(table)) })
			}
			withRiceSetting(t, 1, 3, 0, 1)
			for _, scope := range []string{"global", "user", "site"} {
				t.Run(scope, func(t *testing.T) {
					users := [2]int64{71, 72}
					switch scope {
					case "global":
						require.NoError(t, SetRiceModelLimit(scope, 0, 10))
					case "user":
						users[1] = users[0]
						require.NoError(t, SetRiceModelLimit(scope, 10, 20))
					case "site":
						operation_setting.GetRiceSetting().SiteTotalCapE = 1e-7
					}
					var reservations [2]RiceReservation
					var errs [2]error
					var wg sync.WaitGroup
					start := make(chan struct{})
					for i := range users {
						wg.Go(func() { <-start; reservations[i], errs[i] = ReserveRiceQuota(users[i], scope, 7) })
					}
					close(start)
					wg.Wait()
					winner := 0
					if errs[0] != nil {
						winner = 1
					}
					require.NoError(t, errs[winner])
					rejected := errs[1-winner]
					if scope == "site" {
						require.ErrorIs(t, rejected, ErrRiceSiteQuotaExceeded)
					} else {
						var quotaErr *RiceModelQuotaError
						require.ErrorAs(t, rejected, &quotaErr)
						assert.Equal(t, scope, quotaErr.Scope)
						assert.EqualValues(t, 7, quotaErr.Used)
					}
					require.NoError(t, reservations[winner].Adjust(-7))
					next, err := ReserveRiceQuota(users[1-winner], scope, 10)
					require.NoError(t, err)
					require.NoError(t, next.Adjust(-10))
				})
			}
		})
	}
}

func TestRiceCrossDayRefundOnlyRestoresPermanentShare(t *testing.T) {
	setupRiceModelTestDB(t)
	withRiceSetting(t, 1, 3, 0, 1)
	date, _ := riceToday()
	require.NoError(t, DB.Create(&RiceBalance{UserId: 17, DailyDate: date, DailyUsedTokens: 8, DailyTotalUsedTokens: 8, PermanentUsedTokens: 4}).Error)
	r := RiceReservation{UserID: 17, date: date - 1, amount: 14, permanent: 4}
	require.NoError(t, r.Adjust(-14))
	rb, err := GetRiceBalanceReadOnly(17)
	require.NoError(t, err)
	assert.EqualValues(t, 8, rb.DailyUsedTokens)
	assert.EqualValues(t, 8, rb.DailyTotalUsedTokens)
	assert.EqualValues(t, 4, rb.PermanentTokens)
}

func TestRiceRefundPreservesDailyAndPermanentSplit(t *testing.T) {
	setupRiceModelTestDB(t)
	withRiceSetting(t, 1e-7, 3, 0, 1)
	require.NoError(t, DB.AutoMigrate(&EmptyOutputRefund{}))
	require.NoError(t, SetRiceModelLimit("limited", 15, 15))
	_, err := AdjustRiceAdminQuota(7, 0, 20, 0)
	require.NoError(t, err)
	r, err := ReserveRiceQuota(7, "limited", 15)
	require.NoError(t, err)
	require.NoError(t, r.Adjust(-2))
	rb, err := GetRiceBalanceReadOnly(7)
	require.NoError(t, err)
	assert.EqualValues(t, 10, rb.DailyUsedTokens)
	assert.EqualValues(t, 17, rb.PermanentTokens)
	other := NewLogOther()
	other.SetPublic("billing_source", "rice")
	r.RecordRiceCharge(other)
	row := Log{Id: 1, UserId: 7, ModelName: "limited", PromptTokens: 13, CreatedAt: time.Now().Unix(), Other: other.JSONString()}
	require.NoError(t, RefundEmptyOutput(row))
	require.NoError(t, RefundEmptyOutput(row))
	rb, err = GetRiceBalanceReadOnly(7)
	require.NoError(t, err)
	assert.Zero(t, rb.DailyTotalUsedTokens)
	assert.EqualValues(t, 20, rb.PermanentTokens)
	r, err = ReserveRiceQuota(7, "limited", 15)
	require.NoError(t, err)
	r.date--
	r.RecordRiceCharge(other)
	row.Id, row.Other, row.CreatedAt = 2, other.JSONString(), row.CreatedAt-86400
	require.NoError(t, RefundEmptyOutput(row))
	rb, err = GetRiceBalanceReadOnly(7)
	require.NoError(t, err)
	assert.EqualValues(t, 20, rb.PermanentTokens)
	assert.EqualValues(t, 10, rb.DailyUsedTokens)
}

func TestRiceAdmissionUsesSeparateLogDatabase(t *testing.T) {
	setupRiceModelTestDB(t)
	withRiceSetting(t, 1, 3, 0, 1)
	logs, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	LOG_DB = logs
	require.NoError(t, logs.AutoMigrate(&Log{}))
	require.NoError(t, logs.Create(&Log{UserId: 7, CreatedAt: time.Now().Unix(), Type: LogTypeConsume, ModelName: "limited", Group: "Rice", PromptTokens: 7}).Error)
	require.NoError(t, SetRiceModelLimit("limited", 0, 10))
	_, err = ReserveRiceQuota(8, "limited", 4)
	var quotaErr *RiceModelQuotaError
	require.ErrorAs(t, err, &quotaErr)
	assert.EqualValues(t, 7, quotaErr.Used)
}

// TestGetRiceModelUsageForUserCachesAggregate 校验聚合短缓存：TTL 内复用结果，清除后立即反映新日志。
func TestGetRiceModelUsageForUserCachesAggregate(t *testing.T) {
	setupRiceModelTestDB(t)
	withRiceSetting(t, 1, 3, 200, 1)

	now := time.Now().Unix()
	require.NoError(t, DB.Create(&[]Log{
		{UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 100},
	}).Error)

	items, err := GetRiceModelUsageForUser(7, 0)
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.EqualValues(t, 100, items[0].Tokens)
	assert.EqualValues(t, 100, items[0].MyTokens)

	require.NoError(t, DB.Create(&Log{
		UserId: 7, CreatedAt: now, Type: LogTypeConsume, ModelName: "luna-model", Group: "Rice", PromptTokens: 50,
	}).Error)

	items, err = GetRiceModelUsageForUser(7, 0)
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.EqualValues(t, 100, items[0].Tokens, "TTL 内应返回缓存聚合")

	clearRiceUsageCache()
	items, err = GetRiceModelUsageForUser(7, 0)
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.EqualValues(t, 150, items[0].Tokens)
	assert.EqualValues(t, 150, items[0].MyTokens)
}
