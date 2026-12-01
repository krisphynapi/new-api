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
	"errors"
	"strings"
	"time"
)

// 注入中心：请求级参数映射规则 + 运营内置提示词预设。

// ── 参数映射 ──

// 参数映射的四种操作。
const (
	// WildMonkeyRuleSet 把路径处的值设为 Value（Value 是合法 JSON 就按 JSON 存）
	WildMonkeyRuleSet = "set"
	// WildMonkeyRuleDelete 删除路径处的字段 / 数组元素
	WildMonkeyRuleDelete = "delete"
	// WildMonkeyRuleAppend 在路径处追加：字符串拼接、数组追加、对象合并
	WildMonkeyRuleAppend = "append"
	// WildMonkeyRuleTrimReplace 对路径处的字符串做查找替换，Value 形如「旧=>新」
	WildMonkeyRuleTrimReplace = "trim_replace"
)

// WildMonkeyRuleOps 全部合法操作。
var WildMonkeyRuleOps = []string{
	WildMonkeyRuleSet,
	WildMonkeyRuleDelete,
	WildMonkeyRuleAppend,
	WildMonkeyRuleTrimReplace,
}

// IsValidWildMonkeyRuleOp 判断操作名是否合法。
func IsValidWildMonkeyRuleOp(op string) bool {
	for _, o := range WildMonkeyRuleOps {
		if o == op {
			return true
		}
	}
	return false
}

// WildMonkeyRule 一条参数映射规则。
//
// 规则作用在**整个请求体 JSON** 上（不是只认 messages），路径语法：
//
//	messages[0].content        取某个字段
//	messages[*].content        命中数组全部元素
//	temperature                顶层字段
//
// 多条规则按 Sort 从小到大顺序执行，形成一条执行链 —— 后一条看到的是
// 前一条改完的结果。
type WildMonkeyRule struct {
	Id        int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId    int    `json:"user_id" gorm:"index:idx_wm_rule_user,priority:1;not null"`
	ChannelId int    `json:"channel_id" gorm:"index:idx_wm_rule_user,priority:2;not null"`
	Sort      int    `json:"sort" gorm:"default:0"`
	Path      string `json:"path" gorm:"type:varchar(512)"`
	Op        string `json:"op" gorm:"type:varchar(24)"`
	Value     string `json:"value" gorm:"type:text"`
	Enabled   bool   `json:"enabled" gorm:"default:true"`
	CreatedAt int64  `json:"created_at" gorm:"bigint"`
	UpdatedAt int64  `json:"updated_at" gorm:"bigint;default:0"`
}

// CountWildMonkeyRules 返回某渠道下已配置的规则条数（用于上限校验）。
func CountWildMonkeyRules(userId, channelId int) (int64, error) {
	var n int64
	err := DB.Model(&WildMonkeyRule{}).
		Where("user_id = ? AND channel_id = ?", userId, channelId).
		Count(&n).Error
	return n, err
}

// ListWildMonkeyRules 列出某渠道的全部规则，按执行顺序。
func ListWildMonkeyRules(userId, channelId int) ([]*WildMonkeyRule, error) {
	list := make([]*WildMonkeyRule, 0)
	err := DB.Where("user_id = ? AND channel_id = ?", userId, channelId).
		Order("sort asc, id asc").Find(&list).Error
	return list, err
}

// ListEnabledWildMonkeyRules 列出某渠道启用中的规则（代理转发时调用）。
func ListEnabledWildMonkeyRules(userId, channelId int) ([]*WildMonkeyRule, error) {
	list := make([]*WildMonkeyRule, 0)
	err := DB.Where("user_id = ? AND channel_id = ? AND enabled = ?", userId, channelId, true).
		Order("sort asc, id asc").Find(&list).Error
	return list, err
}

// CreateWildMonkeyRule 新建一条规则。
func CreateWildMonkeyRule(rule *WildMonkeyRule) error {
	rule.CreatedAt = time.Now().Unix()
	return DB.Create(rule).Error
}

// UpdateWildMonkeyRule 修改规则（channel_id 由调用方校验归属）。
func UpdateWildMonkeyRule(userId, channelId int, rule *WildMonkeyRule) error {
	rule.UpdatedAt = time.Now().Unix()
	updates := map[string]any{
		"sort":             rule.Sort,
		"path":             rule.Path,
		"op":               rule.Op,
		"value":            rule.Value,
		"enabled":          rule.Enabled,
		"updated_at":       rule.UpdatedAt,
	}
	return DB.Model(&WildMonkeyRule{}).
		Where("id = ? AND user_id = ? AND channel_id = ?", rule.Id, userId, channelId).
		Updates(updates).Error
}

