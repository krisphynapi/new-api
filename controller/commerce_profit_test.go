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
package controller

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// 利润核算里「未填写成本倍率」与「显式填写 0（上游免费）」的成本都是 0，
// 但前者需要管理员补配置、后者已经是完整配置。这组用例锁住这个区分：
// 未填写必须出现在 unconfigured 分类里，显式 0 不能出现。
func TestCommerceProfitSeparatesUnconfiguredCost(t *testing.T) {
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Log{}))
	model.DB, model.LOG_DB = database, database
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	model.InitColumnNamesForTest()
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousType, previousLogType)
		model.InitColumnNamesForTest()
	})

	unconfigured := &model.Channel{Id: 1, Name: "未配置"}
	free := &model.Channel{Id: 2, Name: "免费"}
	freeSetting := `{"upstream_cost_ratio":0}`
	free.Setting = common.GetPointer[string](freeSetting)
	half := &model.Channel{Id: 3, Name: "半价"}
	halfSetting := `{"upstream_cost_ratio":0.5}`
	half.Setting = common.GetPointer[string](halfSetting)
	require.NoError(t, database.Create(unconfigured).Error)
	require.NoError(t, database.Create(free).Error)
	require.NoError(t, database.Create(half).Error)

	const quotaPerUnit = int64(500000)
	for _, channelId := range []int{1, 2, 3} {
		require.NoError(t, database.Create(&model.Log{
			CreatedAt: 100,
			Type:      model.LogTypeConsume,
			ModelName: "gpt-test",
			Quota:     int(quotaPerUnit),
			ChannelId: channelId,
			Group:     "default",
		}).Error)
	}

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest("GET", "/api/subscription/admin/commerce-profit", nil)
	AdminGetCommerceProfit(ctx)

	var body struct {
		Success bool `json:"success"`
		Data    struct {
			Totals       commerceProfitRow   `json:"totals"`
			ByChannel    []commerceProfitRow `json:"by_channel"`
			Unconfigured struct {
				Totals    commerceProfitRow   `json:"totals"`
				ByChannel []commerceProfitRow `json:"by_channel"`
			} `json:"unconfigured"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &body))
	require.True(t, body.Success)

	rows := make(map[int]commerceProfitRow, len(body.Data.ByChannel))
	for _, row := range body.Data.ByChannel {
		rows[row.ChannelId] = row
	}
	require.Len(t, rows, 3)

	assert.False(t, rows[1].CostConfigured, "未填写的渠道必须标记为未配置")
	assert.Equal(t, 0.0, rows[1].Cost)
	assert.Equal(t, 1.0, rows[1].Profit)

	assert.True(t, rows[2].CostConfigured, "显式 0（免费）是已配置状态")
	assert.Equal(t, 0.0, rows[2].Cost)
	assert.Equal(t, 1.0, rows[2].Profit)

	assert.True(t, rows[3].CostConfigured)
	assert.InDelta(t, 0.5, rows[3].Cost, 1e-6)
	assert.InDelta(t, 0.5, rows[3].Profit, 1e-6)

	require.Len(t, body.Data.Unconfigured.ByChannel, 1)
	assert.Equal(t, 1, body.Data.Unconfigured.ByChannel[0].ChannelId)
	assert.Equal(t, 0.0, body.Data.Unconfigured.Totals.Cost)
	assert.InDelta(t, 1.0, body.Data.Unconfigured.Totals.Revenue, 1e-6)
	assert.InDelta(t, 1.0, body.Data.Unconfigured.Totals.Profit, 1e-6)
}
