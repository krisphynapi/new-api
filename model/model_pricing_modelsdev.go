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
	"fmt"
	"io"
	"math"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

// models.dev 价格数据的解析与换算。
//
// 放在 model 包里是为了让「手动触发倍率同步」和「启动时自动补官方价」
// 共用同一套换算逻辑，避免两处口径漂移。

const (
	// ModelsDevInputCostRatioBase 是 models.dev 成本单位换算基数。
	// models.dev 的价格是 USD / 1M tokens，本地 model_ratio 是
	// 「USD(500) / 1M tokens」口径，故除以 1000。
	ModelsDevInputCostRatioBase = 1000.0
	// ModelsDevRatioFloatEpsilon 用于比较两个价格是否相等。
	ModelsDevRatioFloatEpsilon = 1e-9
)

type modelsDevProvider struct {
	Models map[string]modelsDevModel `json:"models"`
}

type modelsDevModel struct {
	Cost modelsDevCost `json:"cost"`
}

type modelsDevCost struct {
	Input     *float64 `json:"input"`
	Output    *float64 `json:"output"`
	CacheRead *float64 `json:"cache_read"`
}

type modelsDevCandidate struct {
	Provider  string
	Input     float64
	Output    *float64
	CacheRead *float64
}

// ModelsDevPricing 是从 models.dev 解析出的官方价格。
type ModelsDevPricing struct {
	// ModelRatio 模型输入倍率（本地口径）。
	ModelRatio map[string]float64
	// CompletionRatio 输出倍率 = 输出价 / 输入价。
	CompletionRatio map[string]float64
	// CacheRatio 缓存读取倍率 = 缓存价 / 输入价。
	CacheRatio map[string]float64
}

func cloneFloatPtr(v *float64) *float64 {
	if v == nil {
		return nil
	}
	out := *v
	return &out
}

func isValidNonNegativeCost(v float64) bool {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return false
	}
	return v >= 0
}

func buildModelsDevCandidate(provider string, cost modelsDevCost) (modelsDevCandidate, bool) {
	if cost.Input == nil {
		return modelsDevCandidate{}, false
	}

	input := *cost.Input
	if !isValidNonNegativeCost(input) {
		return modelsDevCandidate{}, false
	}

	var output *float64
	if cost.Output != nil {
		if !isValidNonNegativeCost(*cost.Output) {
			return modelsDevCandidate{}, false
		}
		output = cloneFloatPtr(cost.Output)
	}

	// input=0/output>0 无法换算成本地倍率。
	if input == 0 && output != nil && *output > 0 {
		return modelsDevCandidate{}, false
	}

	var cacheRead *float64
	if cost.CacheRead != nil && isValidNonNegativeCost(*cost.CacheRead) {
		cacheRead = cloneFloatPtr(cost.CacheRead)
	}

	return modelsDevCandidate{
		Provider:  provider,
		Input:     input,
		Output:    output,
		CacheRead: cacheRead,
	}, true
}

func shouldReplaceModelsDevCandidate(current, next modelsDevCandidate) bool {
	currentNonZero := current.Input > 0
	nextNonZero := next.Input > 0
	if currentNonZero != nextNonZero {
		// 优先采用非零价格数据，与「取最便宜的非零输入价」冲突策略一致。
		return nextNonZero
	}
	if nextNonZero && !nearlyEqualFloat(next.Input, current.Input) {
		return next.Input < current.Input
	}
	// 稳定的平局决胜，保证结果可复现。
	return next.Provider < current.Provider
}

func nearlyEqualFloat(a, b float64) bool {
	if a > b {
		return a-b < ModelsDevRatioFloatEpsilon
	}
	return b-a < ModelsDevRatioFloatEpsilon
}

func roundModelsDevRatio(value float64) float64 {
	return math.Round(value*1e6) / 1e6
}

// ParseModelsDevPricing 解析 models.dev 的 /api.json 并换算成本地倍率口径。
//
// models.dev 的成本是 USD / 1M tokens：
//
//	model_ratio      = input_cost_per_1M / 2
//	completion_ratio = output_cost / input_cost
//	cache_ratio      = cache_read_cost / input_cost
//
// 跨 provider 的同名模型取最便宜的非零输入价；若只有零价候选则保留零倍率。
func ParseModelsDevPricing(reader io.Reader) (*ModelsDevPricing, error) {
	var upstreamData map[string]modelsDevProvider
	if err := common.DecodeJson(reader, &upstreamData); err != nil {
		return nil, fmt.Errorf("failed to decode models.dev response: %w", err)
	}
	if len(upstreamData) == 0 {
		return nil, fmt.Errorf("empty models.dev response")
	}

	providers := make([]string, 0, len(upstreamData))
	for provider := range upstreamData {
		providers = append(providers, provider)
	}
	sort.Strings(providers)

	selectedCandidates := make(map[string]modelsDevCandidate)
	for _, provider := range providers {
		providerData := upstreamData[provider]
		if len(providerData.Models) == 0 {
			continue
		}

		modelNames := make([]string, 0, len(providerData.Models))
		for modelName := range providerData.Models {
			modelNames = append(modelNames, modelName)
		}
		sort.Strings(modelNames)

		for _, modelName := range modelNames {
			candidate, ok := buildModelsDevCandidate(provider, providerData.Models[modelName].Cost)
			if !ok {
				continue
			}
			current, exists := selectedCandidates[modelName]
			if !exists || shouldReplaceModelsDevCandidate(current, candidate) {
				selectedCandidates[modelName] = candidate
			}
		}
	}

	pricing := &ModelsDevPricing{
		ModelRatio:      make(map[string]float64, len(selectedCandidates)),
		CompletionRatio: make(map[string]float64),
		CacheRatio:      make(map[string]float64),
	}

	for modelName, candidate := range selectedCandidates {
		if candidate.Input == 0 {
			pricing.ModelRatio[modelName] = 0.0
			continue
		}

		modelRatio := candidate.Input * float64(ratio_setting.USD) / ModelsDevInputCostRatioBase
		pricing.ModelRatio[modelName] = roundModelsDevRatio(modelRatio)

		if candidate.Output != nil {
			completionRatio := *candidate.Output / candidate.Input
			pricing.CompletionRatio[modelName] = roundModelsDevRatio(completionRatio)
		}
		if candidate.CacheRead != nil {
			cacheRatio := *candidate.CacheRead / candidate.Input
			pricing.CacheRatio[modelName] = roundModelsDevRatio(cacheRatio)
		}
	}

	return pricing, nil
}

