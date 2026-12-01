/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupPromptAssetTest(t *testing.T) {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&PromptAsset{}, &ImageTask{}))
	DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
}

func TestPromptAssetCRUD(t *testing.T) {
	setupPromptAssetTest(t)
	userID := 4242

	asset := &PromptAsset{
		Title:    "水彩人像",
		Content:  "水彩风格的 {subject}",
		Category: "人像",
		Tags:     "水彩,人像",
	}
	require.NoError(t, SavePromptAsset(userID, asset))
	assert.Positive(t, asset.Id)

	// 列表按用户隔离
	list, err := ListPromptAssets(userID, "", "")
	require.NoError(t, err)
	assert.Len(t, list, 1)
	assert.Equal(t, "水彩风格的 {subject}", list[0].Content)

	// 别的用户看不到
	other, err := ListPromptAssets(9999, "", "")
	require.NoError(t, err)
	assert.Empty(t, other)

	// 分类过滤
	byCategory, err := ListPromptAssets(userID, "人像", "")
	require.NoError(t, err)
	assert.Len(t, byCategory, 1)
	byMissing, err := ListPromptAssets(userID, "不存在", "")
	require.NoError(t, err)
	assert.Empty(t, byMissing)

	// 关键词过滤（标题/正文/标签）
	byKeyword, err := ListPromptAssets(userID, "", "水彩")
	require.NoError(t, err)
	assert.Len(t, byKeyword, 1)

	// 更新
	asset.Title = "水彩人像（改）"
	require.NoError(t, SavePromptAsset(userID, asset))
	updated, err := GetPromptAsset(userID, asset.Id)
	require.NoError(t, err)
	assert.Equal(t, "水彩人像（改）", updated.Title)

	// 套用次数 +1
	require.NoError(t, MarkPromptAssetUsed(userID, asset.Id))
	used, err := GetPromptAsset(userID, asset.Id)
	require.NoError(t, err)
	assert.Equal(t, 1, used.UsageCount)

	// 删除
	require.NoError(t, DeletePromptAsset(userID, asset.Id))
	list, err = ListPromptAssets(userID, "", "")
	require.NoError(t, err)
	assert.Empty(t, list)
}

func TestPromptAssetRejectsEmptyTitle(t *testing.T) {
	setupPromptAssetTest(t)
	err := SavePromptAsset(1, &PromptAsset{Title: "  ", Content: "x"})
	require.Error(t, err)
}

func TestImageTaskStatsAggregation(t *testing.T) {
	setupPromptAssetTest(t)
	userID := 77
	now := common.GetTimestamp()

	tasks := []*ImageTask{
		{UserId: userID, MediaType: "image", Model: "gpt-image-1", Group: "image generations", Status: ImageTaskStatusSuccess, SubmitTime: now - 100, StartTime: now - 100, FinishTime: now - 90},
		{UserId: userID, MediaType: "image", Model: "gpt-image-1", Group: "image generations", Status: ImageTaskStatusSuccess, SubmitTime: now - 80, StartTime: now - 80, FinishTime: now - 76},
		{UserId: userID, MediaType: "image", Model: "gpt-image-1", Group: "image generations", Status: ImageTaskStatusFailed, SubmitTime: now - 60, StartTime: now - 60, FinishTime: now - 55},
		{UserId: userID, MediaType: "image", Model: "other-model", Group: "other", Status: ImageTaskStatusQueued, SubmitTime: now - 50},
		// 别人的任务不计入
		{UserId: 999, MediaType: "image", Model: "gpt-image-1", Group: "image generations", Status: ImageTaskStatusSuccess, SubmitTime: now - 40, StartTime: now - 40, FinishTime: now - 30},
	}
	for _, task := range tasks {
		require.NoError(t, DB.Create(task).Error)
	}

	stats, err := GetImageTaskStats(userID, now-3600, now)
	require.NoError(t, err)
	assert.Equal(t, int64(4), stats.Total)
	assert.Equal(t, int64(2), stats.Success)
	assert.Equal(t, int64(1), stats.Failed)
	assert.Equal(t, int64(1), stats.Running)
	assert.InDelta(t, 0.5, stats.SuccessRate, 0.001)
	// 两次成功分别耗时 10s 与 4s → 平均 7s
	assert.InDelta(t, 7.0, stats.AvgSeconds, 0.001)

	// 按模型聚合
	byModel := map[string]ImageTaskGroupStat{}
	for _, item := range stats.ByModel {
		byModel[item.Key] = item
	}
	assert.Equal(t, int64(3), byModel["gpt-image-1"].Total)
	assert.Equal(t, int64(2), byModel["gpt-image-1"].Success)
	assert.Equal(t, int64(1), byModel["other-model"].Total)

	// 按分组聚合
	byGroup := map[string]ImageTaskGroupStat{}
	for _, item := range stats.ByGroup {
		byGroup[item.Key] = item
	}
	assert.Equal(t, int64(3), byGroup["image generations"].Total)
	assert.Equal(t, int64(1), byGroup["other"].Total)

	// 按天聚合
	assert.Len(t, stats.ByDay, 1)
	assert.Equal(t, int64(4), stats.ByDay[0].Total)
}

// spec 254：僵死 running 任务必须能在租约到期后重新排队，否则 worker
// 状态写入失败会让任务永久卡住；未到租约的 running 任务不能被重复认领。
func TestRequeueStaleRunningImageTasks(t *testing.T) {
	setupPromptAssetTest(t)
	now := common.GetTimestamp()

	stale := &ImageTask{UserId: 1, Status: ImageTaskStatusRunning, StartTime: now - 3600, Prompt: "stale"}
	fresh := &ImageTask{UserId: 1, Status: ImageTaskStatusRunning, StartTime: now - 60, Prompt: "fresh"}
	queued := &ImageTask{UserId: 1, Status: ImageTaskStatusQueued, Prompt: "queued"}
	require.NoError(t, DB.Create(stale).Error)
	require.NoError(t, DB.Create(fresh).Error)
	require.NoError(t, DB.Create(queued).Error)

	recovered, err := RequeueStaleRunningImageTasks(20 * 60)
	require.NoError(t, err)
	assert.Equal(t, int64(1), recovered)

	var reloaded ImageTask
	require.NoError(t, DB.First(&reloaded, stale.Id).Error)
	assert.Equal(t, ImageTaskStatusQueued, reloaded.Status)
	assert.Equal(t, "0", reloaded.Progress)

	var untouched ImageTask
	require.NoError(t, DB.First(&untouched, fresh.Id).Error)
	assert.Equal(t, ImageTaskStatusRunning, untouched.Status)

	var stillQueued ImageTask
	require.NoError(t, DB.First(&stillQueued, queued.Id).Error)
	assert.Equal(t, ImageTaskStatusQueued, stillQueued.Status)

	// leaseSeconds<=0 表示关闭回收，不能误伤。
	recovered, err = RequeueStaleRunningImageTasks(0)
	require.NoError(t, err)
	assert.Zero(t, recovered)
}
