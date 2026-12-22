package model

import (
	"os"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

// An explicit isolated database permits running the same contracts on all engines.
func useGroupMetricsDatabase(t *testing.T) {
	t.Helper()
	dsn := os.Getenv("NEWAPI_GROUP_TEST_DSN")
	if dsn == "" {
		return
	}
	require.Contains(t, dsn, "test_group_metrics")
	var dialect gorm.Dialector
	kind := common.DatabaseTypeMySQL
	if strings.HasPrefix(dsn, "postgres://") {
		dialect = postgres.Open(dsn)
		kind = common.DatabaseTypePostgreSQL
	} else {
		dialect = mysql.Open(dsn)
	}
	database, err := gorm.Open(dialect, &gorm.Config{})
	require.NoError(t, err)
	previous, previousLogs := DB, LOG_DB
	mainKind, logKind := common.MainDatabaseType(), common.LogDatabaseType()
	DB, LOG_DB = database, database
	common.SetDatabaseTypes(kind, kind)
	initCol()
	t.Cleanup(func() {
		DB, LOG_DB = previous, previousLogs
		common.SetDatabaseTypes(mainKind, logKind)
		initCol()
		sqlDB, _ := database.DB()
		_ = sqlDB.Close()
	})
	for range 2 {
		require.NoError(t, database.AutoMigrate(&Option{}, &Channel{}, &Ability{}, &Token{}, &User{}, &Log{}))
	}
}

func TestTrimmedCacheHitRate(t *testing.T) {
	require.Nil(t, trimmedCacheHitRate(nil))
	require.Equal(t, 50.0, *trimmedCacheHitRate([]float64{0, 100}))
	require.Equal(t, 70.0, *trimmedCacheHitRate([]float64{0, 1, 2, 70, 98, 99, 100}))
	require.Equal(t, 75.0, *trimmedCacheHitRate([]float64{0, 1, 2, 70, 80, 98, 99, 100}))
}

func TestSaveGroupSettingsPreservesBindings(t *testing.T) {
	useGroupMetricsDatabase(t)
	t.Cleanup(func() {
		for _, table := range []string{"options", "channels", "abilities", "tokens"} {
			require.NoError(t, DB.Exec("DELETE FROM "+table).Error)
		}
	})
	previousOptions := common.OptionMap
	common.OptionMap = map[string]string{}
	t.Cleanup(func() { common.OptionMap = previousOptions })
	require.NoError(t, DB.AutoMigrate(&Option{}))
	oldRatios := ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(oldRatios)) })
	require.NoError(t, DB.Save(&Option{Key: "GroupRatio", Value: `{"rename-source":1,"other":2}`}).Error)
	require.NoError(t, DB.Save(&Option{Key: "AutoGroups", Value: `["rename-source","other"]`}).Error)
	channel := Channel{Group: "rename-source,other"}
	require.NoError(t, DB.Create(&channel).Error)
	require.NoError(t, DB.Create(&Ability{Group: "rename-source", Model: "model-a", ChannelId: channel.Id, Enabled: true}).Error)
	token := Token{Group: "rename-source", AutoGroups: `["rename-source","other"]`}
	require.NoError(t, DB.Create(&token).Error)
	values := map[string]string{"GroupRatio": `{"rename-target":1,"other":2}`, "UserUsableGroups": `{"rename-target":"rename-source"}`}
	require.NoError(t, SaveGroupSettings(values, map[string]string{"rename-source": "rename-target"}, `{"rename-source":1,"other":2}`))
	var updated Channel
	require.NoError(t, DB.First(&updated, channel.Id).Error)
	require.Equal(t, "rename-target,other", updated.Group)
	var ability Ability
	require.NoError(t, DB.Where("channel_id = ?", channel.Id).First(&ability).Error)
	require.Equal(t, "rename-target", ability.Group)
	var targetCount int64
	require.NoError(t, DB.Model(&Ability{}).Where(commonGroupCol+" = ?", "rename-source").Count(&targetCount).Error)
	require.Zero(t, targetCount)
	var updatedToken Token
	require.NoError(t, DB.First(&updatedToken, token.Id).Error)
	require.Equal(t, "rename-target", updatedToken.Group)
	require.JSONEq(t, `["rename-target","other"]`, updatedToken.AutoGroups)
	var option Option
	require.NoError(t, DB.Where(commonKeyCol+" = ?", "AutoGroups").First(&option).Error)
	require.JSONEq(t, `["rename-target","other"]`, option.Value)
	option = Option{}
	require.NoError(t, DB.Where(commonKeyCol+" = ?", "UserUsableGroups").First(&option).Error)
	require.JSONEq(t, `{"rename-target":"rename-source"}`, option.Value)
	require.NoError(t, SaveGroupSettings(map[string]string{"GroupRatio": `{"rename-final":1,"other":2}`}, nil, `{"rename-target":1,"other":2}`))
	require.NoError(t, DB.First(&updated, channel.Id).Error)
	require.Equal(t, "rename-final,other", updated.Group)
	require.NoError(t, UpdateOption("GroupRatio", `{"rename-via-option":1,"other":2}`))
	require.NoError(t, DB.First(&updated, channel.Id).Error)
	require.Equal(t, "rename-via-option,other", updated.Group)
	require.Error(t, SaveGroupSettings(values, nil, `{"rename-source":1,"other":2}`))
	cacheHitRatesCache.Lock()
	cacheHitRatesCache.at = time.Time{}
	cacheHitRatesCache.Unlock()
}

func TestRenameGroupReferences(t *testing.T) {
	value := map[string]any{"old": []any{"old", "other"}, "parent": map[string]any{"old": 0.5}}
	expected := map[string]any{"new": []any{"new", "other"}, "parent": map[string]any{"new": 0.5}}
	require.Equal(t, expected, renameGroupReferences(value, map[string]string{"old": "new"}))
	rules := map[string]any{"parent": map[string]any{"+:old": "old", "-:other": "unchanged"}}
	require.Equal(t, map[string]any{"parent": map[string]any{"+:new": "old", "-:other": "unchanged"}}, renameGroupOption("group_ratio_setting.group_special_usable_group", rules, map[string]string{"old": "new"}))
	categories := map[string]any{
		"categories":  []any{map[string]any{"id": "old", "name": "OpenAI"}},
		"assignments": map[string]any{"old": "old", "other": "old"},
	}
	require.Equal(t, map[string]any{
		"categories":  []any{map[string]any{"id": "old", "name": "OpenAI"}},
		"assignments": map[string]any{"new": "old", "other": "old"},
	}, renameGroupOption("group_ratio_setting.group_categories", categories, map[string]string{"old": "new"}))
}
