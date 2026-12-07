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
	"context"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// QuotaExpiryTaskType 限时额度过期清扫任务（spec 329）。
const QuotaExpiryTaskType = "quota_grant_expiry"

type quotaExpiryHandler struct{}

func (quotaExpiryHandler) Type() string { return QuotaExpiryTaskType }

func (quotaExpiryHandler) Enabled() bool {
	return operation_setting.GetCheckinExpireHours() > 0
}

func (quotaExpiryHandler) Interval() time.Duration { return 5 * time.Minute }

func (quotaExpiryHandler) NewPayload() any { return nil }

func (quotaExpiryHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	state := map[string]any{"expired_batches": 0, "deducted_quota": int64(0)}
	details, err := model.ExpireDueQuotaGrants(common.GetTimestamp(), 500)
	if err != nil {
		common.SysError("quota expiry sweep failed: " + err.Error())
		_ = model.FinishSystemTask(task.TaskID, runnerID, model.SystemTaskStatusFailed, state, err.Error())
		return
	}
	for _, detail := range details {
		state["expired_batches"] = state["expired_batches"].(int) + 1
		state["deducted_quota"] = state["deducted_quota"].(int64) + detail.Deducted
		if detail.Deducted <= 0 {
			continue
		}
		// 用户可见的到期扣除流水（与签到奖励同为系统日志类型，便于用户自查）
		content := fmt.Sprintf("签到奖励已过期，扣除额度 %s（发放于 %s，有效期至 %s）",
			logger.LogQuota(int(detail.Deducted)),
			time.Unix(detail.GrantedAt, 0).Format("2006-01-02 15:04"),
			time.Unix(detail.ExpiresAt, 0).Format("2006-01-02 15:04"),
		)
		model.RecordLog(detail.UserId, model.LogTypeSystem, common.NewMessage(content))
	}
	if len(details) > 0 {
		common.SysLog(fmt.Sprintf("quota expiry sweep: expired %d batch(es), deducted %d quota",
			state["expired_batches"].(int), state["deducted_quota"].(int64)))
	}
	_ = model.FinishSystemTask(task.TaskID, runnerID, model.SystemTaskStatusSucceeded, state, "")
}

func init() {
	RegisterSystemTaskHandler(quotaExpiryHandler{})
}
