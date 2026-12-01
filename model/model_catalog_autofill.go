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
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// 模型目录补全。
//
// 站点接入渠道后，abilities 表里会出现一批「已激活」的模型，但 models 表
// 里可能根本没有对应行 —— 这类模型在模型广场上表现为：没有描述、没有 tag、
// 没有供应商、图标回退成首字母圆形。
//
// 这里做两件事：
//  1. 为已激活但缺少元数据的模型补一行 models 记录（按内置规则推断
//     描述 / tag / 供应商 / 图标）；
//  2. 对已有记录中为空的字段做补全，但**不覆盖**管理员或上游同步已填的内容。
//
// 补全是幂等的：重复执行不会产生变化，也不会覆盖人工修改。

// ModelCatalogAutofillResult 描述一次补全的结果。
type ModelCatalogAutofillResult struct {
	// CreatedCount 新建的 models 行数。
	CreatedCount int
	// UpdatedCount 被补全字段的已有行数。
	UpdatedCount int
	// Models 涉及的模型名（去重后）。
	Models []string
}

// autofillableModelNames 返回已激活（abilities 中 enabled）但 models 表里
// 缺少精确元数据行的模型名。
func autofillableModelNames() ([]string, error) {
	enabled := GetEnabledModels()
	if len(enabled) == 0 {
		return nil, nil
	}

	var existing []string
	if err := DB.Model(&Model{}).
		Where("model_name IN ?", enabled).
		Pluck("model_name", &existing).Error; err != nil {
		return nil, err
	}
	existingSet := make(map[string]struct{}, len(existing))
	for _, name := range existing {
		existingSet[name] = struct{}{}
	}

	missing := make([]string, 0, len(enabled))
	for _, name := range enabled {
		if _, ok := existingSet[name]; !ok {
			missing = append(missing, name)
		}
	}
	return missing, nil
}

// inferVendorID 按模型名推断供应商 ID。
//
// 优先复用库中已存在的同名供应商；否则使用内置的负 ID 展示 ID。
func inferVendorID(modelName string, vendorMap map[int]*Vendor) int {
	lower := strings.ToLower(modelName)
	for _, pattern := range sortedVendorPatterns() {
		vendorName, ok := defaultVendorRules[pattern]
		if !ok {
			continue
		}
		if strings.Contains(lower, pattern) {
			return getDisplayVendor(vendorName, vendorMap)
		}
	}
	return 0
}

// sortedVendorPatterns 返回按长度倒序排列的匹配模式，保证更具体的模式先命中
// （例如 "gpt-oss" 不会被 "gpt" 抢先匹配）。
func sortedVendorPatterns() []string {
	patterns := make([]string, 0, len(defaultVendorRules))
	for pattern := range defaultVendorRules {
		patterns = append(patterns, pattern)
	}
	slices.SortFunc(patterns, func(a, b string) int {
		if len(a) != len(b) {
			return len(b) - len(a)
		}
		return strings.Compare(a, b)
	})
	return patterns
}

// buildCatalogDescription 根据模型名与标签推断一句描述。
//
// 描述来自可验证的结构化事实（厂商、模态、能力），不是模型家族的臆测，
// 因此不会给出编造的能力说明。
func buildCatalogDescription(modelName string, tags []string) string {
	vendor := inferVendorDisplayName(modelName)
	if vendor == "" {
		vendor = "Unknown vendor"
	}

	tagSet := make(map[string]struct{}, len(tags))
	for _, tag := range tags {
		tagSet[tag] = struct{}{}
	}

	var features []string
	for _, feature := range []string{"reasoning", "vision", "audio", "tools", "coding",
		"image-gen", "video-gen", "embedding", "rerank", "speech"} {
		if _, ok := tagSet[feature]; ok {
			features = append(features, feature)
		}
	}
	if len(features) > 3 {
		features = features[:3]
	}

	if len(features) == 0 {
		return fmt.Sprintf("%s model served by %s.", modelName, vendor)
	}
	return fmt.Sprintf("%s model served by %s. Capabilities: %s.",
		modelName, vendor, strings.Join(features, ", "))
}

// inferVendorDisplayName 返回模型对应的供应商展示名（不落库的展示用名称）。
func inferVendorDisplayName(modelName string) string {
	lower := strings.ToLower(modelName)
	for _, pattern := range sortedVendorPatterns() {
		vendorName, ok := defaultVendorRules[pattern]
		if ok && strings.Contains(lower, pattern) {
			return vendorName
		}
	}
	return ""
}

