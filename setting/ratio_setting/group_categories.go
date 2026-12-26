package ratio_setting

import (
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
)

// GroupCategory is one user-facing classification bucket shown in the model
// square group filter (for example "OpenAI" or "混合国模"). Categories are
// business-line metadata for groups; they are unrelated to model vendors.
type GroupCategory struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Icon string `json:"icon,omitempty"`
}

// GroupCategorySetting stores the ordered category list and a single-category
// assignment per group. Unassigned groups fall back to a virtual "Uncategorized"
// bucket on the client, so it is never stored here.
type GroupCategorySetting struct {
	Categories  []GroupCategory   `json:"categories"`
	Assignments map[string]string `json:"assignments"`
}

const maxGroupCategories = 64

var groupCategoryIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,47}$`)

var defaultGroupCategories = []GroupCategory{
	{ID: "openai", Name: "OpenAI", Icon: "OpenAI"},
	{ID: "anthropic", Name: "Anthropic / Claude", Icon: "Claude.Color"},
	{ID: "gemini", Name: "Google Gemini", Icon: "Gemini.Color"},
	{ID: "xai", Name: "xAI Grok", Icon: "Grok"},
	{ID: "deepseek", Name: "DeepSeek", Icon: "DeepSeek.Color"},
	{ID: "kimi", Name: "Kimi", Icon: "Kimi.Color"},
	{ID: "cn-mixed", Name: "混合国模"},
	{ID: "media", Name: "图片 / 视频"},
	{ID: "general", Name: "综合 / 福利"},
}

func defaultGroupCategorySetting() GroupCategorySetting {
	categories := make([]GroupCategory, len(defaultGroupCategories))
	copy(categories, defaultGroupCategories)
	return GroupCategorySetting{
		Categories:  categories,
		Assignments: map[string]string{},
	}
}

// GetGroupCategoriesCopy returns a deep copy of the effective configuration.
func GetGroupCategoriesCopy() GroupCategorySetting {
	setting := GetGroupRatioSetting()
	raw := strings.TrimSpace(setting.GroupCategories)
	if raw == "" {
		return defaultGroupCategorySetting()
	}
	parsed, err := ParseGroupCategoriesJSON(raw)
	if err != nil {
		return defaultGroupCategorySetting()
	}
	return parsed
}

// GroupCategories2JSONString serializes the effective configuration.
func GroupCategories2JSONString() string {
	return mustMarshal(GetGroupCategoriesCopy())
}

// ParseGroupCategoriesJSON parses and validates the JSON option value. Empty
// input yields the built-in default categories.
func ParseGroupCategoriesJSON(jsonStr string) (GroupCategorySetting, error) {
	if strings.TrimSpace(jsonStr) == "" {
		return defaultGroupCategorySetting(), nil
	}
	var raw GroupCategorySetting
	if err := common.UnmarshalJsonStr(jsonStr, &raw); err != nil {
		return GroupCategorySetting{}, errors.New("分组分类配置必须是包含 categories 与 assignments 的 JSON 对象")
	}
	return NormalizeGroupCategorySetting(raw)
}

// NormalizeGroupCategorySetting trims values, validates references and returns
// a normalized deep copy.
func NormalizeGroupCategorySetting(raw GroupCategorySetting) (GroupCategorySetting, error) {
	if len(raw.Categories) > maxGroupCategories {
		return GroupCategorySetting{}, fmt.Errorf("分组分类数量不能超过 %d 个", maxGroupCategories)
	}
	normalized := GroupCategorySetting{
		Categories:  make([]GroupCategory, 0, len(raw.Categories)),
		Assignments: make(map[string]string),
	}
	seenIDs := make(map[string]bool, len(raw.Categories))
	seenNames := make(map[string]bool, len(raw.Categories))
	for _, item := range raw.Categories {
		id := strings.TrimSpace(item.ID)
		name := strings.TrimSpace(item.Name)
		icon := strings.TrimSpace(item.Icon)
		if id == "" {
			return GroupCategorySetting{}, errors.New("分组分类 ID 不能为空")
		}
		if !groupCategoryIDPattern.MatchString(id) {
			return GroupCategorySetting{}, fmt.Errorf("分组分类 ID %q 只能包含小写字母、数字、- 和 _，且需以字母或数字开头", id)
		}
		if seenIDs[id] {
			return GroupCategorySetting{}, fmt.Errorf("分组分类 ID 重复：%s", id)
		}
		if name == "" {
			return GroupCategorySetting{}, errors.New("分组分类名称不能为空")
		}
		if utf8.RuneCountInString(name) > 40 {
			return GroupCategorySetting{}, fmt.Errorf("分组分类名称过长：%s", name)
		}
		nameKey := strings.ToLower(name)
		if seenNames[nameKey] {
			return GroupCategorySetting{}, fmt.Errorf("分组分类名称重复：%s", name)
		}
		if len(icon) > 128 {
			return GroupCategorySetting{}, fmt.Errorf("分组分类图标名称过长：%s", name)
		}
		seenIDs[id] = true
		seenNames[nameKey] = true
		normalized.Categories = append(normalized.Categories, GroupCategory{ID: id, Name: name, Icon: icon})
	}

	groupNames := make([]string, 0, len(raw.Assignments))
	for group := range raw.Assignments {
		groupNames = append(groupNames, group)
	}
	sort.Strings(groupNames)
	for _, rawGroup := range groupNames {
		group := strings.TrimSpace(rawGroup)
		if group == "" {
			return GroupCategorySetting{}, errors.New("分组名不能为空")
		}
		if utf8.RuneCountInString(group) > 64 {
			return GroupCategorySetting{}, fmt.Errorf("分组名过长：%s", group)
		}
		categoryID := strings.TrimSpace(raw.Assignments[rawGroup])
		if categoryID == "" {
			continue
		}
		if !seenIDs[categoryID] {
			return GroupCategorySetting{}, fmt.Errorf("分组 %s 引用了不存在的分类：%s", group, categoryID)
		}
		normalized.Assignments[group] = categoryID
	}
	return normalized, nil
}

// CheckGroupCategoriesJSON validates JSON without mutating current state.
func CheckGroupCategoriesJSON(jsonStr string) error {
	_, err := ParseGroupCategoriesJSON(jsonStr)
	return err
}
