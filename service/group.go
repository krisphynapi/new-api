package service

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
)

func GetUserUsableGroups(userGroup string) map[string]string {
	groupsCopy := setting.GetUserUsableGroupsCopy()
	if userGroup != "" {
		specialSettings, b := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.Get(userGroup)
		if b {
			// 处理特殊可用分组
			for specialGroup, desc := range specialSettings {
				if after, ok := strings.CutPrefix(specialGroup, "-:"); ok {
					// 移除分组
					groupToRemove := after
					delete(groupsCopy, groupToRemove)
				} else if after, ok := strings.CutPrefix(specialGroup, "+:"); ok {
					// 添加分组
					groupToAdd := after
					groupsCopy[groupToAdd] = desc
				} else {
					// 直接添加分组
					groupsCopy[specialGroup] = desc
				}
			}
		}
		// 如果userGroup不在UserUsableGroups中，返回UserUsableGroups + userGroup。
		// 描述是英文源文本，由 web 控制台翻译；管理员配置的描述原样显示。
		if _, ok := groupsCopy[userGroup]; !ok {
			groupsCopy[userGroup] = "User group"
		}
	}

	// ★ 剔除「已不存在于 GroupRatio 的分组」（spec 047 修复）。
	//
	// ## 为什么需要这一步（老板反馈的真实 bug）
	//
	// 老板反馈：模型广场（pricing 页）的分组筛选里，还残留着他早就删掉的
	// 分组（如 SVIP）。根因是两条链路叠加：
	//
	//   1. New API 的「分组」有**两份数据**：一份是 `GroupRatio`（分组倍率表，
	//      决定哪些分组真实存在、按什么倍率计费），另一份是 `UserUsableGroups`
	//      （用户可见的分组白名单，带中文描述）。管理员删除某个分组时，
	//      通常只从 `GroupRatio` 里删掉，**`UserUsableGroups` 里的残留没人清**。
	//   2. 上面那段 `if _, ok := groupsCopy[userGroup]; !ok` 逻辑，会把
	//      **用户自己所属的分组**（如 `svip`）无条件加进可用列表——即使
	//      `svip` 早已不在 `GroupRatio` 里。
	//
	// 结果：`UserUsableGroups` 的 9 个 key + 用户自身分组，全都进了前端筛选器，
	// 而其中大部分在 `GroupRatio` 里根本不存在（真实只有 9 个 key，
	// 且 users 表里实际在用的只有 default/svip/vip）。
	//
	// ## 修复策略
	//
	// 以 **`GroupRatio` 为唯一事实源**：一个分组只有在倍率表里存在，
	// 才是「真实可用」的。这样：
	//   - 管理员删分组（从 GroupRatio 删）→ 前端筛选器立即同步消失；
	//   - 不需要管理员再去手工清 `UserUsableGroups`（历史遗留垃圾自动失效）；
	//   - `auto` 分组特判放过（它是系统内置的自动选择分组，不在倍率表里，
	//     但确实可用）。
	//
	// 注意：这里只影响「展示层」（哪些分组给用户看/选），不改动计费与鉴权。
	// 万一有分组确实需要展示但不在倍率表，管理员把它加回 GroupRatio 即可。
	ratioCopy := ratio_setting.GetGroupRatioCopy()
	for name := range groupsCopy {
		if name == "auto" {
			continue // 系统内置自动分组，豁免
		}
		if _, exists := ratioCopy[name]; !exists {
			delete(groupsCopy, name)
		}
		// 并发日卡分组只对持有有效日卡的用户动态开放，不进入静态白名单。
		if model.IsConcurrencyPassGroup(name) {
			delete(groupsCopy, name)
		}
	}

	return groupsCopy
}

func GroupInUserUsableGroups(userGroup, groupName string) bool {
	_, ok := GetUserUsableGroups(userGroup)[groupName]
	return ok
}

func IsUserSelectableGroup(userGroup, groupName string) bool {
	if groupName == "" || groupName == "auto" {
		return false
	}
	return GroupInUserUsableGroups(userGroup, groupName) && ratio_setting.ContainsGroupRatio(groupName)
}

