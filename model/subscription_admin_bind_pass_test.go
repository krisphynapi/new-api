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

func setupAdminBindPassTest(t *testing.T) {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&SubscriptionPlan{}, &UserSubscription{}, &User{}))
	DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	InitColumnNamesForTest()
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
		InvalidateUserPassPriority(0)
	})
}

// 回归场景：管理员在「用户订阅管理」里给用户添加一张通行证套餐，
// 用户的排队优先级必须立即变为优先（不必等缓存过期）。
func TestAdminBindSubscriptionGrantsPriorityImmediately(t *testing.T) {
	setupAdminBindPassTest(t)
	now := common.GetTimestamp()

	enabled := true
	passPlan := &SubscriptionPlan{
		Title:           "一天通行证",
		PlanType:        SubscriptionPlanTypePriorityPass,
		PriorityEnabled: &enabled,
		Enabled:         true,
		DurationUnit:    SubscriptionDurationDay,
		DurationValue:   1,
	}
	require.NoError(t, DB.Create(passPlan).Error)

	userID := 842
	require.NoError(t, DB.Create(&User{Id: userID, Username: "tiaolou"}).Error)

	// 加之前：没有通行证
	assert.Equal(t, 0, GetUserPassPriority(userID))

	// 管理员添加订阅
	msg, err := AdminBindSubscription(userID, passPlan.Id, "")
	require.NoError(t, err)
	assert.Empty(t, msg, "pure pass plan must not change user group")

	// 立即变优先（缓存已失效并重新读库）
	assert.Equal(t, 1, GetUserPassPriority(userID))

	// 订阅记录确实存在且生效
	var sub UserSubscription
	require.NoError(t, DB.Where("user_id = ?", userID).First(&sub).Error)
	assert.Equal(t, "active", sub.Status)
	assert.Equal(t, "admin", sub.Source)
	assert.Greater(t, sub.EndTime, now)
}

// 吊销（失效）通行证后，优先级必须立刻回落。
func TestAdminInvalidateSubscriptionRemovesPriorityImmediately(t *testing.T) {
	setupAdminBindPassTest(t)

	enabled := true
	passPlan := &SubscriptionPlan{
		Title:           "一天通行证",
		PlanType:        SubscriptionPlanTypePriorityPass,
		PriorityEnabled: &enabled,
		Enabled:         true,
		DurationUnit:    SubscriptionDurationDay,
		DurationValue:   1,
	}
	require.NoError(t, DB.Create(passPlan).Error)

	userID := 843
	require.NoError(t, DB.Create(&User{Id: userID, Username: "tiaolou2"}).Error)

	_, err := AdminBindSubscription(userID, passPlan.Id, "")
	require.NoError(t, err)
	require.Equal(t, 1, GetUserPassPriority(userID))

	_, err = AdminInvalidateUserSubscription(1)
	require.NoError(t, err)
	assert.Equal(t, 0, GetUserPassPriority(userID), "invalidated pass must not keep priority")
}
