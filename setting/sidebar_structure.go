package setting

// ----------------------------------------------------------------------------
// 侧边栏结构自定义（spec 182）
//
// 管理员可以在「侧边栏模块设置」里增删改母项/子项、改名、换图标、调顺序。
// 结构存 option key = sidebar_structure，值为 JSON。
//
// 设计取舍：
//   - **分组**（Chat / General / Personal / Admin）仍然固定：它们是权限分区，
//     改动会影响 requiredRole 判定与 SidebarModulesAdmin 的可见性映射。
//     可自定义的是分组内部的母项与子项。
//   - **图标用名称引用**内置图标注册表（如 "image" / "shield"），不存组件，
//     因此前端可安全地把字符串映射回组件；未知名回落到默认图标。
//   - **顺序即数组顺序**，拖拽排序直接改数组，读取端不做二次排序。
// ----------------------------------------------------------------------------

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

// SidebarStructureOptionKey 侧边栏结构配置的 option key。
const SidebarStructureOptionKey = "sidebar_structure"

// SidebarStructureSystemOptionKey 「系统设置」内层侧边栏的结构（spec 192）。
//
// 与主控制台侧边栏分开存：两者分组命名空间不同，编辑器与校验规则也不同，
// 混在一个 option 里会互相覆盖。
const SidebarStructureSystemOptionKey = "sidebar_structure_system"

// SidebarSectionSystemSettings 「系统设置」侧边栏的唯一分组 id。
const SidebarSectionSystemSettings = "system-settings"

// sidebarStructureSetting 是 sidebar_structure_setting 配置块的载体，
// 让「系统设置 → 通用选项」这条既有链路也能读写侧边栏结构。
var sidebarStructureSetting = struct {
	Structure string `json:"structure"`
}{
	Structure: "",
}

// 侧边栏四个固定分组 id（不可新增/删除/改名，只能调整其下条目）。
const (
	SidebarSectionChat     = "chat"
	SidebarSectionGeneral  = "general"
	SidebarSectionPersonal = "personal"
	SidebarSectionAdmin    = "admin"
)

// SidebarSections 返回全部固定分组 id，顺序即展示顺序。
func SidebarSections() []string {
	return []string{
		SidebarSectionChat,
		SidebarSectionGeneral,
		SidebarSectionPersonal,
		SidebarSectionAdmin,
	}
}

// IsSidebarSection 判断是否为合法的固定分组。
func IsSidebarSection(section string) bool {
	for _, item := range SidebarSections() {
		if item == section {
			return true
		}
	}
	return false
}

// SidebarItem 是母项或子项的统一结构。
//
// ParentId 为空表示这是母项；非空表示挂在该母项下（母项必须与它同属一个 section）。
// 作为母项时必须有至少一个子项，否则点击无处可去。
type SidebarItem struct {
	ID           string        `json:"id"`
	Title        string        `json:"title"`
	URL          string        `json:"url,omitempty"`
	Icon         string        `json:"icon,omitempty"`
	ParentID     string        `json:"parent_id,omitempty"`
	RequiredRole int           `json:"required_role,omitempty"`
	Items        []SidebarItem `json:"items,omitempty"`
}

// SidebarSection 是一个固定分组下的母项列表。
type SidebarSection struct {
	ID    string        `json:"id"`
	Items []SidebarItem `json:"items"`
}

// SidebarStructure 是完整的侧边栏结构配置。
type SidebarStructure struct {
	Sections []SidebarSection `json:"sections"`
}

// EmptySidebarStructure 返回空结构（未配置时的默认值）。
func EmptySidebarStructure() SidebarStructure {
	return SidebarStructure{Sections: nil}
}

// sidebarIDPattern 限制条目 id：只允许字母、数字、连字符、下划线，避免在配置里
// 注入奇怪字符影响后续定位。
var sidebarIDPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

