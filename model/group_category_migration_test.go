package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMigrateGroupCategoryAssignmentsBackfillsMissingOnly(t *testing.T) {
	setupRenameTestDB(t)
	seed := `{
		"categories":[
			{"id":"openai","name":"OpenAI"},
			{"id":"deepseek","name":"DeepSeek"},
			{"id":"gemini","name":"Google Gemini"},
			{"id":"general","name":"综合 / 福利"},
			{"id":"custom","name":"Agnes"}
		],
		"assignments":{
			"🎨Agnes🎨":"custom",
			"🌐Gemini 企业🌐":"gemini",
			"Test":"custom"
		}
	}`
	ratios := `{
		"🎨Agnes🎨":1,
		"🌐Gemini 企业🌐":1,
		"Deepseek UltraFast":1,
		"Deepseek 管房":1,
		"Per Req":1,
		"Rice":1,
		"Test":1,
		"临时":1,
		"前沿模型":1,
		"限时福利":1
	}`
	require.NoError(t, DB.Create(&Option{Key: "GroupRatio", Value: ratios}).Error)
	require.NoError(t, DB.Create(&Option{Key: groupCategoriesOptionKey, Value: seed}).Error)

	require.NoError(t, MigrateGroupCategoryAssignments())

	var option Option
	require.NoError(t, DB.Where(commonKeyCol+" = ?", groupCategoriesOptionKey).First(&option).Error)
	var got ratio_setting.GroupCategorySetting
	require.NoError(t, common.UnmarshalJsonStr(option.Value, &got))
	assert.Equal(t, map[string]string{
		"🎨Agnes🎨":            "custom",
		"🌐Gemini 企业🌐":        "gemini",
		"Test":               "custom", // explicit assignment is never overwritten
		"Deepseek UltraFast": "deepseek",
		"Deepseek 管房":        "deepseek",
		"Per Req":            "gemini",
		"Rice":               "general",
		"临时":                 "general",
		"前沿模型":               "general",
		"限时福利":               "general",
	}, got.Assignments)

	// An admin deliberately clears a backfilled assignment later; the
	// one-time migration must not put it back on the next start.
	got.Assignments["Test"] = ""
	delete(got.Assignments, "Test")
	delete(got.Assignments, "Rice")
	normalized, err := ratio_setting.NormalizeGroupCategorySetting(got)
	require.NoError(t, err)
	raw, err := common.Marshal(normalized)
	require.NoError(t, err)
	require.NoError(t, DB.Model(&Option{}).Where(commonKeyCol+" = ?", groupCategoriesOptionKey).Update("value", string(raw)).Error)

	require.NoError(t, MigrateGroupCategoryAssignments())
	require.NoError(t, DB.Where(commonKeyCol+" = ?", groupCategoriesOptionKey).First(&option).Error)
	require.NoError(t, common.UnmarshalJsonStr(option.Value, &got))
	assert.NotContains(t, got.Assignments, "Rice")
}

func TestMigrateGroupCategoryAssignmentsSkipsUnknownGroupsAndPreservesMalformedValue(t *testing.T) {
	setupRenameTestDB(t)
	require.NoError(t, DB.Create(&Option{Key: "GroupRatio", Value: `{"unrelated":1}`}).Error)
	seed := `{"categories":[{"id":"general","name":"综合"}],"assignments":{"unrelated":"general"}}`
	require.NoError(t, DB.Create(&Option{Key: groupCategoriesOptionKey, Value: seed}).Error)
	require.NoError(t, MigrateGroupCategoryAssignments())
	var option Option
	require.NoError(t, DB.Where(commonKeyCol+" = ?", groupCategoriesOptionKey).First(&option).Error)
	assert.JSONEq(t, seed, option.Value)

	// Malformed option is left untouched and no completion flag is written.
	_ = DB.Where(commonKeyCol+" = ?", groupCategoriesBackfillKey).Delete(&Option{}).Error
	_ = DB.Where(commonKeyCol+" = ?", groupCategoriesOptionKey).Delete(&Option{}).Error
	require.NoError(t, DB.Create(&Option{Key: groupCategoriesOptionKey, Value: `{bad`}).Error)
	require.NoError(t, MigrateGroupCategoryAssignments())
	require.NoError(t, DB.Where(commonKeyCol+" = ?", groupCategoriesOptionKey).First(&option).Error)
	assert.Equal(t, `{bad`, option.Value)
	var flag Option
	assert.Error(t, DB.Where(commonKeyCol+" = ?", groupCategoriesBackfillKey).First(&flag).Error)
}
