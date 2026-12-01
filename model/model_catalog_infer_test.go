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
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestBuildModelTagsInfersCapabilities(t *testing.T) {
	cases := []struct {
		model    string
		expected []string
	}{
		{"gpt-4o-mini", []string{"chat-api", "stream", "tools", "json-output", "multilingual", "system-prompt", "prompt-cache"}},
		{"claude-sonnet-5", []string{"ctx:1M", "reasoning", "vision", "thinking", "agent"}},
		{"text-embedding-3-large", []string{"embedding"}},
		{"dall-e-3", []string{"image-gen"}},
	}

	for _, tc := range cases {
		t.Run(tc.model, func(t *testing.T) {
			tags := BuildModelTags(tc.model)
			for _, expected := range tc.expected {
				assert.Contains(t, tags, expected)
			}
		})
	}
}

func TestBuildModelTagsIsStableOrder(t *testing.T) {
	// 同一模型名必须每次得到相同顺序的标签，否则模型广场的筛选栏会抖动。
	first := BuildModelTags("gpt-4o")
	for i := 0; i < 5; i++ {
		assert.Equal(t, first, BuildModelTags("gpt-4o"))
	}
}

func TestBuildCatalogDescriptionMentionsVendor(t *testing.T) {
	tags := BuildModelTags("gpt-4o")
	description := buildCatalogDescription("gpt-4o", tags)
	assert.Contains(t, description, "OpenAI")
	assert.NotEmpty(t, description)
}

func TestInferVendorDisplayName(t *testing.T) {
	cases := map[string]string{
		"gpt-4o":                       "OpenAI",
		"claude-sonnet-5":              "Anthropic",
		"gemini-2.5-pro":               "Google",
		"deepseek-chat":                "DeepSeek",
		"qwen3-max":                    "阿里巴巴",
		"completely-unknown-model-xyz": "",
	}
	for modelName, expected := range cases {
		assert.Equal(t, expected, inferVendorDisplayName(modelName), modelName)
	}
}

func TestInferVendorIDPrefersLongerPattern(t *testing.T) {
	vendorMap := map[int]*Vendor{}
	// "gpt-oss" 与 "gpt" 都命中，长模式必须优先。
	id := inferVendorID("gpt-oss-120b", vendorMap)
	assert.NotEqual(t, 0, id)
	assert.Equal(t, "OpenAI", vendorMap[id].Name)
}

func TestMatchModelsDevModelPrefersExactThenSuffix(t *testing.T) {
	pricing := &ModelsDevPricing{
		ModelRatio: map[string]float64{
			"gpt-4o":          1.25,
			"claude-sonnet-5": 1.5,
		},
	}

	name, ok := pricing.MatchModelsDevModel("gpt-4o")
	require.True(t, ok)
	assert.Equal(t, "gpt-4o", name)

	// 带日期后缀的模型应能通过后缀匹配命中。
	name, ok = pricing.MatchModelsDevModel("openai/gpt-4o-2024-11-20")
	require.True(t, ok)
	assert.Equal(t, "gpt-4o", name)

	_, ok = pricing.MatchModelsDevModel("totally-unrelated-model")
	assert.False(t, ok)
}

func TestParseModelsDevPricingConvertsRatios(t *testing.T) {
	payload := `{
		"openai": {
			"models": {
				"gpt-4o": {
					"cost": {"input": 2.5, "output": 10, "cache_read": 1.25}
				}
			}
		},
		"cheap-provider": {
			"models": {
				"gpt-4o": {
					"cost": {"input": 1.0, "output": 4}
				}
			}
		}
	}`

	pricing, err := ParseModelsDevPricing(strings.NewReader(payload))
	require.NoError(t, err)

	// 同名模型取最便宜的非零输入价：1.0 USD/1M
	// model_ratio = input * USD(500) / 1000 = input / 2
	assert.InDelta(t, 0.5, pricing.ModelRatio["gpt-4o"], 1e-9)
	// completion_ratio = output / input = 4 / 1
	assert.InDelta(t, 4.0, pricing.CompletionRatio["gpt-4o"], 1e-9)
	// cache_ratio 来自便宜 provider 没有提供，故不存在
	_, hasCache := pricing.CacheRatio["gpt-4o"]
	assert.False(t, hasCache)
}

func TestMatchModelsDevModelPrefersLongestCandidate(t *testing.T) {
	pricing := &ModelsDevPricing{
		ModelRatio: map[string]float64{
			// models.dev 上同时存在短名与长名，匹配时必须取最长的。
			"glm-4.5":       0.5,
			"glm-4.5-flash": 0.2,
		},
	}

	name, ok := pricing.MatchModelsDevModel("glm-4.5-flash")
	require.True(t, ok)
	assert.Equal(t, "glm-4.5-flash", name)
}

func TestMatchModelsDevModelMatchesShorterLocalName(t *testing.T) {
	pricing := &ModelsDevPricing{
		ModelRatio: map[string]float64{
			"grok-imagine-image-2-0": 0.1,
		},
	}

	// 本地名是官方名的简写，应能匹配上。
	name, ok := pricing.MatchModelsDevModel("grok-imagine-image")
	require.True(t, ok)
	assert.Equal(t, "grok-imagine-image-2-0", name)
}

func TestMatchModelsDevModelDoesNotMatchDifferentModel(t *testing.T) {
	pricing := &ModelsDevPricing{
		ModelRatio: map[string]float64{
			"gpt-4o-mini": 0.1,
		},
	}

	// "gpt-4o" 与 "gpt-4o-mini" 是不同模型，不应误配。
	_, ok := pricing.MatchModelsDevModel("gpt-4o")
	assert.False(t, ok)
}

func TestParseModelsDevPricingRejectsEmpty(t *testing.T) {
	_, err := ParseModelsDevPricing(strings.NewReader("{}"))
	assert.Error(t, err)
}