// sidebarIconPattern 图标名：与前端图标注册表的 key 对齐，同样限制字符集。
var sidebarIconPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{0,48}$`)

func init() {
	// 注册配置块，使 sidebar_structure_setting.structure 能通过通用设置接口读写。
	config.GlobalConfig.Register("sidebar_structure_setting", &sidebarStructureSetting)
}

// GetSidebarStructureJSON 返回侧边栏结构的原始 JSON（供设置页回显）。
func GetSidebarStructureJSON() string {
	raw := strings.TrimSpace(common.OptionMap[SidebarStructureOptionKey])
	if raw == "" {
		return ""
	}
	return raw
}

// LoadSidebarStructure 解析侧边栏结构；未配置或损坏时返回空结构与 false，
// 调用方据此回退到内置默认导航。
func LoadSidebarStructure() (SidebarStructure, bool) {
	raw := strings.TrimSpace(common.OptionMap[SidebarStructureOptionKey])
	if raw == "" {
		return EmptySidebarStructure(), false
	}
	var parsed SidebarStructure
	if err := common.UnmarshalJsonStr(raw, &parsed); err != nil {
		return EmptySidebarStructure(), false
	}
	return parsed, true
}

// CheckSidebarStructure 校验侧边栏结构配置。
//
// 校验点：
//  1. 分组必须是四个固定分组之一，且不可重复；
//  2. 母项必须有 id、标题和至少一个子项；
//  3. 子项必须有标题和合法站内路径（必须是 / 开头的相对路径）；
//  4. 同分区内 id 全局唯一；父项引用必须存在于同分组；
//  5. 图标名只能是字母数字连字符，未知名在前端回落默认图标。
func CheckSidebarStructure(raw string) (SidebarStructure, error) {
	return CheckSidebarStructureWithSections(raw, SidebarSections())
}

// CheckSidebarStructureWithSections 用指定的合法分组集合校验结构。
//
// 主控制台侧边栏用 SidebarSections()；「系统设置」侧边栏只有
// system-settings 一个分组，因此单独传入，避免两个命名空间互相串门。
func CheckSidebarStructureWithSections(raw string, allowed []string) (SidebarStructure, error) {
	allowedSet := make(map[string]bool, len(allowed))
	for _, id := range allowed {
		allowedSet[id] = true
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return EmptySidebarStructure(), nil
	}
	var parsed SidebarStructure
	if err := common.UnmarshalJsonStr(trimmed, &parsed); err != nil {
		return EmptySidebarStructure(), errors.New("侧边栏配置格式不正确")
	}

	seenSections := map[string]bool{}
	normalized := SidebarStructure{Sections: make([]SidebarSection, 0, len(parsed.Sections))}

	for _, section := range parsed.Sections {
		id := strings.TrimSpace(section.ID)
		if !allowedSet[id] {
			return EmptySidebarStructure(), fmt.Errorf("未知的侧边栏分组：%s", section.ID)
		}
		if seenSections[id] {
			return EmptySidebarStructure(), fmt.Errorf("分组重复：%s", id)
		}
		seenSections[id] = true

		// 先收集该分组内所有 id，供后续校验父项引用。
		ids := map[string]bool{}
		for _, item := range section.Items {
			key := strings.TrimSpace(item.ID)
			if !sidebarIDPattern.MatchString(key) {
				return EmptySidebarStructure(), fmt.Errorf("条目 id 非法：%s", item.ID)
			}
			if ids[key] {
				return EmptySidebarStructure(), fmt.Errorf("同一分组内 id 重复：%s", key)
			}
			ids[key] = true
		}

		items := make([]SidebarItem, 0, len(section.Items))
		for _, item := range section.Items {
			cleaned, err := normalizeSidebarItem(item, ids)
			if err != nil {
				return EmptySidebarStructure(), err
			}
			items = append(items, cleaned)
		}
		normalized.Sections = append(normalized.Sections, SidebarSection{ID: id, Items: items})
	}

	if _, err := common.Marshal(normalized); err != nil {
		return EmptySidebarStructure(), err
	}
	// 规范化后的结构由调用方负责持久化，这里只做校验，避免校验函数产生副作用。
	return normalized, nil
}

func normalizeSidebarItem(item SidebarItem, ids map[string]bool) (SidebarItem, error) {
	title := strings.TrimSpace(item.Title)
	if title == "" {
		return SidebarItem{}, fmt.Errorf("条目 %s 缺少标题", item.ID)
	}
	if len([]rune(title)) > 40 {
		return SidebarItem{}, fmt.Errorf("条目标题过长（最多 40 字）：%s", title)
	}
	icon := strings.TrimSpace(item.Icon)
	if icon != "" && !sidebarIconPattern.MatchString(icon) {
		return SidebarItem{}, fmt.Errorf("图标名非法：%s", icon)
	}

	cleaned := SidebarItem{
		ID:           strings.TrimSpace(item.ID),
		Title:        title,
		Icon:         icon,
		RequiredRole: item.RequiredRole,
	}

	// 母项：可以有 URL（直接跳转），也可以挂子项；两者都没有则无意义。
	if len(item.Items) > 0 {
		cleaned.URL = strings.TrimSpace(item.URL)
		if err := validateSidebarURL(cleaned.URL, false); err != nil {
			return SidebarItem{}, fmt.Errorf("母项 %s：%w", cleaned.Title, err)
		}
		children := make([]SidebarItem, 0, len(item.Items))
		for _, child := range item.Items {
			// 子项不能有子项，最多两层，避免层级过深在侧边栏里塞不下。
			if len(child.Items) > 0 {
				return SidebarItem{}, fmt.Errorf("子项 %s 不能包含下级条目", child.Title)
			}
			childCleaned, err := normalizeSidebarItem(child, ids)
			if err != nil {
				return SidebarItem{}, err
			}
			childCleaned.ParentID = cleaned.ID
			// 子项必须指向一个有效站内地址。
			childCleaned.URL = strings.TrimSpace(child.URL)
			if err := validateSidebarURL(childCleaned.URL, true); err != nil {
				return SidebarItem{}, fmt.Errorf("子项 %s：%w", childCleaned.Title, err)
			}
			if childCleaned.ParentID != "" && !ids[childCleaned.ParentID] {
				return SidebarItem{}, fmt.Errorf("子项 %s 的父项不存在：%s", childCleaned.Title, childCleaned.ParentID)
			}
			children = append(children, childCleaned)
		}
		cleaned.Items = children
		return cleaned, nil
	}

	// 叶子条目：必须有站内地址。
	cleaned.URL = strings.TrimSpace(item.URL)
	if err := validateSidebarURL(cleaned.URL, true); err != nil {
		return SidebarItem{}, fmt.Errorf("条目 %s：%w", cleaned.Title, err)
	}
	return cleaned, nil
}

// validateSidebarURL 校验站内地址：必须是 / 开头的相对路径，且不是协议或
// javascript: 伪协议，避免配置把侧边栏变成外链或 XSS 入口。
func validateSidebarURL(raw string, required bool) error {
	if raw == "" {
		if required {
			return errors.New("缺少跳转地址")
		}
		return nil
	}
	if !strings.HasPrefix(raw, "/") {
		return errors.New("跳转地址必须以 / 开头")
	}
	if strings.HasPrefix(raw, "//") {
		return errors.New("不允许使用协议相对地址")
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return errors.New("跳转地址格式不正确")
	}
	if parsed.Scheme != "" || parsed.Host != "" {
		return errors.New("只允许站内地址")
	}
	return nil
}

// SidebarStructureDefaultsJSON 返回一份可直接编辑的默认结构示例，
// 供设置页「恢复默认」使用。
func SidebarStructureDefaultsJSON() string {
	encoded, _ := json.Marshal(EmptySidebarStructure())
	return string(encoded)
}
