package controller

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func SaveGroupSettings(c *gin.Context) {
	var request struct {
		Values   map[string]string `json:"values"`
		Renames  map[string]string `json:"renames"`
		Expected string            `json:"expected_group_ratio"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiError(c, err)
		return
	}
	for key := range request.Values {
		if !middleware.CanAccessSettings(c, authz.SettingsOptionAccess(key, authz.ActionWrite)) {
			common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("Unauthorized, insufficient privileges"))
			return
		}
		switch key {
		case "GroupRatio", "TopupGroupRatio", "UserUsableGroups", "GroupGroupRatio", "AutoGroups", "MaxTokenAutoGroups", "DefaultUseAutoGroup", "group_ratio_setting.group_special_usable_group", "group_ratio_setting.group_media_tags", "group_ratio_setting.group_categories", "group_ratio_setting.monitor_excluded_groups", "declaration_setting.overseas_groups", "declaration_setting.enabled":
		default:
			common.ApiErrorMsg(c, "unsupported group setting")
			return
		}
	}
	if err := model.SaveGroupSettings(request.Values, request.Renames, request.Expected); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, request.Values)
}

func GetGroups(c *gin.Context) {
	groupNames := make([]string, 0)
	for groupName := range ratio_setting.GetGroupRatioCopy() {
		groupNames = append(groupNames, groupName)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    groupNames,
	})
}

// GetDeclaredOverseasGroups 返回「需身份声明」的分组列表（spec 047）。
//
// ## 为什么不能复用 GetUserGroups
//
// spec 039 的身份声明卡最早调用的是 `GET /api/user/self/groups`
// （走 GetUserGroups），拿到的是**用户全部可用分组**。声明确认后，
// 卡片文案是「你可以使用以下分组：」+ 这个列表 —— 于是把用户所有分组
// （十几个）全列了出来。
//
// 但老板的预期是：这里应该展示**「需声明才能用的那几个分组」**，
// 也就是他在「分组定价」页勾选的那 3 个（free / sensenova / zcode）。
// 展示「全部分组」既冗余又误导（用户以为自己多得了什么）。
//
// 所以这里专门开一个轻量接口，只返回 `declaration_setting.overseas_groups`
// 里配置的分组。同时做一步**有效性过滤**：只保留在 GroupRatio 里真实存在的，
// 避免老板删了分组后这里还残留（与 GetUserGroups 的修复同一个道理）。
//
// 权限：登录用户即可看（用户在个人资料页要看到自己声明后解锁了什么）。
func GetDeclaredOverseasGroups(c *gin.Context) {
	configured := operation_setting.GetOverseasGroups()
	ratioCopy := ratio_setting.GetGroupRatioCopy()

	out := make([]string, 0, len(configured))
	for _, name := range configured {
		if _, exists := ratioCopy[name]; exists {
			out = append(out, name)
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    out,
		// 身份声明开关关闭时，前端据此隐藏声明卡片。
		"enabled": operation_setting.GetDeclarationSetting().Enabled,
	})
}

func GetUserGroups(c *gin.Context) {
	usableGroups := make(map[string]map[string]any)
	userGroup := ""
	userId := c.GetInt("id")
	declared := false
	// /api/user/groups is public, so anonymous requests have no user id and use the public groups
	if userId > 0 {
		userGroup, _ = model.GetUserGroup(userId, false)
		// spec 039：未完成「非中国大陆用户身份声明」的用户，看不到需声明分组。
		// 这只是 UI 层收敛；真正的硬拦截在鉴权中间件（middleware/auth.go），
		// 防止用户绕过界面直接指定分组名调用 API。
		if userCache, err := model.GetUserCache(userId); err == nil && userCache != nil {
			declared = userCache.DeclarationAcceptedAt > 0
		}
	}
	userUsableGroups := service.GetUsableGroupsForUser(userId, userGroup, c.GetInt("role"))
	for groupName, _ := range ratio_setting.GetGroupRatioCopy() {
		// UserUsableGroups contains the groups that the user can use
		if desc, ok := userUsableGroups[groupName]; ok {
			if !declared && operation_setting.IsOverseasGroup(groupName) {
				continue
			}
			usableGroups[groupName] = map[string]any{
				"ratio": model.ResolveEffectiveGroupRatio(userId, userGroup, groupName).Ratio,
				"desc":  desc,
			}
		}
	}
	if _, ok := userUsableGroups["auto"]; ok {
		usableGroups["auto"] = map[string]any{
			"ratio": "auto",
			"desc":  setting.GetUsableGroupDescription("auto"),
		}
	}
	visibleUsableGroups := make(map[string]string, len(usableGroups))
	for group := range usableGroups {
		visibleUsableGroups[group] = group
	}
	groupCategories := filterGroupCategoriesByUsableGroups(
		ratio_setting.GetGroupCategoriesCopy(),
		visibleUsableGroups,
	)

	c.JSON(http.StatusOK, gin.H{
		"success":          true,
		"message":          "",
		"data":             usableGroups,
		"group_categories": groupCategories,
	})
}