// GetUserAutoGroup 根据用户分组获取自动分组设置
func GetUserAutoGroup(userGroup string) []string {
	autoGroups := make([]string, 0)
	seen := make(map[string]struct{})
	for _, group := range setting.GetAutoGroups() {
		if !IsUserSelectableGroup(userGroup, group) {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		autoGroups = append(autoGroups, group)
	}
	return autoGroups
}

// FilterUserTokenAutoGroups applies current permissions before the current
// per-token limit. It intentionally does not fall back to the global Auto list.
func FilterUserTokenAutoGroups(userGroup string, groups []string) []string {
	maxCount := setting.GetMaxTokenAutoGroups()
	filtered := make([]string, 0, min(len(groups), maxCount))
	seen := make(map[string]struct{})
	for _, group := range groups {
		if !IsUserSelectableGroup(userGroup, group) {
			continue
		}
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		filtered = append(filtered, group)
		if len(filtered) == maxCount {
			break
		}
	}
	return filtered
}

// GetRequestAutoGroups resolves the ordered Auto groups for the current token.
// The absence of the context value means that the token inherits the complete
// global Auto list; a present (even empty) value is an explicit token snapshot.
func GetRequestAutoGroups(c *gin.Context, userGroup string) []string {
	value, ok := common.GetContextKey(c, constant.ContextKeyTokenAutoGroups)
	if !ok {
		return GetUserAutoGroup(userGroup)
	}
	groups, ok := value.([]string)
	if !ok {
		return []string{}
	}
	return FilterUserTokenAutoGroups(userGroup, groups)
}

// GetGroupsEnabledModels 按 groups 顺序获取各分组启用的模型并去重
func GetGroupsEnabledModels(groups []string) []string {
	seen := make(map[string]struct{})
	models := make([]string, 0)
	for _, group := range groups {
		for _, modelName := range model.GetGroupEnabledModels(group) {
			if _, ok := seen[modelName]; !ok {
				seen[modelName] = struct{}{}
				models = append(models, modelName)
			}
		}
	}
	return models
}

// GetUserGroupRatio 获取用户使用某个分组的倍率
// userGroup 用户分组
// group 需要获取倍率的分组
func GetUserGroupRatio(userGroup, group string) float64 {
	ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, group)
	if ok {
		return ratio
	}
	return ratio_setting.GetGroupRatio(group)
}

// GetUsableGroupsForRole 返回指定角色可用的分组。
// 管理员/root 不受 UserUsableGroups「用户可选」白名单限制，可用所有
// 真实存在于 GroupRatio 的分组（带其描述）；普通用户走原白名单逻辑。
func GetUsableGroupsForRole(userGroup string, role int) map[string]string {
	if role >= common.RoleAdminUser {
		out := make(map[string]string)
		usable := setting.GetUserUsableGroupsCopy()
		for name, ratio := range ratio_setting.GetGroupRatioCopy() {
			_ = ratio
			if model.IsConcurrencyPassGroup(name) {
				continue
			}
			desc := usable[name]
			out[name] = desc
		}
		return out
	}
	return GetUserUsableGroups(userGroup)
}

// addConcurrencyPassGroupsForUser dynamically adds day-pass groups that the
// user currently holds an active entitlement for. Base usable-group functions
// deliberately strip day-pass groups so they never leak to non-holders.
func addConcurrencyPassGroupsForUser(userId int, groups map[string]string) map[string]string {
	if groups == nil {
		return groups
	}
	if userId <= 0 {
		return groups
	}
	entitlements, err := model.GetUserConcurrencyPassEntitlements(userId)
	if err != nil {
		common.SysLog(common.LogText("failed to load concurrency pass entitlements for user %d: %v", userId, err))
		return groups
	}
	for group := range entitlements {
		if group == "" || !ratio_setting.ContainsGroupRatio(group) {
			continue
		}
		if _, exists := groups[group]; exists {
			continue
		}
		desc := setting.GetUserUsableGroupsCopy()[group]
		if desc == "" {
			desc = "Concurrency day pass"
		}
		groups[group] = desc
	}
	return groups
}

// GetUsableGroupsForUser returns role-aware usable groups plus the day-pass
// groups currently active for this user.
func GetUsableGroupsForUser(userId int, userGroup string, role int) map[string]string {
	return addConcurrencyPassGroupsForUser(userId, GetUsableGroupsForRole(userGroup, role))
}

// GroupInUserUsableGroupsForUser reports whether a user may select group,
// taking active concurrency day passes into account.
func GroupInUserUsableGroupsForUser(userId int, userGroup, groupName string) bool {
	if groupName == "" {
		return false
	}
	if _, ok := GetUserUsableGroups(userGroup)[groupName]; ok {
		return true
	}
	if !model.IsConcurrencyPassGroup(groupName) || !ratio_setting.ContainsGroupRatio(groupName) {
		return false
	}
	entitlements, err := model.GetUserConcurrencyPassEntitlements(userId)
	if err != nil {
		return false
	}
	_, ok := entitlements[groupName]
	return ok
}

// GetUserAutoGroupsForRole 同 GetUserAutoGroup，但管理员可用所有真实分组。
func GetUserAutoGroupsForRole(userGroup string, role int) []string {
	if role >= common.RoleAdminUser {
		out := make([]string, 0)
		seen := make(map[string]struct{})
		for _, group := range setting.GetAutoGroups() {
			if group == "" || group == "auto" {
				continue
			}
			if !ratio_setting.ContainsGroupRatio(group) {
				continue
			}
			if _, ok := seen[group]; ok {
				continue
			}
			seen[group] = struct{}{}
			out = append(out, group)
		}
		return out
	}
	return GetUserAutoGroup(userGroup)
}
