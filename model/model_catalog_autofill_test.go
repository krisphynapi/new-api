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

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

// setupCatalogAutofillDB 准备一个只含 abilities / models / vendors 的内存库。
func setupCatalogAutofillDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&Ability{}, &Model{}, &Vendor{}, &Option{}))
	DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	InitColumnNamesForTest()
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
	return database
}

func TestAutofillModelCatalogCreatesMissingRows(t *testing.T) {
	database := setupCatalogAutofillDB(t)

	// 渠道带来一个已激活模型，但 models 表里没有对应行。
	require.NoError(t, database.Create(&Ability{
		Group: "default", Model: "gpt-4o", ChannelId: 1, Enabled: true,
	}).Error)

	result, err := AutofillModelCatalog()
	require.NoError(t, err)
	assert.Equal(t, 1, result.CreatedCount)

	var created Model
	require.NoError(t, database.Where("model_name = ?", "gpt-4o").First(&created).Error)
	assert.NotEmpty(t, created.Tags)
	assert.NotEmpty(t, created.Description)
	assert.NotEmpty(t, created.Icon)
	assert.NotZero(t, created.VendorID)
	assert.Equal(t, 1, created.Status)
}

func TestAutofillModelCatalogIsIdempotent(t *testing.T) {
	database := setupCatalogAutofillDB(t)
	require.NoError(t, database.Create(&Ability{
		Group: "default", Model: "gpt-4o", ChannelId: 1, Enabled: true,
	}).Error)

	first, err := AutofillModelCatalog()
	require.NoError(t, err)
	require.Equal(t, 1, first.CreatedCount)

	second, err := AutofillModelCatalog()
	require.NoError(t, err)
	// 第二次不应再新建行。
	assert.Equal(t, 0, second.CreatedCount)

	var count int64
	require.NoError(t, database.Model(&Model{}).Count(&count).Error)
	assert.Equal(t, int64(1), count)
}

func TestAutofillModelCatalogKeepsExistingContent(t *testing.T) {
	database := setupCatalogAutofillDB(t)
	require.NoError(t, database.Create(&Ability{
		Group: "default", Model: "gpt-4o", ChannelId: 1, Enabled: true,
	}).Error)

	// 已有行：管理员手工填了描述与 tag，不应被覆盖。
	require.NoError(t, database.Create(&Model{
		ModelName:   "gpt-4o",
		Description: "管理员手写的描述",
		Tags:        "custom-tag",
		Icon:        "CustomIcon",
		Status:      1,
	}).Error)

	_, err := AutofillModelCatalog()
	require.NoError(t, err)

	var existing Model
	require.NoError(t, database.Where("model_name = ?", "gpt-4o").First(&existing).Error)
	assert.Equal(t, "管理员手写的描述", existing.Description)
	assert.Equal(t, "custom-tag", existing.Tags)
	assert.Equal(t, "CustomIcon", existing.Icon)
}

func TestAutofillModelCatalogFillsEmptyFieldsOnly(t *testing.T) {
	database := setupCatalogAutofillDB(t)
	require.NoError(t, database.Create(&Ability{
		Group: "default", Model: "gpt-4o", ChannelId: 1, Enabled: true,
	}).Error)
	// 已有行但描述与 tag 为空 —— 应被补齐。
	require.NoError(t, database.Create(&Model{
		ModelName: "gpt-4o",
		Status:    1,
	}).Error)

	result, err := AutofillModelCatalog()
	require.NoError(t, err)
	assert.Equal(t, 1, result.UpdatedCount)

	var existing Model
	require.NoError(t, database.Where("model_name = ?", "gpt-4o").First(&existing).Error)
	assert.NotEmpty(t, existing.Description)
	assert.NotEmpty(t, existing.Tags)
}

func TestAutofillModelPricingSkipsConfiguredModels(t *testing.T) {
	database := setupCatalogAutofillDB(t)
	require.NoError(t, database.Create(&Ability{
		Group: "default", Model: "gpt-4o", ChannelId: 1, Enabled: true,
	}).Error)

	// 模拟管理员已配置过的倍率：本地 option 里已经有 gpt-4o。
	previousMap := ratio_setting.GetModelRatioCopy()
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previousRaw, hadRaw := common.OptionMap["ModelRatio"]
	common.OptionMap["ModelRatio"] = `{"gpt-4o":9.99}`
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if hadRaw {
			common.OptionMap["ModelRatio"] = previousRaw
		} else {
			delete(common.OptionMap, "ModelRatio")
		}
		common.OptionMapRWMutex.Unlock()
		_ = previousMap
	})
	// 让 ratio_setting 的内存副本与 option 一致。
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-4o":9.99}`))
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{}`))
	})

	pricing := &ModelsDevPricing{
		ModelRatio:      map[string]float64{"gpt-4o": 1.25},
		CompletionRatio: map[string]float64{"gpt-4o": 4},
	}
	result, err := AutofillModelPricing(pricing)
	require.NoError(t, err)
	// 已配置的模型必须被跳过，不能被官方价覆盖。
	assert.Empty(t, result.FilledModels)
	assert.Contains(t, result.SkippedModels, "gpt-4o")
}

func TestAutofillModelPricingFillsUnpricedModel(t *testing.T) {
	database := setupCatalogAutofillDB(t)
	require.NoError(t, database.Create(&Ability{
		Group: "default", Model: "gpt-4o", ChannelId: 1, Enabled: true,
	}).Error)

	// 清空本地倍率，模拟「已激活但没定价」。
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{}`))
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{}`))
	})

	pricing := &ModelsDevPricing{
		ModelRatio:      map[string]float64{"gpt-4o": 1.25},
		CompletionRatio: map[string]float64{"gpt-4o": 4},
		CacheRatio:      map[string]float64{"gpt-4o": 0.5},
	}
	result, err := AutofillModelPricing(pricing)
	require.NoError(t, err)
	require.Contains(t, result.FilledModels, "gpt-4o")

	// 补全结果应落到 option 里。
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap["ModelRatio"]
	common.OptionMapRWMutex.RUnlock()
	assert.Contains(t, raw, "gpt-4o")
}
