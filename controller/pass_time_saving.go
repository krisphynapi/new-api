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
	"fmt"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

type passTimeSavingResponse struct {
	// HasActivePass 是否当前持有生效的通行证（前端据此决定是否显示金色卡片）。
	HasActivePass bool `json:"has_active_pass"`
	// TotalSavedSeconds 历史累计省时（秒），通行证到期后依然保留。
	TotalSavedSeconds float64 `json:"total_saved_seconds"`
	// PeriodSavedSeconds 当前这段通行证区间内累计省时（秒）。
	PeriodSavedSeconds float64 `json:"period_saved_seconds"`
	// ComparedRequestCount 参与过对比的请求数。
	ComparedRequestCount int64 `json:"compared_request_count"`
	// PeriodStart / PeriodEnd 当前统计区间。
	PeriodStart int64 `json:"period_start"`
	PeriodEnd   int64 `json:"period_end"`
	// SubscriptionEndsAt 当前通行证到期时间（0 = 无）。
	SubscriptionEndsAt int64 `json:"subscription_ends_at"`
}

// GetUserPassTimeSaving 返回当前用户的「通行证省时」统计。
//
// 只有持有生效通行证的用户才会拿到非零数据；没有通行证的用户返回
// has_active_pass = false，前端据此不渲染金色卡片（但累计值仍在库里保留）。
func GetUserPassTimeSaving(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 {
		common.ApiErrorMsg(c, "未登录")
		return
	}
	periodStart, periodEnd, err := model.GetActivePassPeriod(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if periodStart == 0 {
		// 没有生效的通行证：仍然返回历史累计（前端会因 has_active_pass=false 隐藏卡片）。
		record, recordErr := model.GetUserPassTimeSaving(userId)
		if recordErr != nil {
			common.ApiSuccess(c, passTimeSavingResponse{})
			return
		}
		common.ApiSuccess(c, passTimeSavingResponse{
			HasActivePass:        false,
			TotalSavedSeconds:    record.TotalSavedSeconds,
			ComparedRequestCount: record.ComparedRequestCount,
		})
		return
	}

	record, err := service.ComputeUserPassTimeSaving(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	response := passTimeSavingResponse{
		HasActivePass:        true,
		TotalSavedSeconds:    record.TotalSavedSeconds,
		PeriodSavedSeconds:   record.CurrentPeriodSavedSeconds,
		ComparedRequestCount: record.ComparedRequestCount,
		PeriodStart:          periodStart,
		PeriodEnd:            periodEnd,
		SubscriptionEndsAt:   periodEnd,
	}
	common.ApiSuccess(c, response)
}

// StreamUserPassTimeSaving 以 SSE 推送省时统计的实时变化（spec 241）。
//
// EventSource 无法自定义请求头，中间件支持 ?access_token= 传参。
//
// 前端打开后：请求结算 → 后端算增量 → 立刻推给该用户 → 页面上的数字自己跳。
// 不需要刷新页面，也不需要定时轮询。
func StreamUserPassTimeSaving(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 {
		common.ApiErrorMsg(c, "未登录")
		return
	}
	// 没有通行证的账号不需要订阅。
	if periodStart, _, err := model.GetActivePassPeriod(userId); err != nil || periodStart == 0 {
		common.ApiErrorMsg(c, "无有效通行证")
		return
	}

	events, cancel := service.SubscribePassTimeSaving()
	defer cancel()

	c.Writer.Header().Set("Content-Type", "text/event-stream")
	c.Writer.Header().Set("Cache-Control", "no-cache")
	c.Writer.Header().Set("Connection", "keep-alive")
	c.Writer.Header().Set("X-Accel-Buffering", "no")
	c.Writer.WriteHeader(http.StatusOK)
	if flusher, ok := c.Writer.(http.Flusher); ok {
		flusher.Flush()
	}

	// 先推一次当前值，前端立即就有基线（记录不存在时也推 0，保证前端拿到基线）。
	record, recordErr := model.GetUserPassTimeSaving(userId)
	if recordErr != nil {
		record = &model.UserPassTimeSaving{UserId: userId}
	}
	writePassTimeSavingEvent(c, service.PassTimeSavingEvent{
		UserId:               userId,
		SavedSeconds:         0,
		TotalSavedSeconds:    record.TotalSavedSeconds,
		PeriodSavedSeconds:   record.CurrentPeriodSavedSeconds,
		ComparedRequestCount: record.ComparedRequestCount,
	})

	heartbeat := time.NewTicker(service.PassTimeSavingHeartbeat)
	defer heartbeat.Stop()

	for {
		select {
		case <-c.Request.Context().Done():
			return
		case event, ok := <-events:
			if !ok {
				return
			}
			if event.UserId != userId {
				continue
			}
			writePassTimeSavingEvent(c, event)
		case <-heartbeat.C:
			// 心跳：保持连接，并顺带把当前累计值再推一次，
			// 这样即使这段时间没有新请求，页面上的秒数也会跟着走。
			if record, err := model.GetUserPassTimeSaving(userId); err == nil {
				writePassTimeSavingEvent(c, service.PassTimeSavingEvent{
					UserId:               userId,
					SavedSeconds:         0,
					TotalSavedSeconds:    record.TotalSavedSeconds,
					PeriodSavedSeconds:   record.CurrentPeriodSavedSeconds,
					ComparedRequestCount: record.ComparedRequestCount,
				})
			}
			_, _ = c.Writer.WriteString(": ping\n\n")
			if flusher, ok := c.Writer.(http.Flusher); ok {
				flusher.Flush()
			}
		}
	}
}

// writePassTimeSavingEvent 写一条 SSE 事件。
func writePassTimeSavingEvent(c *gin.Context, event service.PassTimeSavingEvent) {
	payload := common.GetJsonString(event)
	_, _ = fmt.Fprintf(c.Writer, "event: pass-time-saving\ndata: %s\n\n", payload)
	if flusher, ok := c.Writer.(http.Flusher); ok {
		flusher.Flush()
	}
}
