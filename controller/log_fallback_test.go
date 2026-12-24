package controller

import (
	"fmt"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupLogFallbackTestDB(t *testing.T) (mainDB, logDB *gorm.DB) {
	t.Helper()
	previousDB, previousLogDB := model.DB, model.LOG_DB
	var err error
	mainDB, err = gorm.Open(sqlite.Open(fmt.Sprintf("file:%s-main?mode=memory&cache=shared", t.Name())), &gorm.Config{})
	require.NoError(t, err)
	logDB, err = gorm.Open(sqlite.Open(fmt.Sprintf("file:%s-log?mode=memory&cache=shared", t.Name())), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, mainDB.AutoMigrate(&model.Midjourney{}))
	require.NoError(t, logDB.AutoMigrate(&model.Log{}))
	model.DB, model.LOG_DB = mainDB, logDB
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		if sqlDB, err := mainDB.DB(); err == nil {
			_ = sqlDB.Close()
		}
		if sqlDB, err := logDB.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	return mainDB, logDB
}

func TestLogFallbackMidjourneysUsesMillisecondQueryAndProjectsLogs(t *testing.T) {
	_, logDB := setupLogFallbackTestDB(t)
	createdAt := int64(1_765_000_000)
	require.NoError(t, logDB.Create(&model.Log{
		Id: 1, UserId: 7, CreatedAt: createdAt, Type: model.LogTypeConsume,
		ModelName: "gpt-image-2", RequestId: "req-image-1", ChannelId: 3, Quota: 120,
		UseTime: 4, Group: "default",
		Other: `{"request_path":"/v1/images/generations","image_count":1,"image_prompt":"a watercolor cat"}`,
	}).Error)
	require.NoError(t, logDB.Create(&model.Log{
		Id: 2, UserId: 7, CreatedAt: createdAt, Type: model.LogTypeConsume,
		ModelName: "gpt-4o", RequestId: "req-chat-1", ChannelId: 3,
		Other: `{"request_path":"/v1/chat/completions"}`,
	}).Error)

	params := model.TaskQueryParams{
		StartTimestamp: fmt.Sprintf("%d", (createdAt-60)*1000),
		EndTimestamp:   fmt.Sprintf("%d", (createdAt+60)*1000),
	}
	items := logFallbackMidjourneys(7, params, 0, 10)
	require.Len(t, items, 1)
	item := items[0]
	require.Equal(t, "relay-image", item.Action)
	require.Equal(t, "gpt-image-2", item.ModelName)
	require.Equal(t, "req-image-1", item.MjId)
	require.Equal(t, createdAt*1000, item.SubmitTime)
	require.Equal(t, (createdAt+4)*1000, item.FinishTime)
	require.Equal(t, "SUCCESS", item.Status)
	require.Equal(t, "a watercolor cat", item.Prompt)
	require.Empty(t, item.FailReason)
	require.Equal(t, int64(1), logFallbackMidjourneyCount(7, params))
}

func TestLogFallbackMidjourneysProjectsFailureReason(t *testing.T) {
	_, logDB := setupLogFallbackTestDB(t)
	createdAt := int64(1_765_000_050)
	require.NoError(t, logDB.Create(&model.Log{
		Id: 3, UserId: 7, CreatedAt: createdAt, Type: model.LogTypeError,
		ModelName: "gpt-image-2.6-sunburst", RequestId: "req-image-failed", ChannelId: 3,
		UseTime: 301, Group: "GPT-图片",
		Content: "status_code=504, 生图（直连） didn't answer in 5m0s",
		Other:   `{"request_path":"/v1/images/edits","image_prompt":"a red fox in snow"}`,
	}).Error)

	params := model.TaskQueryParams{
		StartTimestamp: fmt.Sprintf("%d", (createdAt-60)*1000),
		EndTimestamp:   fmt.Sprintf("%d", (createdAt+60)*1000),
	}
	items := logFallbackMidjourneys(7, params, 0, 10)
	require.Len(t, items, 1)
	item := items[0]
	require.Equal(t, "FAILURE", item.Status)
	require.Equal(t, "a red fox in snow", item.Prompt)
	require.Equal(t, "status_code=504, 生图（直连） didn't answer in 5m0s", item.FailReason)
}

func TestMergedMidjourneyLogsIncludesNativeTasksAndImageLogsAcrossPages(t *testing.T) {
	mainDB, logDB := setupLogFallbackTestDB(t)
	base := int64(1_765_000_000)
	require.NoError(t, logDB.Create(&model.Log{
		Id: 10, UserId: 7, CreatedAt: base, Type: model.LogTypeConsume,
		ModelName: "dall-e-3", RequestId: "req-dalle", ChannelId: 2,
		Other: `{"request_path":"/v1/images/generations"}`,
	}).Error)
	require.NoError(t, logDB.Create(&model.Log{
		Id: 11, UserId: 7, CreatedAt: base + 20, Type: model.LogTypeError,
		ModelName: "custom-renderer", RequestId: "req-custom", ChannelId: 2,
		Other: `{"request_path":"/v1/images/edits"}`,
	}).Error)
	require.NoError(t, mainDB.Create(&model.Midjourney{
		Id: 5, UserId: 7, Action: "IMAGINE", MjId: "mj-native", ChannelId: 4,
		SubmitTime: (base + 10) * 1000, Status: "SUCCESS", Code: 1,
	}).Error)

	params := model.TaskQueryParams{
		StartTimestamp: fmt.Sprintf("%d", (base-60)*1000),
		EndTimestamp:   fmt.Sprintf("%d", (base+60)*1000),
	}
	first, total := mergedMidjourneyLogs(7, params, 0, 2)
	require.Equal(t, int64(3), total)
	require.Len(t, first, 2)
	require.Equal(t, "custom-renderer", first[0].ModelName)
	require.Equal(t, "FAILURE", first[0].Status)
	require.Equal(t, "mj-native", first[1].MjId)

	second, total := mergedMidjourneyLogs(7, params, 2, 2)
	require.Equal(t, int64(3), total)
	require.Len(t, second, 1)
	require.Equal(t, "dall-e-3", second[0].ModelName)
}

func TestLogFallbackMidjourneysUsesStoredPreviewOnly(t *testing.T) {
	_, logDB := setupLogFallbackTestDB(t)
	createdAt := int64(1_765_000_100)
	preview := "/api/image-logs/file/" + strings.Repeat("a", 32) + ".jpg"
	require.NoError(t, logDB.Create(&model.Log{
		Id: 20, UserId: 7, CreatedAt: createdAt, Type: model.LogTypeConsume,
		ModelName: "gpt-image-2.6-flare", RequestId: "req-with-preview", ChannelId: 3,
		Other: `{"request_path":"/v1/images/edits","image_urls":["` + preview + `"]}`,
	}).Error)
	require.NoError(t, logDB.Create(&model.Log{
		Id: 21, UserId: 7, CreatedAt: createdAt + 1, Type: model.LogTypeConsume,
		ModelName: "gpt-image-2.6-flare", RequestId: "req-without-preview", ChannelId: 3,
		Other: `{"request_path":"/v1/images/edits","image_urls":["https://evil.example/x.jpg"]}`,
	}).Error)

	params := model.TaskQueryParams{
		StartTimestamp: fmt.Sprintf("%d", (createdAt-60)*1000),
		EndTimestamp:   fmt.Sprintf("%d", (createdAt+60)*1000),
	}
	items := logFallbackMidjourneys(7, params, 0, 10)
	require.Len(t, items, 2)
	require.Equal(t, "req-without-preview", items[0].MjId)
	require.Empty(t, items[0].ImageUrl)
	require.Equal(t, "req-with-preview", items[1].MjId)
	require.Equal(t, preview, items[1].ImageUrl)
}

func TestDecorateMidjourneyImageURLsOnlyExposesServableImages(t *testing.T) {
	previousServerAddress := system_setting.ServerAddress
	previousForward := setting.MjForwardUrlEnabled
	system_setting.ServerAddress = "https://api.example"
	setting.MjForwardUrlEnabled = true
	t.Cleanup(func() {
		system_setting.ServerAddress = previousServerAddress
		setting.MjForwardUrlEnabled = previousForward
	})
	preview := "/api/image-logs/file/" + strings.Repeat("b", 32) + ".jpg"
	items := []*model.Midjourney{
		{MjId: "legacy", Source: "", ImageUrl: "https://upstream.example/a.png"},
		{MjId: "req-preview", Source: "consume_log", ImageUrl: preview},
		{MjId: "req-none", Source: "consume_log"},
	}
	decorateMidjourneyImageURLs(items)
	require.Equal(t, "https://api.example/mj/image/legacy", items[0].ImageUrl)
	require.Equal(t, "https://api.example"+preview, items[1].ImageUrl)
	require.Empty(t, items[2].ImageUrl)
}
