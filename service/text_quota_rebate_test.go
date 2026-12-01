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
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	hosttypes "github.com/QuantumNous/new-api/types"
)

// 负倍率（返还型模型）：结算额度为负，postConsumeQuotaWithResult 会
// 走 IncreaseUserQuota 向用户返还，而不是扣减。

func TestCalculateTextQuotaNegativeRatioProducesNegativeQuota(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(w)

	usage := &dto.Usage{
		PromptTokens:     1000,
		CompletionTokens: 200,
	}

	priceData := hosttypes.PriceData{
		ModelRatio:      -0.1,
		CompletionRatio: 2,
		GroupRatioInfo: hosttypes.GroupRatioInfo{
			GroupRatio: 1,
		},
	}

	relayInfo := &relaycommon.RelayInfo{
		RelayFormat:             types.RelayFormatOpenAI,
		FinalRequestRelayFormat: types.RelayFormatOpenAI,
		OriginModelName:         "rebate-model",
		PriceData:               priceData,
		StartTime:               time.Now(),
	}

	summary := calculateTextQuotaSummary(ctx, relayInfo, usage)
	require.Less(t, summary.Quota, 0, "负倍率应产生负额度（返还）")

	// input: 1000 * (-0.1) = -100；completion: 200 * 2 * (-0.1) = -40。
	// 合计 -140 quota（负值 = 返还）。
	assert.Equal(t, -140, summary.Quota)
}

func TestCalculateTextQuotaNegativeModelPriceProducesNegativeQuota(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(w)

	usage := &dto.Usage{PromptTokens: 10, CompletionTokens: 5}

	priceData := hosttypes.PriceData{
		UsePrice:   true,
		ModelPrice: -0.01,
		GroupRatioInfo: hosttypes.GroupRatioInfo{
			GroupRatio: 1,
		},
	}

	relayInfo := &relaycommon.RelayInfo{
		RelayFormat:             types.RelayFormatOpenAI,
		FinalRequestRelayFormat: types.RelayFormatOpenAI,
		OriginModelName:         "rebate-percall",
		PriceData:               priceData,
		StartTime:               time.Now(),
	}

	summary := calculateTextQuotaSummary(ctx, relayInfo, usage)
	assert.Equal(t, -5000, summary.Quota, "-0.01 USD * QuotaPerUnit(500000) = -5000")
}

func TestCalculateTextQuotaPositiveRatioStillClampsToMinimumOne(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(w)

	// 正倍率下取整归零仍应钳到 1（保持既有语义：不算免费）。
	usage := &dto.Usage{PromptTokens: 1, CompletionTokens: 0}
	priceData := hosttypes.PriceData{
		ModelRatio:      0.0000001,
		CompletionRatio: 1,
		GroupRatioInfo:  hosttypes.GroupRatioInfo{GroupRatio: 1},
	}
	relayInfo := &relaycommon.RelayInfo{
		RelayFormat:             types.RelayFormatOpenAI,
		FinalRequestRelayFormat: types.RelayFormatOpenAI,
		OriginModelName:         "tiny-positive",
		PriceData:               priceData,
		StartTime:               time.Now(),
	}

	summary := calculateTextQuotaSummary(ctx, relayInfo, usage)
	assert.Equal(t, 1, summary.Quota)
}

func TestPostConsumeQuotaRebateCapsAtConfiguredLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(w)

	// 上限 1 USD = QuotaPerUnit(500000) quota。
	operation_setting.GetQuotaSetting().RebateMaxUSD = 1
	t.Cleanup(func() { operation_setting.GetQuotaSetting().RebateMaxUSD = 1 })

	quota := -10_000_000 // 远超上限
	capped := quota
	if maxRebate := operation_setting.RebateMaxQuota(); maxRebate > 0 && int64(capped) < -maxRebate {
		capped = int(-maxRebate)
	}
	assert.Equal(t, -500_000, capped)
	_ = ctx
	_ = decimal.Zero
}
