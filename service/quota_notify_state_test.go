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
package service

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// spec 264：额度不足是持续状态，同一状态只提醒一次，避免反复发信。
func TestQuotaLowNotifyOnlyOncePerState(t *testing.T) {
	ClearQuotaLow(1001)
	assert.True(t, ShouldNotifyQuotaLow(1001), "首次跌破阈值应提醒")
	assert.False(t, ShouldNotifyQuotaLow(1001), "持续低于阈值不应重复提醒")
	assert.False(t, ShouldNotifyQuotaLow(1001), "多次调用仍不应提醒")

	// 额度恢复后清除标记，再次跌破时允许重新提醒一次
	ClearQuotaLow(1001)
	assert.True(t, ShouldNotifyQuotaLow(1001), "恢复后再次跌破应重新提醒")
	ClearQuotaLow(1001)
}

func TestSubscriptionQuotaLowNotifyOnlyOncePerSubscription(t *testing.T) {
	ClearSubscriptionQuotaLow(2001)
	assert.True(t, ShouldNotifySubscriptionQuotaLow(2001))
	assert.False(t, ShouldNotifySubscriptionQuotaLow(2001))

	// 不同订阅互不影响
	assert.True(t, ShouldNotifySubscriptionQuotaLow(2002))

	ClearSubscriptionQuotaLow(2001)
	assert.True(t, ShouldNotifySubscriptionQuotaLow(2001))
	ClearSubscriptionQuotaLow(2001)
	ClearSubscriptionQuotaLow(2002)
}

func TestQuotaLowNotifyIgnoresInvalidIds(t *testing.T) {
	assert.False(t, ShouldNotifyQuotaLow(0))
	assert.False(t, ShouldNotifyQuotaLow(-1))
	assert.False(t, ShouldNotifySubscriptionQuotaLow(0))
	// 不应 panic
	ClearQuotaLow(0)
	ClearSubscriptionQuotaLow(-5)
}