// ModelsDevModelNames 返回 models.dev 数据中出现过的全部模型名。
func (p *ModelsDevPricing) ModelsDevModelNames() []string {
	names := make([]string, 0, len(p.ModelRatio))
	for name := range p.ModelRatio {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// MatchModelsDevModel 按本地命名口径在 models.dev 数据里找对应模型。
//
// 站点里的模型名常带前缀或日期后缀（如 "openai/gpt-4o"、"gpt-4o-2024-11-20"），
// 因此按 精确 → 前缀 → 反向前缀 → 后缀 → 中段 的顺序匹配，且每一级都优先
// 取**最长**的候选名 —— 否则 "glm-4.5-flash" 可能被更短的 "glm-4.5" 抢先命中。
// 前缀/后缀都要求边界字符，避免 "gpt-4" 误配 "gpt-4o-mini"。
func (p *ModelsDevPricing) MatchModelsDevModel(modelName string) (string, bool) {
	if _, ok := p.ModelRatio[modelName]; ok {
		return modelName, true
	}

	lower := strings.ToLower(modelName)

	// 按长度倒序，保证长名优先。
	names := p.ModelsDevModelNames()
	sort.Slice(names, func(i, j int) bool {
		if len(names[i]) != len(names[j]) {
			return len(names[i]) > len(names[j])
		}
		return names[i] < names[j]
	})

	// 前缀匹配：本地名以官方名开头（后面跟分隔符或日期版本号）。
	for _, name := range names {
		candidate := strings.ToLower(name)
		if !strings.HasPrefix(lower, candidate) {
			continue
		}
		if isModelNameBoundary(lower[len(candidate):]) {
			return name, true
		}
	}

	// 反向前缀匹配：官方名以本地名开头（本地名是官方名的简写，
	// 如本地 "grok-imagine-image" 对应官方 "grok-imagine-image-2-0"）。
	//
	// 只在官方名是「本地名 + 版本后缀」时命中，避免把无关模型
	// 因为共享前缀而误配到一起。
	for _, name := range names {
		candidate := strings.ToLower(name)
		if !strings.HasPrefix(candidate, lower) {
			continue
		}
		rest := candidate[len(lower):]
		if isVersionSuffix(rest) {
			return name, true
		}
	}

	// 后缀匹配：本地名以官方名结尾（前面带供应商前缀）。
	for _, name := range names {
		candidate := strings.ToLower(name)
		if !strings.HasSuffix(lower, candidate) {
			continue
		}
		if isModelNameBoundary(lower[:len(lower)-len(candidate)]) {
			return name, true
		}
	}

	// 中段匹配：本地名是「供应商前缀 + 官方名 + 日期版本」时，
	// 官方名夹在中间（如 "openai/gpt-4o-2024-11-20" 对应 "gpt-4o"）。
	for _, name := range names {
		candidate := strings.ToLower(name)
		idx := strings.Index(lower, candidate)
		if idx <= 0 {
			continue
		}
		head := lower[:idx]
		tail := lower[idx+len(candidate):]
		// 头部要以分隔符结尾（供应商前缀），尾部要以分隔符或数字开头（日期版本）。
		if !isModelNameBoundaryEnd(head) || !isModelNameBoundary(tail) {
			continue
		}
		return name, true
	}

	return "", false
}
func isModelNameBoundary(rest string) bool {
	if rest == "" {
		return true
	}
	switch rest[0] {
	case '-', '.', ':', '/', '_':
		return true
	}
	return rest[0] >= '0' && rest[0] <= '9'
}

// isModelNameBoundaryEnd 判断结尾一段是否是合法边界（尾部必须是分隔符或空）。
func isModelNameBoundaryEnd(rest string) bool {
	if rest == "" {
		return true
	}
	switch rest[len(rest)-1] {
	case '-', '.', ':', '/', '_':
		return true
	}
	return false
}

// isVersionSuffix 判断剩余部分是否是版本后缀（如 "-2-0"、"v2"、"1.5"）。
//
// 用于「本地名是官方名简写」的场景：官方 "grok-imagine-image-2-0" 的
// 简写 "grok-imagine-image" 应能匹配上，但 "gpt-4o" 不该匹配 "gpt-4o-mini"。
func isVersionSuffix(rest string) bool {
	if rest == "" {
		return false
	}
	// 版本后缀必须以分隔符或数字开头。
	if rest[0] != '-' && rest[0] != '.' && !(rest[0] >= '0' && rest[0] <= '9') {
		return false
	}
	// 后面不能紧跟纯字母构成的普通词（那更像是另一个模型）。
	for i := 0; i < len(rest); i++ {
		c := rest[i]
		if c >= 'a' && c <= 'z' {
			// 允许 "preview"、"instruct" 这类后缀词，但要求分隔符在前。
			if i == 0 || (rest[i-1] != '-' && rest[i-1] != '_' && rest[i-1] != '.') {
				return false
			}
		}
	}
	return true
}