// inferModelIcon 返回模型图标。
//
// 优先用供应商的图标（供应商图标通常比模型图标更稳定），这样补全出来的
// 模型至少有可辨识的品牌图标，而不是首字母圆形。
func inferModelIcon(modelName string, vendorID int, vendorMap map[int]*Vendor) string {
	if vendorID != 0 {
		if vendor, ok := vendorMap[vendorID]; ok && vendor.Icon != "" {
			return vendor.Icon
		}
	}
	if vendorName := inferVendorDisplayName(modelName); vendorName != "" {
		return getDefaultVendorIcon(vendorName)
	}
	return ""
}

// loadVendorMap 读取库中全部供应商，建立 ID → Vendor 映射。
func loadVendorMap() (map[int]*Vendor, error) {
	var vendors []*Vendor
	if err := DB.Find(&vendors).Error; err != nil {
		return nil, err
	}
	vendorMap := make(map[int]*Vendor, len(vendors))
	for _, vendor := range vendors {
		vendorMap[vendor.Id] = vendor
	}
	return vendorMap, nil
}

// AutofillModelCatalog 为已激活但缺少元数据的模型补全
// 描述 / tag / 供应商 / 图标，并顺带补全已有行中的空字段。
//
// 该函数幂等：不会覆盖非空的字段，也不会重复创建 models 行。
func AutofillModelCatalog() (*ModelCatalogAutofillResult, error) {
	result := &ModelCatalogAutofillResult{}

	missing, err := autofillableModelNames()
	if err != nil {
		return nil, err
	}
	if len(missing) == 0 {
		// 仍然需要补全「已有行里的空字段」
		if err := fillEmptyModelFields(result); err != nil {
			return nil, err
		}
		return result, nil
	}

	vendorMap, err := loadVendorMap()
	if err != nil {
		return nil, err
	}

	now := common.GetTimestamp()
	created := make([]*Model, 0, len(missing))
	touched := make(map[string]struct{}, len(missing))

	for _, modelName := range missing {
		tags := BuildModelTags(modelName)
		vendorID := inferVendorID(modelName, vendorMap)
		icon := inferModelIcon(modelName, vendorID, vendorMap)

		created = append(created, &Model{
			ModelName:   modelName,
			Description: buildCatalogDescription(modelName, tags),
			Icon:        icon,
			Tags:        strings.Join(tags, ","),
			VendorID:    vendorID,
			Status:      1,
			// 这些行是推断出来的，不应被上游同步当成「人工确认」的数据覆盖。
			SyncOfficial: 0,
			CreatedTime:  now,
			UpdatedTime:  now,
		})
		touched[modelName] = struct{}{}
	}

	if len(created) > 0 {
		if err := DB.CreateInBatches(created, 200).Error; err != nil {
			return nil, err
		}
		result.CreatedCount = len(created)
		for _, m := range created {
			result.Models = append(result.Models, m.ModelName)
		}
	}

	if err := fillEmptyModelFields(result); err != nil {
		return nil, err
	}
	RefreshPricing()
	return result, nil
}

// fillEmptyModelFields 为 models 表中已有行补全空字段。
//
// 只在字段为空时写入，不覆盖已有内容。
func fillEmptyModelFields(result *ModelCatalogAutofillResult) error {
	enabled := GetEnabledModels()
	if len(enabled) == 0 {
		return nil
	}

	var records []Model
	if err := DB.Where("model_name IN ?", enabled).Find(&records).Error; err != nil {
		return err
	}
	if len(records) == 0 {
		return nil
	}

	vendorMap, err := loadVendorMap()
	if err != nil {
		return err
	}

	now := common.GetTimestamp()
	for i := range records {
		record := &records[i]
		if record.NameRule != NameRuleExact {
			// 规则行（有 name_rule 的前缀/后缀/包含匹配）是模板，
			// 不应该按具体模型名去推断字段。
			continue
		}

		updates := map[string]any{}
		tags := BuildModelTags(record.ModelName)

		if record.Tags == "" && len(tags) > 0 {
			updates["tags"] = strings.Join(tags, ",")
		}
		if record.Description == "" {
			updates["description"] = buildCatalogDescription(record.ModelName, tags)
		}
		if record.VendorID == 0 {
			if vendorID := inferVendorID(record.ModelName, vendorMap); vendorID != 0 {
				updates["vendor_id"] = vendorID
			}
		}
		if record.Icon == "" {
			vendorID := record.VendorID
			if updated, ok := updates["vendor_id"].(int); ok {
				vendorID = updated
			}
			if icon := inferModelIcon(record.ModelName, vendorID, vendorMap); icon != "" {
				updates["icon"] = icon
			}
		}

		if len(updates) == 0 {
			continue
		}
		updates["updated_time"] = now
		if err := DB.Model(&Model{}).Where("id = ?", record.Id).Updates(updates).Error; err != nil {
			return err
		}
		result.UpdatedCount++
		result.Models = append(result.Models, record.ModelName)
	}
	return nil
}