// DeleteWildMonkeyRule 删除一条规则。
func DeleteWildMonkeyRule(userId, channelId, ruleId int) error {
	return DB.Where("id = ? AND user_id = ? AND channel_id = ?", ruleId, userId, channelId).
		Delete(&WildMonkeyRule{}).Error
}

// WildMonkeyMaxRulesPerChannel 每个渠道允许的最大规则条数。
// 规则是执行链，条数太多会让用户自己都记不清谁先谁后，50 条足够。
const WildMonkeyMaxRulesPerChannel = 50

// ErrWildMonkeyRuleCap 规则数量超限。
var ErrWildMonkeyRuleCap = errors.New("参数映射规则已达上限")

// ── 内置提示词（运营配置，所有用户单选） ──

// WildMonkeyPreset 运营看板维护的一条内置提示词。
//
// 语义是「替代」而不是「叠加」：用户在渠道上选了某条预设，就用它的内容
// 作为注入词，不再叠加用户自己写的 InjectPrompt。内置提示词是运营调好的
// 成品，堆两份只会互相打架。
type WildMonkeyPreset struct {
	Id      int    `json:"id" gorm:"primaryKey;autoIncrement"`
	Name    string `json:"name" gorm:"type:varchar(128)"`
	Summary string `json:"summary" gorm:"type:varchar(512)"`
	Prompt  string `json:"prompt" gorm:"type:text"`
	Sort    int    `json:"sort" gorm:"default:0"`
	Enabled bool   `json:"enabled" gorm:"default:true"`
	// CreatedBy 记录是哪位运营加的，便于追溯
	CreatedBy int   `json:"created_by" gorm:"default:0"`
	CreatedAt int64 `json:"created_at" gorm:"bigint"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;default:0"`
}

// ListWildMonkeyPresets 列出全部预设（运营看板用，含停用的）。
func ListWildMonkeyPresets() ([]*WildMonkeyPreset, error) {
	list := make([]*WildMonkeyPreset, 0)
	err := DB.Order("sort asc, id asc").Find(&list).Error
	return list, err
}

// ListEnabledWildMonkeyPresets 列出启用中的预设（用户端选择用）。
func ListEnabledWildMonkeyPresets() ([]*WildMonkeyPreset, error) {
	list := make([]*WildMonkeyPreset, 0)
	err := DB.Where("enabled = ?", true).Order("sort asc, id asc").Find(&list).Error
	return list, err
}

// GetWildMonkeyPreset 按 id 取一条预设。
func GetWildMonkeyPreset(id int) (*WildMonkeyPreset, error) {
	var p WildMonkeyPreset
	if err := DB.Where("id = ?", id).First(&p).Error; err != nil {
		return nil, err
	}
	return &p, nil
}

// CreateWildMonkeyPreset 新建预设。
func CreateWildMonkeyPreset(p *WildMonkeyPreset) error {
	p.CreatedAt = time.Now().Unix()
	if strings.TrimSpace(p.Name) == "" {
		return errors.New("预设名称不能为空")
	}
	if strings.TrimSpace(p.Prompt) == "" {
		return errors.New("预设提示词不能为空")
	}
	return DB.Create(p).Error
}

// UpdateWildMonkeyPreset 修改预设。
func UpdateWildMonkeyPreset(p *WildMonkeyPreset) error {
	if strings.TrimSpace(p.Name) == "" {
		return errors.New("预设名称不能为空")
	}
	if strings.TrimSpace(p.Prompt) == "" {
		return errors.New("预设提示词不能为空")
	}
	p.UpdatedAt = time.Now().Unix()
	return DB.Model(&WildMonkeyPreset{}).Where("id = ?", p.Id).Updates(map[string]any{
		"name":       p.Name,
		"summary":    p.Summary,
		"prompt":     p.Prompt,
		"sort":       p.Sort,
		"enabled":    p.Enabled,
		"updated_at": p.UpdatedAt,
	}).Error
}

// DeleteWildMonkeyPreset 删除预设。
//
// 同时把引用了它的渠道解绑 —— 否则渠道会指向一条不存在的预设，
// 用户下次调用时注入词会静默变空。
func DeleteWildMonkeyPreset(id int) error {
	if err := DB.Where("id = ?", id).Delete(&WildMonkeyPreset{}).Error; err != nil {
		return err
	}
	return DB.Model(&WildMonkeyChannel{}).Where("preset_id = ?", id).
		Update("preset_id", 0).Error
}
