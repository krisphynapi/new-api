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
	"sync"
	"time"
)

// 额度不足提醒的「状态型」去重（spec 264）。
//
// 原先 checkAndSendQuotaNotify / checkAndSendSubscriptionQuotaNotify 只受
// 「10 分钟内最多 2 条」的次数限流约束：只要余额一直低于阈值，用户每 10 分钟
// 就会收到一封「额度即将用尽」，一天几十封 —— 这就是反馈里的「邮箱轰炸」。
//
// 额度不足是一个**持续状态**，不是一次性事件，正确做法是状态变化时通知一次：
//   - 首次跌破阈值 → 提醒一次
//   - 持续低于阈值 → 保持安静
//   - 恢复到阈值以上 → 清除标记，下次再跌破时重新提醒
const quotaNotifyMarkTTL = 7 * 24 * time.Hour

var (
	quotaLowNotified    sync.Map // userId -> time.Time
	subQuotaLowNotified sync.Map // subscriptionId -> time.Time
)

// shouldNotifyOnce 是通用的「同一状态只通知一次」判断（原子占位）。
func shouldNotifyOnce(store *sync.Map, key int, ttl time.Duration) bool {
	if key <= 0 {
		return false
	}
	now := time.Now()
	if value, loaded := store.LoadOrStore(key, now); loaded {
		at, ok := value.(time.Time)
		if ok && now.Sub(at) < ttl {
			return false
		}
		// 标记过期（例如长期未恢复），重新占用并提醒一次。
		store.Store(key, now)
	}
	return true
}

// ShouldNotifyQuotaLow 判断本次是否需要发送「额度即将用尽」提醒。
// 返回 true 时会记录已提醒标记；同一低额度状态后续调用返回 false。
func ShouldNotifyQuotaLow(userId int) bool {
	return shouldNotifyOnce(&quotaLowNotified, userId, quotaNotifyMarkTTL)
}

// ClearQuotaLow 在额度恢复到阈值以上时清除标记，使下次跌破可再次提醒。
func ClearQuotaLow(userId int) {
	if userId > 0 {
		quotaLowNotified.Delete(userId)
	}
}

// ShouldNotifySubscriptionQuotaLow 同 ShouldNotifyQuotaLow，但按订阅维度。
func ShouldNotifySubscriptionQuotaLow(subscriptionId int) bool {
	return shouldNotifyOnce(&subQuotaLowNotified, subscriptionId, quotaNotifyMarkTTL)
}

// ClearSubscriptionQuotaLow 订阅额度恢复后清除标记。
func ClearSubscriptionQuotaLow(subscriptionId int) {
	if subscriptionId > 0 {
		subQuotaLowNotified.Delete(subscriptionId)
	}
}
