package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func filterPricingByUsableGroups(pricing []model.Pricing, usableGroup map[string]string) []model.Pricing {
	if len(pricing) == 0 {
		return pricing
	}
	if len(usableGroup) == 0 {
		return []model.Pricing{}
	}

	filtered := make([]model.Pricing, 0, len(pricing))
	for _, item := range pricing {
		// The pricing cache is shared by all viewers.
		groups := make([]string, 0, len(item.EnableGroup))
		for _, group := range item.EnableGroup {
			if _, ok := usableGroup[group]; ok || group == "all" {
				groups = append(groups, group)
			}
		}
		if len(groups) > 0 {
			item.EnableGroup = groups
			filtered = append(filtered, item)
		}
	}
	return filtered
}

func filterGroupCategoriesByUsableGroups(
	groupCategories ratio_setting.GroupCategorySetting,
	usableGroup map[string]string,
) ratio_setting.GroupCategorySetting {
	visibleAssignments := make(map[string]string, len(groupCategories.Assignments))
	for group, categoryID := range groupCategories.Assignments {
		if _, ok := usableGroup[group]; ok {
			visibleAssignments[group] = categoryID
		}
	}
	groupCategories.Assignments = visibleAssignments
	return groupCategories
}

func GetPricing(c *gin.Context) {
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	role := c.GetInt("role")
	userID := common.GetContextKeyInt(c, constant.ContextKeyUserId)
	usableGroup := service.GetUsableGroupsForUser(userID, userGroup, role)
	pricing := filterPricingByUsableGroups(model.GetPricing(), usableGroup)
	groupRatio := ratio_setting.GetGroupRatioCopy()
	for group := range groupRatio {
		if _, ok := usableGroup[group]; !ok {
			delete(groupRatio, group)
			continue
		}
		groupRatio[group] = model.ResolveEffectiveGroupRatio(userID, userGroup, group).Ratio
	}

	groupCategories := filterGroupCategoriesByUsableGroups(
		ratio_setting.GetGroupCategoriesCopy(),
		usableGroup,
	)

	c.JSON(200, gin.H{
		"success":          true,
		"data":             pricing,
		"vendors":          model.GetVendors(),
		"group_ratio":      groupRatio,
		"group_media_tags": ratio_setting.GetGroupMediaTagsCopy(),
		"group_categories": groupCategories,
		// spec 180：不参与模型监控的分组（前端在渲染前剔除，后端 summary 也已过滤）。
		"monitor_excluded_groups": ratio_setting.GetGroupRatioSetting().MonitorExcludedGroups,
		"usable_group":            usableGroup,
		"supported_endpoint":      model.GetSupportedEndpointMap(),
		"auto_groups":             service.GetUserAutoGroupsForRole(userGroup, role),
		"model_order":             service.BuildModelSquareOrder(pricing),
		"pricing_version":         "a42d372ccf0b5dd13ecf71203521f9d2",
	})
}

type modelSquareUsage struct {
	ModelName  string `json:"model_name"`
	Icon       string `json:"icon,omitempty"`
	VendorName string `json:"vendor_name,omitempty"`
	VendorIcon string `json:"vendor_icon,omitempty"`
	Requests   int64  `json:"requests"`
	Tokens     int64  `json:"tokens"`
}

// GetModelSquareUsage lists every model of the model square, whichever group
// can see it, with its usage for the order preview.
func GetModelSquareUsage(c *gin.Context) {
	days := c.DefaultQuery("days", "7")
	if err := operation_setting.ValidateModelSquareOption("model_square_setting.sort_days", days); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	dayCount, _ := strconv.Atoi(days)
	totals, err := service.GetModelUsageTotals(dayCount)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	usage := make(map[string]model.ModelUsageTotal, len(totals))
	for _, total := range totals {
		usage[total.ModelName] = total
	}
	pricing := model.GetPricing()
	vendors := make(map[int]model.PricingVendor)
	for _, vendor := range model.GetVendors() {
		vendors[vendor.ID] = vendor
	}
	rows := make([]modelSquareUsage, 0, len(pricing))
	for _, item := range pricing {
		vendor := vendors[item.VendorID]
		total := usage[item.ModelName]
		rows = append(rows, modelSquareUsage{
			ModelName:  item.ModelName,
			Icon:       item.Icon,
			VendorName: vendor.Name,
			VendorIcon: vendor.Icon,
			Requests:   total.Requests,
			Tokens:     total.Tokens,
		})
	}
	common.ApiSuccess(c, rows)
}

func ResetModelRatio(c *gin.Context) {
	defaultStr := ratio_setting.DefaultModelRatio2JSONString()
	err := model.UpdateOption("ModelRatio", defaultStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	err = ratio_setting.UpdateModelRatioByJSONString(defaultStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccessT(c, "Model ratios reset", nil)
}
