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

	"github.com/QuantumNous/new-api/common"
)

// PassTimeSavingEvent 是一次「省时统计」增量更新事件。
type PassTimeSavingEvent struct {
	UserId               int     `json:"user_id"`
	SavedSeconds         float64 `json:"saved_seconds"`
	TotalSavedSeconds    float64 `json:"total_saved_seconds"`
	PeriodSavedSeconds   float64 `json:"period_saved_seconds"`
	ComparedRequestCount int64   `json:"compared_request_count"`
	At                   int64   `json:"at"`
}

// passTimeSavingBus 是进程内事件总线：请求结算后把增量推给订阅者。
//
// 单实例部署足够用（多实例时可用 Redis Pub/Sub 替换），目的是让前端
// **不用刷新页面**就能看到数字在跳。
type passTimeSavingBus struct {
	mu          sync.RWMutex
	subscribers map[int]chan PassTimeSavingEvent
	nextID      int
}

var passTimeSavingEvents = &passTimeSavingBus{
	subscribers: make(map[int]chan PassTimeSavingEvent),
}

// Subscribe 注册一个订阅者，返回事件通道与取消函数。
func SubscribePassTimeSaving() (<-chan PassTimeSavingEvent, func()) {
	passTimeSavingEvents.mu.Lock()
	defer passTimeSavingEvents.mu.Unlock()
	passTimeSavingEvents.nextID++
	id := passTimeSavingEvents.nextID
	ch := make(chan PassTimeSavingEvent, 16)
	passTimeSavingEvents.subscribers[id] = ch
	return ch, func() {
		passTimeSavingEvents.mu.Lock()
		defer passTimeSavingEvents.mu.Unlock()
		if existing, ok := passTimeSavingEvents.subscribers[id]; ok {
			delete(passTimeSavingEvents.subscribers, id)
			close(existing)
		}
	}
}

// PublishPassTimeSaving 广播一次省时统计更新。
func PublishPassTimeSaving(event PassTimeSavingEvent) {
	if event.At == 0 {
		event.At = common.GetTimestamp()
	}
	passTimeSavingEvents.mu.RLock()
	defer passTimeSavingEvents.mu.RUnlock()
	for _, ch := range passTimeSavingEvents.subscribers {
		select {
		case ch <- event:
		default:
			// 订阅者消费不过来时丢弃，避免阻塞请求链路。
		}
	}
}

// PassTimeSavingHeartbeat 是 SSE 心跳间隔。
//
// 1 秒一次：既保证连接不被中间层掐断，也让秒级数字在页面上平滑跳动。
const PassTimeSavingHeartbeat = 1 * time.Second
