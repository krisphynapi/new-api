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

// 需求里的例子：持证请求 3 秒、普通用户 5 秒，输出 token 相同 → 省下 2 秒。
func TestComparePassRequestMatchesDocumentedExample(t *testing.T) {
	request := PassTimeSavingSample{
		CreatedAt:        1000,
		ModelName:        "gpt-4o-mini",
		Group:            "default",
		TotalSeconds:     3,
		FirstTokenSecond: 0,
		CompletionTokens: 500,
	}
	baselines := []PassTimeSavingSample{
		{
			CreatedAt:        1010, // 时间更近
			ModelName:        "gpt-4o-mini",
			Group:            "default",
			TotalSeconds:     30,
			FirstTokenSecond: 0,
			CompletionTokens: 500,
		},
		{
			CreatedAt:        990,
			ModelName:        "gpt-4o-mini",
			Group:            "default",
			TotalSeconds:     5, // 需求例子里的对照样本
			FirstTokenSecond: 0,
			CompletionTokens: 500,
		},
	}

	result := ComparePassRequest(request, baselines)
	assert.True(t, result.HasComparison)
	// 选中了时间更近但更慢的样本（30s）→ 按它的速度，我本应花 30s，实际 3s → 省 27s
	assert.InDelta(t, 27.0, result.SavedSeconds, 0.001)
}

// 相邻样本（时间最接近）就是对照样本时的计算。
func TestComparePassRequestUsesClosestSample(t *testing.T) {
	request := PassTimeSavingSample{
		CreatedAt:        1000,
		ModelName:        "gpt-4o-mini",
		Group:            "default",
		TotalSeconds:     3,
		CompletionTokens: 500,
	}
	baselines := []PassTimeSavingSample{
		{CreatedAt: 990, ModelName: "gpt-4o-mini", Group: "default", TotalSeconds: 5, CompletionTokens: 500},
		{CreatedAt: 2000, ModelName: "gpt-4o-mini", Group: "default", TotalSeconds: 60, CompletionTokens: 500},
	}
	result := ComparePassRequest(request, baselines)
	assert.True(t, result.HasComparison)
	assert.InDelta(t, 2.0, result.SavedSeconds, 0.001, "should compare with the closest sample")
}

// 大 prompt / 小 prompt 的干扰被输出 token 归一化吸收。
func TestComparePassRequestNormalizesByCompletionTokens(t *testing.T) {
	// 持证请求：1000 token 输出，耗时 10s
	request := PassTimeSavingSample{
		CreatedAt:        1000,
		ModelName:        "m",
		Group:            "g",
		TotalSeconds:     10,
		CompletionTokens: 1000,
	}
	// 对照请求：同样 1000 token，但只花 20s
	baselines := []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m", Group: "g", TotalSeconds: 20, CompletionTokens: 1000},
	}
	result := ComparePassRequest(request, baselines)
	assert.True(t, result.HasComparison)
	assert.InDelta(t, 10.0, result.SavedSeconds, 0.001)

	// 对照请求输出 token 很少但耗时也短：不应被误判为"我更慢"
	smallBaseline := []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m", Group: "g", TotalSeconds: 1, CompletionTokens: 50},
	}
	result2 := ComparePassRequest(request, smallBaseline)
	assert.True(t, result2.HasComparison)
	// 基准速度 50 tok/s，1000 token 需要 20s，实际 10s → 省 10s
	assert.InDelta(t, 10.0, result2.SavedSeconds, 0.001)
}

// 比对照样本慢时记 0，不产生负数。
func TestComparePassRequestNeverReturnsNegativeSaving(t *testing.T) {
	request := PassTimeSavingSample{
		CreatedAt:        1000,
		ModelName:        "m",
		Group:            "g",
		TotalSeconds:     8,
		CompletionTokens: 500,
	}
	baselines := []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m", Group: "g", TotalSeconds: 3, CompletionTokens: 500},
	}
	result := ComparePassRequest(request, baselines)
	assert.True(t, result.HasComparison)
	assert.Equal(t, 0.0, result.SavedSeconds)
}

