package operation_setting

import (
	"encoding/json"
	"strings"

	"github.com/QuantumNous/new-api/setting/config"
)

// DeclarationSetting 身份声明配置（spec 039）。
//
// 业务语义：本站不向中国大陆地区提供。用户需在个人资料页完成
// 「非中国大陆用户身份声明」，才能使用「需声明分组」（如各类海外模型分组）。
//
// OverseasGroupsJSON 存 JSON 数组字符串（如 `["113混合gpt","172ccmax"]`），
// 与前端 UserUsableGroups 同模式 —— 避免 config 反射层对切片类型的不确定性，
// 且管理员可在「分组定价」页可视化勾选。
type DeclarationSetting struct {
	// Enabled 身份声明机制总开关。false（默认）= 不做任何声明拦截，
	// 所有分组对全部用户正常开放；true = 「OverseasGroupsJSON」里的分组
	// 要求用户先完成「非中国大陆用户身份声明」。
	Enabled bool `json:"enabled"`
	// OverseasGroupsJSON 需身份声明的分组名列表（JSON 数组字符串）
	OverseasGroupsJSON string `json:"overseas_groups"`
}

var declarationSetting = DeclarationSetting{
	Enabled:            false,
	OverseasGroupsJSON: "[]",
}

func init() {
	// option key 前缀 declaration_setting.*（如 declaration_setting.overseas_groups）
	config.GlobalConfig.Register("declaration_setting", &declarationSetting)
}

// GetDeclarationSetting 返回当前身份声明配置。
func GetDeclarationSetting() *DeclarationSetting {
	return &declarationSetting
}

// GetOverseasGroups 解析并返回需声明的分组名列表（去空白、去重、丢弃空串）。
//
// 总开关关闭时直接返回空列表 —— 所有分组正常运作。
// 解析失败时也返回空列表 —— 配置坏掉时**不做拦截**，避免把全站用户挡在门外。
func GetOverseasGroups() []string {
	if !declarationSetting.Enabled {
		return nil
	}
	raw := strings.TrimSpace(declarationSetting.OverseasGroupsJSON)
	if raw == "" {
		return nil
	}
	var list []string
	if err := json.Unmarshal([]byte(raw), &list); err != nil {
		return nil
	}
	seen := make(map[string]struct{}, len(list))
	out := make([]string, 0, len(list))
	for _, item := range list {
		name := strings.TrimSpace(item)
		if name == "" {
			continue
		}
		if _, dup := seen[name]; dup {
			continue
		}
		seen[name] = struct{}{}
		out = append(out, name)
	}
	return out
}

// IsOverseasGroup 判断某个分组是否属于「需身份声明」分组。
func IsOverseasGroup(group string) bool {
	name := strings.TrimSpace(group)
	if name == "" {
		return false
	}
	for _, item := range GetOverseasGroups() {
		if item == name {
			return true
		}
	}
	return false
}

// SetOverseasGroupsJSON 设置需声明分组（规范化后回写 JSON）。
// 供测试与运维脚本使用；线上走 option 更新 → config 热加载。
func SetOverseasGroupsJSON(groups []string) error {
	normalized := make([]string, 0, len(groups))
	seen := make(map[string]struct{}, len(groups))
	for _, item := range groups {
		name := strings.TrimSpace(item)
		if name == "" {
			continue
		}
		if _, dup := seen[name]; dup {
			continue
		}
		seen[name] = struct{}{}
		normalized = append(normalized, name)
	}
	data, err := json.Marshal(normalized)
	if err != nil {
		return err
	}
	declarationSetting.OverseasGroupsJSON = string(data)
	return nil
}
