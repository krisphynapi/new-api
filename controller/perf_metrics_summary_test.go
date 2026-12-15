package controller

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupPerfMetricsSummaryTest(t *testing.T) {
	t.Helper()
	previousDB := model.DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.PerfMetric{}))
	model.DB = database
	previousMain := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	model.InitColumnNamesForTest()
	previousGroupRatio := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":2}`))
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(previousMain)
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(previousGroupRatio))
		if sqlDB, err := database.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
}

func callPerfMetricsSummary(t *testing.T) map[string]any {
	t.Helper()
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest("GET", "/api/perf-metrics/summary?hours=24", nil)
	GetPerfMetricsSummary(c)
	require.Equal(t, 200, recorder.Code, recorder.Body.String())

	var payload struct {
		Success bool           `json:"success"`
		Data    map[string]any `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	require.True(t, payload.Success)
	return payload.Data
}

func summaryModels(t *testing.T, data map[string]any) map[string]map[string]any {
	t.Helper()
	raw, ok := data["models"].([]any)
	require.True(t, ok, "models must be an array")
	result := make(map[string]map[string]any, len(raw))
	for _, item := range raw {
		entry, ok := item.(map[string]any)
		require.True(t, ok)
		name, ok := entry["model_name"].(string)
		require.True(t, ok)
		result[name] = entry
	}
	return result
}

func summaryGroups(t *testing.T, data map[string]any) map[string]map[string]any {
	t.Helper()
	raw, ok := data["groups"].([]any)
	require.True(t, ok, "groups must be an array")
	result := make(map[string]map[string]any, len(raw))
	for _, item := range raw {
		entry, ok := item.(map[string]any)
		require.True(t, ok)
		group, ok := entry["group"].(string)
		require.True(t, ok)
		_, exists := result[group]
		require.False(t, exists, "duplicated group entry: %s", group)
		result[group] = entry
	}
	return result
}

func TestPerfMetricsSummaryListsModelsWithoutTraffic(t *testing.T) {
	setupPerfMetricsSummaryTest(t)

	for _, ability := range []model.Ability{
		{Group: "default", Model: "brand-new-chat", ChannelId: 1, Enabled: true},
		{Group: "vip", Model: "brand-new-chat", ChannelId: 2, Enabled: true},
		{Group: "default", Model: "disabled-channel-model", ChannelId: 3, Enabled: false},
	} {
		require.NoError(t, model.DB.Create(&ability).Error)
	}

	models := summaryModels(t, callPerfMetricsSummary(t))

	entry, ok := models["brand-new-chat"]
	require.True(t, ok, "a model served by an enabled channel must appear even with no requests")
	assert.Equal(t, true, entry["no_traffic"])
	groups, ok := entry["groups"].([]any)
	require.True(t, ok)
	assert.ElementsMatch(t, []any{"default", "vip"}, groups)
	assert.NotEmpty(t, entry["type"], "model type is classified from the model name")

	_, hidden := models["disabled-channel-model"]
	assert.False(t, hidden, "models only served by disabled abilities stay hidden")
}

func TestPerfMetricsSummaryDoesNotDuplicateModelWithTraffic(t *testing.T) {
	setupPerfMetricsSummaryTest(t)

	require.NoError(t, model.DB.Create(&model.Ability{Group: "default", Model: "active-model", ChannelId: 1, Enabled: true}).Error)
	// The same model is also served in vip, but has no calls there yet.
	require.NoError(t, model.DB.Create(&model.Ability{Group: "vip", Model: "active-model", ChannelId: 2, Enabled: true}).Error)
	bucket := common.GetTimestamp() / 60 * 60
	require.NoError(t, model.DB.Create(&model.PerfMetric{
		ModelName: "active-model", Group: "default", BucketTs: bucket,
		RequestCount: 10, SuccessCount: 10, TotalLatencyMs: 1000,
	}).Error)

	raw := callPerfMetricsSummary(t)["models"].([]any)
	count := 0
	for _, item := range raw {
		if entry, ok := item.(map[string]any); ok && entry["model_name"] == "active-model" {
			count++
			assert.Nil(t, entry["no_traffic"], "a model with traffic must not be marked no_traffic")
			assert.ElementsMatch(t, []any{"default", "vip"}, entry["groups"], "traffic model also gains the group it is available in")
		}
	}
	assert.Equal(t, 1, count, "traffic models must not be duplicated by the placeholder pass")
}

func TestPerfMetricsSummaryGroupsUseGroupScopedTraffic(t *testing.T) {
	setupPerfMetricsSummaryTest(t)

	require.NoError(t, model.DB.Create(&model.Ability{Group: "default", Model: "shared-model", ChannelId: 1, Enabled: true}).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Group: "vip", Model: "shared-model", ChannelId: 2, Enabled: true}).Error)

	bucket := common.GetTimestamp() / 60 * 60
	require.NoError(t, model.DB.Create(&model.PerfMetric{
		ModelName: "shared-model", Group: "default", BucketTs: bucket,
		RequestCount: 10, SuccessCount: 10, TotalLatencyMs: 2000,
		OutputTokens: 400, GenerationMs: 4000,
	}).Error)
	require.NoError(t, model.DB.Create(&model.PerfMetric{
		ModelName: "shared-model", Group: "vip", BucketTs: bucket,
		RequestCount: 3, SuccessCount: 0, TotalLatencyMs: 9000,
	}).Error)

	groups := summaryGroups(t, callPerfMetricsSummary(t))

	require.Contains(t, groups, "default")
	require.Contains(t, groups, "vip")
	assert.Equal(t, float64(10), groups["default"]["request_count"])
	assert.Equal(t, float64(3), groups["vip"]["request_count"], "分组口径不能用模型级合计")
	assert.Equal(t, float64(100), groups["default"]["success_rate"])
	assert.Equal(t, float64(0), groups["vip"]["success_rate"])
	hour := bucket - bucket%3600
	assert.Equal(t, []any{map[string]any{"ts": float64(hour), "success_rate": float64(100)}}, groups["default"]["spark"])
	assert.Equal(t, []any{map[string]any{"ts": float64(hour), "success_rate": float64(0)}}, groups["vip"]["spark"])

	members, ok := groups["vip"]["models"].([]any)
	require.True(t, ok)
	require.Len(t, members, 1)
	member, ok := members[0].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, float64(3), member["request_count"], "组内模型行也只统计该分组的调用")
	assert.Equal(t, float64(0), member["success_rate"])
	series, ok := member["recent_success_series"].([]any)
	require.True(t, ok)
	require.Len(t, series, 1)
	point, ok := series[0].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, float64(0), point["success_rate"], "组内状态时序不能混入其他分组成功调用")
}
