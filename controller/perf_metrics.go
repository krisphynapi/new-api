package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
)

func usablePerfMetricGroups(c *gin.Context) []string {
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	userID := common.GetContextKeyInt(c, constant.ContextKeyUserId)
	usableGroups := service.GetUsableGroupsForUser(userID, userGroup, c.GetInt("role"))
	// A non-nil empty list restricts the metrics query to zero groups.
	groups := make([]string, 0, len(usableGroups))
	for group := range usableGroups {
		// spec 180：管理员排除的分组不参与模型监控
		if !ratio_setting.IsGroupMonitorExcluded(group) && (group == "auto" || ratio_setting.ContainsGroupRatio(group)) {
			groups = append(groups, group)
		}
	}
	return groups
}

func GetPerfMetricsSummary(c *gin.Context) {
	getPerfMetricsSummary(c, usablePerfMetricGroups(c))
}

// GetPerfMetricsRecentUpdates 返回模型状态页最近样本的增量（游标之后的新探针）。
func GetPerfMetricsRecentUpdates(c *gin.Context) {
	samples := perfmetrics.DefaultRecentSampleProbe()
	if raw := c.Query("samples"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed <= 0 {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
		samples = parsed
	}
	var since int64
	if raw := c.Query("since"); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || parsed < 0 {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
		since = parsed
	}
	result, err := perfmetrics.QueryRecentUpdates(since, samples, usablePerfMetricGroups(c))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

func GetDashboardPerfMetricsSummary(c *gin.Context) {
	activeGroups := lo.Filter(append(lo.Keys(ratio_setting.GetGroupRatioCopy()), "auto"), func(group string, _ int) bool {
		return !ratio_setting.IsGroupMonitorExcluded(group)
	})
	getPerfMetricsSummary(c, activeGroups)
}

func getPerfMetricsSummary(c *gin.Context, groups []string) {
	if rawSamples := c.Query("samples"); rawSamples != "" {
		sampleLimit, err := strconv.Atoi(rawSamples)
		if err != nil || sampleLimit <= 0 {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
		probeCount := 0
		if rawProbe := c.Query("probe_count"); rawProbe != "" {
			parsed, err := strconv.Atoi(rawProbe)
			if err != nil || parsed <= 0 {
				common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
				return
			}
			probeCount = parsed
		}
		result, err := perfmetrics.QueryRecentSummary(sampleLimit, probeCount, groups)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{
				"success": false,
				"message": err.Error(),
			})
			return
		}
		filterSummaryEnabledModels(&result)
		c.JSON(http.StatusOK, gin.H{
			"success": true,
			"data":    result,
		})
		return
	}

	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	recentModels := c.QueryArray("recent_model")
	if len(recentModels) > perfmetrics.MaxRecentModels {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	result, err := perfmetrics.QuerySummaryAll(hours, groups, recentModels...)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	filterSummaryEnabledModels(&result)

	// spec 178：补上每个模型真实所属的分组（依据 perf_metrics 里的实际调用量），
	// 让模型监控可以按分组渲染，而不是靠渠道配置推测。
	windowStart, windowEnd := perfmetrics.QueryWindowBounds(hours)
	if groupsByModel, err := model.GetPerfMetricsGroupsByModel(windowStart, windowEnd, groups); err == nil {
		for i := range result.Models {
			if modelGroups := groupsByModel[result.Models[i].ModelName]; len(modelGroups) > 0 {
				result.Models[i].Groups = modelGroups
			}
		}
	}

	// 只要分组里有启用渠道在服务，就列出该模型（即使窗口内没有任何请求）。
	// 这些模型没有性能数据，用 no_traffic 标记，前端以「未知 / 无数据」呈现，
	// 而不是整条从监控列表里消失。
	activeGroupSet := make(map[string]struct{}, len(groups))
	for _, group := range groups {
		activeGroupSet[group] = struct{}{}
	}
	indexByName := make(map[string]int, len(result.Models))
	for i := range result.Models {
		indexByName[result.Models[i].ModelName] = i
	}
	if enabledByGroup, err := model.GetEnabledGroupModels(); err == nil {
		groupsByModel := make(map[string][]string)
		order := make([]string, 0)
		for group, models := range enabledByGroup {
			if _, ok := activeGroupSet[group]; !ok {
				continue
			}
			for _, modelName := range models {
				if _, seen := groupsByModel[modelName]; !seen {
					order = append(order, modelName)
				}
				groupsByModel[modelName] = append(groupsByModel[modelName], group)
			}
		}
		for _, modelName := range order {
			abilityGroups := groupsByModel[modelName]
			if index, ok := indexByName[modelName]; ok {
				// 已有请求的模型也可能被别的分组引用：把「分组里可用」也补齐，
				// 这样某个分组即使从未调用过该模型，也能看到它。
				result.Models[index].Groups = mergeGroups(result.Models[index].Groups, abilityGroups)
				continue
			}
			result.Models = append(result.Models, perfmetrics.ModelSummary{
				ModelName: modelName,
				Type:      perfmetrics.ClassifyModelType(modelName),
				Groups:    abilityGroups,
				NoTraffic: true,
			})
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}

// filterSummaryEnabledModels 只保留「当前确有启用渠道在服务」的模型：
// 历史 perf 数据里已下线/删除的模型不再出现在模型监控上。分组口径同步过滤。
func filterSummaryEnabledModels(result *perfmetrics.SummaryAllResult) {
	enabled := model.GetEnabledModels()
	if len(enabled) == 0 {
		return
	}
	set := make(map[string]struct{}, len(enabled))
	for _, name := range enabled {
		set[name] = struct{}{}
	}
	filtered := make([]perfmetrics.ModelSummary, 0, len(result.Models))
	for _, m := range result.Models {
		if _, ok := set[m.ModelName]; ok {
			filtered = append(filtered, m)
		}
	}
	result.Models = filtered

	groups := make([]perfmetrics.SummaryGroup, 0, len(result.Groups))
	for _, group := range result.Groups {
		members := make([]perfmetrics.GroupModelSummary, 0, len(group.Models))
		for _, member := range group.Models {
			if _, ok := set[member.ModelName]; ok {
				members = append(members, member)
			}
		}
		if len(members) == 0 {
			continue
		}
		group.Models = members
		group.ModelCount = len(members)
		groups = append(groups, group)
	}
	result.Groups = groups
}

func GetCacheHitRates(c *gin.Context) {
	result, err := model.GetCacheHitRates()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}
	allowed := ratio_setting.GetGroupRatioCopy()
	groups := map[string]*float64{}
	groupModels := map[string]map[string]*float64{}
	for group := range allowed {
		groups[group] = result.Groups[group]
		groupModels[group] = result.GroupModels[group]
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": model.CacheHitRates{Groups: groups, Models: map[string]*float64{}, GroupModels: groupModels}})
}

func GetPerfMetrics(c *gin.Context) {
	modelName := c.Query("model")
	if modelName == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "model is required",
		})
		return
	}

	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	result, err := perfmetrics.Query(perfmetrics.QueryParams{
		Model:         modelName,
		Group:         c.Query("group"),
		Hours:         hours,
		AllowedGroups: usablePerfMetricGroups(c),
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}

// mergeGroups returns base with any missing extra groups appended, preserving
// order and dropping duplicates.
func mergeGroups(base []string, extra []string) []string {
	seen := make(map[string]struct{}, len(base)+len(extra))
	merged := make([]string, 0, len(base)+len(extra))
	for _, group := range append(append([]string{}, base...), extra...) {
		if _, ok := seen[group]; ok {
			continue
		}
		seen[group] = struct{}{}
		merged = append(merged, group)
	}
	return merged
}
