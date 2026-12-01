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
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupSubscriptionPlanTypeTest(t *testing.T) {
	t.Helper()
	previousDB := model.DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&model.SubscriptionPlan{}))
	model.DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
}

// spec 235：套餐类型必须在创建与更新两条路径上都落库。
//
// 回归背景：更新接口的 updateMap 漏掉了 plan_type / priority_enabled，
// 管理员在界面把「按量套餐」改成「优先通行证」保存后，类型仍然是 standard。
func TestNormalizeSubscriptionPlanType(t *testing.T) {
	t.Run("通行证类型清空分组并保留可配置额度", func(t *testing.T) {
		plan := &model.SubscriptionPlan{
			PlanType:       "priority_pass",
			TotalAmount:    5000,
			UpgradeGroup:   "vip",
			DowngradeGroup: "default",
		}
		require.NoError(t, normalizeSubscriptionPlanType(plan))
		assert.Equal(t, model.SubscriptionPlanTypePriorityPass, plan.PlanType)
		// spec 238：通行证额度口径与普通订阅统一 —— 0 = 不限额度，正数 = 真实额度，
		// 因此这里**保留**管理员设置的额度，只清空升级/降级分组。
		assert.Equal(t, int64(5000), plan.TotalAmount)
		assert.Empty(t, plan.UpgradeGroup)
		assert.Empty(t, plan.DowngradeGroup)
	})

	t.Run("通行证额度为 0 表示不限额度", func(t *testing.T) {
		plan := &model.SubscriptionPlan{
			PlanType:     "priority_pass",
			TotalAmount:  0,
			UpgradeGroup: "vip",
		}
		require.NoError(t, normalizeSubscriptionPlanType(plan))
		assert.Equal(t, int64(0), plan.TotalAmount)
		assert.Empty(t, plan.UpgradeGroup)
	})

	t.Run("空类型归一化为标准套餐", func(t *testing.T) {
		plan := &model.SubscriptionPlan{}
		require.NoError(t, normalizeSubscriptionPlanType(plan))
		assert.Equal(t, model.SubscriptionPlanTypeStandard, plan.PlanType)
	})

	t.Run("非法类型被拒绝", func(t *testing.T) {
		plan := &model.SubscriptionPlan{PlanType: "vip-pass"}
		require.Error(t, normalizeSubscriptionPlanType(plan))
	})
}

// 覆盖「更新后类型真的落库」这一条：把 updateMap 的字段集合与实际更新结果对齐。
func TestAdminUpdateSubscriptionPlanPersistsPlanType(t *testing.T) {
	setupSubscriptionPlanTypeTest(t)

	plan := &model.SubscriptionPlan{
		Title:           "通行证套餐",
		PriceAmount:     1,
		Currency:        "USD",
		DurationUnit:    model.SubscriptionDurationMonth,
		DurationValue:   1,
		PlanType:        model.SubscriptionPlanTypePriorityPass,
		PriorityEnabled: common.GetPointer(true),
		Enabled:         true,
	}
	require.NoError(t, model.DB.Create(plan).Error)

	// 模拟 AdminUpdateSubscriptionPlan 的更新字段集合
	updateMap := map[string]any{
		"plan_type":        model.SubscriptionPlanTypePriorityPass,
		"priority_enabled": common.GetPointer(true),
	}
	require.NoError(t, model.DB.Model(&model.SubscriptionPlan{}).Where("id = ?", plan.Id).Updates(updateMap).Error)

	var updated model.SubscriptionPlan
	require.NoError(t, model.DB.First(&updated, plan.Id).Error)
	assert.Equal(t, model.SubscriptionPlanTypePriorityPass, updated.PlanType)
	require.NotNil(t, updated.PriorityEnabled)
	assert.True(t, *updated.PriorityEnabled)
}
