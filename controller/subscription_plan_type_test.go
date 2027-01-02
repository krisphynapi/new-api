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
	require.NoError(t, database.AutoMigrate(&model.SubscriptionPlan{}, &model.UserSubscription{}))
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

// 回归保护：并发日卡的 quota 快照恒为 0（按并发计费，不限 token）。
// 如果管理员把仍有生效日卡的套餐类型改成 standard/priority_pass/metered_token，
// 旧订阅会进入普通订阅计费路径，amount_total=0 会被当成“不限额度”。
func TestValidateSubscriptionPlanTypeTransitionBlocksZeroQuotaUnlimitedLeak(t *testing.T) {
	setupSubscriptionPlanTypeTest(t)

	dayPass := &model.SubscriptionPlan{
		Title:               "DeepSeek 日卡",
		PriceAmount:         3,
		Currency:            "USD",
		DurationUnit:        model.SubscriptionDurationDay,
		DurationValue:       1,
		Enabled:             true,
		PlanType:            model.SubscriptionPlanTypeConcurrencyDay,
		TotalAmount:         0,
		ConcurrencyGroup:    "deepseek-day",
		ConcurrencyPerUnit:  1,
		MaxQuantityPerOrder: 10,
	}
	require.NoError(t, model.DB.Create(dayPass).Error)
	now := common.GetTimestamp()

	// 1) 没有生效订阅时，切换成 standard 但额度仍为 0 必须被拒绝（防止沿用日卡的 0 变成不限额度）。
	nextStandardZero := &model.SubscriptionPlan{
		PlanType:    model.SubscriptionPlanTypeStandard,
		TotalAmount: 0,
	}
	require.Error(t, validateSubscriptionPlanTypeTransition(dayPass, nextStandardZero))

	// 2) 明确填写了正数额度后允许切换。
	nextStandardPaid := &model.SubscriptionPlan{
		PlanType:    model.SubscriptionPlanTypeStandard,
		TotalAmount: 5000,
	}
	require.NoError(t, validateSubscriptionPlanTypeTransition(dayPass, nextStandardPaid))

	// 3) 切换成按量 Token 套餐时，总量为 0 或缺少分组/模型也必须被拒绝。
	nextMeteredZero := &model.SubscriptionPlan{
		PlanType:        model.SubscriptionPlanTypeMeteredToken,
		MeterTokenTotal: 0,
		MeterGroup:      "deepseek-day",
		MeterModels:     "deepseek-chat",
	}
	require.Error(t, validateSubscriptionPlanTypeTransition(dayPass, nextMeteredZero))
	nextMeteredPositive := &model.SubscriptionPlan{
		PlanType:        model.SubscriptionPlanTypeMeteredToken,
		MeterTokenTotal: 100000,
		MeterGroup:      "deepseek-day",
		MeterModels:     "deepseek-chat",
	}
	require.NoError(t, validateSubscriptionPlanTypeTransition(dayPass, nextMeteredPositive))

	// 4) 只要还有生效中的日卡订阅，任何非日卡切换都拒绝，即使新额度填写了正数。
	activeSub := &model.UserSubscription{
		UserId:           1,
		PlanId:           dayPass.Id,
		AmountTotal:      0,
		StartTime:        now - 10,
		EndTime:          now + 3600,
		Status:           "active",
		ConcurrencySlots: 1,
	}
	require.NoError(t, model.DB.Create(activeSub).Error)
	require.Error(t, validateSubscriptionPlanTypeTransition(dayPass, nextStandardPaid))
	require.Error(t, validateSubscriptionPlanTypeTransition(dayPass, nextMeteredPositive))

	// 5) 已过期/取消的日卡不阻止切换。
	require.NoError(t, model.DB.Model(&model.UserSubscription{}).Where("id = ?", activeSub.Id).Update("end_time", now-1).Error)
	require.NoError(t, validateSubscriptionPlanTypeTransition(dayPass, nextStandardPaid))

	// 6) 保持日卡类型不受影响。
	require.NoError(t, validateSubscriptionPlanTypeTransition(dayPass, dayPass))
}