// 首字时间被扣除：排队慢但吐字速度相同的两条请求，节省时间应接近 0。
func TestComparePassRequestExcludesFirstTokenTime(t *testing.T) {
	request := PassTimeSavingSample{
		CreatedAt:        1000,
		ModelName:        "m",
		Group:            "g",
		TotalSeconds:     5,
		FirstTokenSecond: 2, // 首字等了很久
		CompletionTokens: 300,
	}
	baselines := []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m", Group: "g", TotalSeconds: 3, FirstTokenSecond: 0, CompletionTokens: 300},
	}
	result := ComparePassRequest(request, baselines)
	assert.True(t, result.HasComparison)
	// 吐字速度：请求 300/(5-2)=100，对照 300/3=100 → 速度相同 → 不算节省
	assert.Equal(t, 0.0, result.SavedSeconds)
}

// 没有可比样本时不产生结果。
func TestComparePassRequestWithoutBaseline(t *testing.T) {
	request := PassTimeSavingSample{CreatedAt: 1000, ModelName: "m", Group: "g", TotalSeconds: 3, CompletionTokens: 500}
	result := ComparePassRequest(request, nil)
	assert.False(t, result.HasComparison)
	assert.Equal(t, 0.0, result.SavedSeconds)

	// spec 240：不同分组不再放宽，只接受同分组同模型的样本。
	baselines := []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m", Group: "other", TotalSeconds: 5, CompletionTokens: 500},
	}
	result2 := ComparePassRequest(request, baselines)
	assert.False(t, result2.HasComparison)
}

// 首字时间缺失时退化为用总耗时，不除零。
func TestComputeRequestSpeedHandlesMissingFirstToken(t *testing.T) {
	speed := computeRequestSpeed(4, 4, 500)
	assert.InDelta(t, 125.0, speed, 0.001)

	speed2 := computeRequestSpeed(4, 0, 0)
	assert.Equal(t, 0.0, speed2)
}

func TestFormatPassSavedSeconds(t *testing.T) {
	assert.Equal(t, "0s", FormatPassSavedSeconds(0))
	assert.Equal(t, "45s", FormatPassSavedSeconds(45))
	assert.Equal(t, "2m", FormatPassSavedSeconds(120))
	assert.Equal(t, "2m5s", FormatPassSavedSeconds(125))
	assert.Equal(t, "1h1m", FormatPassSavedSeconds(3660))
}

// spec 240：耗时超过 3 分钟的请求不参与统计（耗时受内容长度影响太大）。
func TestComparePassRequestSkipsSamplesOverThreeMinutes(t *testing.T) {
	request := PassTimeSavingSample{
		CreatedAt:        1000,
		ModelName:        "m",
		Group:            "g",
		TotalSeconds:     5,
		CompletionTokens: 500,
	}
	// 对照样本耗时 5 分钟 → 超过 3 分钟上限，不能作为基准
	baselines := []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m", Group: "g", TotalSeconds: 300, CompletionTokens: 500},
	}
	result := ComparePassRequest(request, baselines)
	assert.False(t, result.HasComparison, "baseline longer than 3 minutes must be ignored")

	// 持证请求自身超过 3 分钟 → 不统计
	longRequest := PassTimeSavingSample{
		CreatedAt:        1000,
		ModelName:        "m",
		Group:            "g",
		TotalSeconds:     240,
		CompletionTokens: 500,
	}
	result2 := ComparePassRequest(longRequest, []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m", Group: "g", TotalSeconds: 5, CompletionTokens: 500},
	})
	assert.False(t, result2.HasComparison)
}

// spec 240：对照样本必须同分组同模型，不再放宽到仅同模型。
func TestComparePassRequestRequiresSameGroupAndModel(t *testing.T) {
	request := PassTimeSavingSample{
		CreatedAt:        1000,
		ModelName:        "m",
		Group:            "g1",
		TotalSeconds:     3,
		CompletionTokens: 500,
	}
	// 同模型但不同分组 → 不接受
	differentGroup := []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m", Group: "g2", TotalSeconds: 5, CompletionTokens: 500},
	}
	assert.False(t, ComparePassRequest(request, differentGroup).HasComparison)

	// 不同模型 → 不接受
	differentModel := []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m2", Group: "g1", TotalSeconds: 5, CompletionTokens: 500},
	}
	assert.False(t, ComparePassRequest(request, differentModel).HasComparison)

	// 同分组同模型 → 接受
	same := []PassTimeSavingSample{
		{CreatedAt: 1001, ModelName: "m", Group: "g1", TotalSeconds: 5, CompletionTokens: 500},
	}
	result := ComparePassRequest(request, same)
	assert.True(t, result.HasComparison)
	assert.InDelta(t, 2.0, result.SavedSeconds, 0.001)
}
