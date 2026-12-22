package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRenameTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	prevDB, prevLogs := DB, LOG_DB
	prevMain, prevLog := common.MainDatabaseType(), common.LogDatabaseType()
	prevOptionMap := common.OptionMap
	common.OptionMapRWMutex.Lock()
	common.OptionMap = make(map[string]string)
	common.OptionMapRWMutex.Unlock()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &PerfMetric{}, &Option{}, &Model{}, &Token{}, &User{}))
	DB, LOG_DB = db, db
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	InitColumnNamesForTest()
	// Known price map state; restore after test.
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"old-model":2.5,"other":1}`))
	t.Cleanup(func() {
		DB, LOG_DB = prevDB, prevLogs
		common.OptionMapRWMutex.Lock()
		common.OptionMap = prevOptionMap
		common.OptionMapRWMutex.Unlock()
		common.SetDatabaseTypes(prevMain, prevLog)
		InitColumnNamesForTest()
		_ = ratio_setting.UpdateModelRatioByJSONString(`{}`)
		sqlDB, _ := db.DB()
		_ = sqlDB.Close()
	})
	return db
}

func TestRenameModelMetadataMigratesAllReferences(t *testing.T) {
	setupRenameTestDB(t)

	// Channel with exact name plus a similar name that must not change.
	ch := Channel{Name: "c", Type: 1, Models: "old-model,old-model-preview"}
	require.NoError(t, DB.Create(&ch).Error)
	require.NoError(t, ch.UpdateAbilities(DB))

	require.NoError(t, DB.Create(&PerfMetric{ModelName: "old-model", Group: "default", BucketTs: 100, RequestCount: 5}).Error)

	require.NoError(t, RenameModelMetadata("old-model", "new-model"))

	// channel models: exact replaced, similar untouched.
	var got Channel
	require.NoError(t, DB.First(&got, ch.Id).Error)
	require.Contains(t, got.GetModels(), "new-model")
	require.Contains(t, got.GetModels(), "old-model-preview")
	require.NotContains(t, got.GetModels(), "old-model")

	// abilities: no old model remains.
	var oldAbilities int64
	DB.Model(&Ability{}).Where("model = ?", "old-model").Count(&oldAbilities)
	require.Equal(t, int64(0), oldAbilities)

	// perf_metrics history renamed.
	var oldPerf int64
	DB.Model(&PerfMetric{}).Where("model_name = ?", "old-model").Count(&oldPerf)
	require.Equal(t, int64(0), oldPerf)
	var newPerf int64
	DB.Model(&PerfMetric{}).Where("model_name = ?", "new-model").Count(&newPerf)
	require.Equal(t, int64(1), newPerf)

	// price map: key migrated, value preserved.
	ratio, ok := ratio_setting.GetModelRatioCopy()["new-model"]
	require.True(t, ok)
	require.Equal(t, 2.5, ratio)
	_, ok = ratio_setting.GetModelRatioCopy()["old-model"]
	require.False(t, ok)
}

func TestRenameModelMetadataRejectsInvalid(t *testing.T) {
	setupRenameTestDB(t)
	require.Error(t, RenameModelMetadata("", "x"))
	require.Error(t, RenameModelMetadata("same", "same"))
}

func TestRenameGroupMigratesPerfMetrics(t *testing.T) {
	setupRenameTestDB(t)
	require.NoError(t, DB.Create(&PerfMetric{ModelName: "m", Group: "old-group", BucketTs: 100, RequestCount: 3}).Error)
	// Seed GroupRatio so baseline/expected checks pass.
	require.NoError(t, DB.Create(&Option{Key: "GroupRatio", Value: `{"old-group":1}`}).Error)

	require.NoError(t, SaveGroupSettings(
		map[string]string{"GroupRatio": `{"new-group":1}`},
		map[string]string{"old-group": "new-group"},
		`{"old-group":1}`,
	))

	var oldCount, newCount int64
	DB.Model(&PerfMetric{}).Where(commonGroupCol+" = ?", "old-group").Count(&oldCount)
	DB.Model(&PerfMetric{}).Where(commonGroupCol+" = ?", "new-group").Count(&newCount)
	require.Equal(t, int64(0), oldCount)
	require.Equal(t, int64(1), newCount)
}

func TestSaveGroupSettingsAllowsPartialOptionUpdate(t *testing.T) {
	setupRenameTestDB(t)
	previousCategories := ratio_setting.GetGroupRatioSetting().GroupCategories
	t.Cleanup(func() {
		ratio_setting.GetGroupRatioSetting().GroupCategories = previousCategories
	})
	require.NoError(t, DB.Create(&Option{Key: "GroupRatio", Value: `{"default":1}`}).Error)

	categories := `{"categories":[{"id":"openai","name":"OpenAI"}],"assignments":{"default":"openai"}}`
	require.NoError(t, SaveGroupSettings(
		map[string]string{"group_ratio_setting.group_categories": categories},
		nil,
		`{"default":1}`,
	))

	var option Option
	require.NoError(t, DB.Where(commonKeyCol+" = ?", "group_ratio_setting.group_categories").First(&option).Error)
	require.JSONEq(t, categories, option.Value)
	require.Equal(t, "openai", ratio_setting.GetGroupCategoriesCopy().Assignments["default"])
	var ratio Option
	require.NoError(t, DB.Where(commonKeyCol+" = ?", "GroupRatio").First(&ratio).Error)
	require.JSONEq(t, `{"default":1}`, ratio.Value)
	require.Error(t, SaveGroupSettings(map[string]string{"GroupRatio": `{`}, nil, `{"default":1}`))
}
