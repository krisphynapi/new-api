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
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

// 官方价自动补全。
//
// 站点接入渠道后会出现「已激活但没有定价」的模型：管理员没在系统设置里
// 配过倍率，models.dev 上也没有收录，内置默认表也没有，于是这些模型在
// 模型广场上显示成 0 倍率 / 免费，对外会造成误导。
//
// 这里从 models.dev 拉官方价格，为这类模型补上倍率：
//   - 只补「本地完全没有配置过」的模型，不覆盖管理员显式设置过的值；
//   - 补的是输入倍率 + 输出倍率 + 缓存倍率，落到已有的 option key；
//   - 幂等：重复执行不会重复写入，也不会越写越乱。

const (
	// ModelsDevPricingURL 是 models.dev 的价格数据源。
	ModelsDevPricingURL = "https://models.dev/api.json"
	// ModelPricingAutofillTimeout 是拉取官方价时的超时。
	ModelPricingAutofillTimeout = 60 * time.Second
)

// ModelPricingAutofillResult 描述一次官方价补全的结果。
type ModelPricingAutofillResult struct {
	// FilledModels 被补上官方价的模型名。
	FilledModels []string
	// SkippedModels 因为已有配置而跳过的模型名。
	SkippedModels []string
	// UnmatchedModels 在 models.dev 上找不到对应价格的模型名。
	UnmatchedModels []string
}

// FetchModelsDevPricing 拉取并解析 models.dev 价格数据。
func FetchModelsDevPricing() (*ModelsDevPricing, error) {
	client := &http.Client{Timeout: ModelPricingAutofillTimeout}
	resp, err := client.Get(ModelsDevPricingURL)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("models.dev returned status %d", resp.StatusCode)
	}
	return ParseModelsDevPricing(resp.Body)
}

// AutofillModelPricing 用官方价为「已激活但没有定价」的模型补倍率。
//
// 只有当模型在 ModelRatio / ModelPrice option 里**完全没有出现**时才会被补，
// 管理员手工配过的价格一律保留。
func AutofillModelPricing(pricing *ModelsDevPricing) (*ModelPricingAutofillResult, error) {
	result := &ModelPricingAutofillResult{}
	if pricing == nil || len(pricing.ModelRatio) == 0 {
		return result, nil
	}

	enabled := GetEnabledModels()
	if len(enabled) == 0 {
		return result, nil
	}

	// 本地已有的倍率（来自 option），命中即视为「管理员配过」。
	configuredRatio := ratio_setting.GetModelRatioCopy()
	configuredPrice := ratio_setting.GetModelPriceCopy()

	newModelRatio := make(map[string]float64)
	newCompletionRatio := make(map[string]float64)
	newCacheRatio := make(map[string]float64)

	for _, modelName := range enabled {
		// 已有显式配置的模型不动。
		if _, ok := configuredRatio[modelName]; ok {
			result.SkippedModels = append(result.SkippedModels, modelName)
			continue
		}
		if _, ok := configuredPrice[modelName]; ok {
			result.SkippedModels = append(result.SkippedModels, modelName)
			continue
		}

		matched, ok := pricing.MatchModelsDevModel(modelName)
		if !ok {
			result.UnmatchedModels = append(result.UnmatchedModels, modelName)
			continue
		}
		ratio, ok := pricing.ModelRatio[matched]
		if !ok || ratio <= 0 {
			// 官方价本身是 0（免费模型），不补。
			result.UnmatchedModels = append(result.UnmatchedModels, modelName)
			continue
		}

		newModelRatio[modelName] = ratio
		if completionRatio, ok := pricing.CompletionRatio[matched]; ok && completionRatio > 0 {
			newCompletionRatio[modelName] = completionRatio
		}
		if cacheRatio, ok := pricing.CacheRatio[matched]; ok && cacheRatio > 0 {
			newCacheRatio[modelName] = cacheRatio
		}
		result.FilledModels = append(result.FilledModels, modelName)
	}

	if len(newModelRatio) == 0 {
		return result, nil
	}

	if err := mergeRatioOptions(map[string]map[string]float64{
		"ModelRatio":      newModelRatio,
		"CompletionRatio": newCompletionRatio,
		"CacheRatio":      newCacheRatio,
	}); err != nil {
		return nil, err
	}

	result.FilledModels = dedupeStrings(result.FilledModels)
	result.SkippedModels = dedupeStrings(result.SkippedModels)
	result.UnmatchedModels = dedupeStrings(result.UnmatchedModels)
	return result, nil
}

// mergeRatioOptions 把新补的倍率并入现有 option 并持久化。
//
// 合并而非覆盖：已有 option 里的其它模型保持不变。
func mergeRatioOptions(additions map[string]map[string]float64) error {
	for optionKey, additions := range additions {
		if len(additions) == 0 {
			continue
		}
		current, err := readRatioOption(optionKey)
		if err != nil {
			return err
		}
		for modelName, value := range additions {
			current[modelName] = value
		}
		if err := writeRatioOption(optionKey, current); err != nil {
			return err
		}
	}
	RefreshPricing()
	return nil
}

// readRatioOption 读取某个倍率 option 的当前内容。
func readRatioOption(optionKey string) (map[string]float64, error) {
	common.OptionMapRWMutex.RLock()
	raw, ok := common.OptionMap[optionKey]
	common.OptionMapRWMutex.RUnlock()
	if !ok || raw == "" {
		return map[string]float64{}, nil
	}
	result := map[string]float64{}
	if err := common.UnmarshalJsonStr(raw, &result); err != nil {
		// option 内容损坏时从空开始，避免整个补全流程失败。
		return map[string]float64{}, nil
	}
	return result, nil
}

// writeRatioOption 写回某个倍率 option 并刷新内存副本。
func writeRatioOption(optionKey string, values map[string]float64) error {
	encoded, err := common.Marshal(values)
	if err != nil {
		return err
	}
	if err := UpdateOption(optionKey, string(encoded)); err != nil {
		return err
	}
	common.OptionMapRWMutex.Lock()
	common.OptionMap[optionKey] = string(encoded)
	common.OptionMapRWMutex.Unlock()
	return nil
}

func dedupeStrings(items []string) []string {
	if len(items) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(items))
	result := make([]string, 0, len(items))
	for _, item := range items {
		if _, ok := seen[item]; ok {
			continue
		}
		seen[item] = struct{}{}
		result = append(result, item)
	}
	return result
}

// AutofillOfficialPricing 拉取官方价并补全未定价的已激活模型。
//
// 这是启动时调用的便捷入口；网络失败不影响服务启动，只记录日志。
func AutofillOfficialPricing() {
	pricing, err := FetchModelsDevPricing()
	if err != nil {
		common.SysError("failed to fetch models.dev pricing: " + err.Error())
		return
	}
	result, err := AutofillModelPricing(pricing)
	if err != nil {
		common.SysError("failed to autofill official pricing: " + err.Error())
		return
	}
	if len(result.FilledModels) == 0 {
		common.SysLog("official pricing autofill: no model needed pricing")
		return
	}
	common.SysLog(fmt.Sprintf("official pricing autofill: filled %d models (%s)",
		len(result.FilledModels), strings.Join(result.FilledModels, ", ")))
}
