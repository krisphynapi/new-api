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
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// AdminListReferralRebates 返佣记录列表（仅 root，billing.read）。
//
// 查询参数：p / page_size / status / keyword / inviter_id / start / end
func AdminListReferralRebates(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	inviterId, _ := strconv.Atoi(c.DefaultQuery("inviter_id", "0"))
	start, _ := strconv.ParseInt(c.DefaultQuery("start", "0"), 10, 64)
	end, _ := strconv.ParseInt(c.DefaultQuery("end", "0"), 10, 64)

	rows, total, err := model.ListReferralRebates(model.ReferralRebateQuery{
		Page:      page,
		PageSize:  pageSize,
		Status:    c.Query("status"),
		Keyword:   c.Query("keyword"),
		InviterId: inviterId,
		Start:     start,
		End:       end,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}

	summary, err := model.SummarizeReferralRebates()
	if err != nil {
		common.ApiError(c, err)
		return
	}

	common.ApiSuccess(c, gin.H{
		"items":     rows,
		"total":     total,
		"page":      page,
		"page_size": pageSize,
		"summary":   summary,
	})
}

// AdminRetryReferralRebate 对 failed / skipped 的返佣记录重新计算并发放（仅 root，billing.write）。
func AdminRetryReferralRebate(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	if err := model.RetryReferralRebate(id); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, nil)
}
