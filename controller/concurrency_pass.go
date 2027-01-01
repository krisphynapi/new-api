package controller

import (
	"errors"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

type ConcurrencyPassGroupOverview struct {
	Group         string                      `json:"group"`
	Desc          string                      `json:"desc"`
	Slots         int                         `json:"slots"`
	InUse         int                         `json:"in_use"`
	Available     int                         `json:"available"`
	PoolSize      int                         `json:"pool_size"`
	PoolRemaining int                         `json:"pool_remaining"`
	ActiveSince   int64                       `json:"active_since"`
	ExpiresAt     int64                       `json:"expires_at"`
	Usage         *model.ConcurrencyPassUsage `json:"usage"`
}

type ConcurrencyPassOverviewResponse struct {
	Enabled        bool                                `json:"enabled"`
	Plans          []model.SubscriptionPlan            `json:"plans"`
	ActiveSlots    int                                 `json:"active_slots"`
	InUseSlots     int                                 `json:"in_use_slots"`
	AvailableSlots int                                 `json:"available_slots"`
	ActivePasses   []model.ConcurrencyPassRecord       `json:"active_passes"`
	Passes         []model.ConcurrencyPassRecord       `json:"passes"`
	Groups         []ConcurrencyPassGroupOverview      `json:"groups"`
	Pools          []model.ConcurrencyPassPoolSnapshot `json:"pools"`
	Usage          *model.ConcurrencyPassUsage         `json:"usage"`
}

func buildConcurrencyPassPoolSnapshot(group string) model.ConcurrencyPassPoolSnapshot {
	snapshot, err := model.GetConcurrencyPassPoolSnapshot(group)
	if err != nil {
		common.SysLog(common.LogText("failed to load concurrency pass pool snapshot (group=%s): %v", group, err))
		return model.ConcurrencyPassPoolSnapshot{Group: group}
	}
	inUse, liveErr := service.GetConcurrencyPassGroupInUse(group)
	if liveErr != nil {
		common.SysLog(common.LogText("failed to query concurrency pass group in-use count (group=%s): %v", group, liveErr))
		inUse = -1
	}
	snapshot.InUseSlots = inUse
	if inUse >= 0 {
		idle := snapshot.ActiveSlots - inUse
		if idle < 0 {
			idle = 0
		}
		snapshot.IdleActiveSlots = idle
	} else {
		snapshot.IdleActiveSlots = -1
	}
	return snapshot
}

// GetConcurrencyPassOverview returns everything the dedicated day-pass page
// needs: purchasable plans, active/expired pass records, live concurrency
// slots, and real token usage aggregated from consume logs for active passes.
func GetConcurrencyPassOverview(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 {
		common.ApiErrorT(c, "请先登录")
		return
	}
	response := ConcurrencyPassOverviewResponse{
		Plans:        make([]model.SubscriptionPlan, 0),
		ActivePasses: make([]model.ConcurrencyPassRecord, 0),
		Passes:       make([]model.ConcurrencyPassRecord, 0),
		Groups:       make([]ConcurrencyPassGroupOverview, 0),
		Pools:        make([]model.ConcurrencyPassPoolSnapshot, 0),
		Usage: &model.ConcurrencyPassUsage{
			Models: make([]model.ConcurrencyPassUsageModel, 0),
		},
	}

	var plans []model.SubscriptionPlan
	if err := model.DB.Where("enabled = ? AND plan_type = ?", true, model.SubscriptionPlanTypeConcurrencyDay).
		Order("sort_order desc, id desc").Find(&plans).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	for i := range plans {
		plans[i].NormalizeDefaults()
	}
	response.Plans = plans
	response.Enabled = len(plans) > 0

	passes, err := model.GetUserConcurrencyPasses(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	response.Passes = passes
	for _, p := range passes {
		if p.Active {
			response.ActivePasses = append(response.ActivePasses, p)
		}
	}

	entitlements, err := model.GetUserConcurrencyPassEntitlements(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	groups := make([]string, 0, len(entitlements))
	for group := range entitlements {
		groups = append(groups, group)
	}
	sort.Strings(groups)

	aggregateModels := make(map[string]*model.ConcurrencyPassUsageModel)
	descByGroup := setting.GetUserUsableGroupsCopy()
	poolSeen := make(map[string]struct{})
	appendPool := func(group string) model.ConcurrencyPassPoolSnapshot {
		snapshot := buildConcurrencyPassPoolSnapshot(group)
		if _, ok := poolSeen[group]; !ok {
			poolSeen[group] = struct{}{}
			response.Pools = append(response.Pools, snapshot)
		}
		return snapshot
	}
	for _, group := range groups {
		ent := entitlements[group]
		inUse, liveErr := service.GetConcurrencyPassInUse(userId, group)
		if liveErr != nil {
			inUse = -1
			common.SysLog(common.LogText("failed to query concurrency pass in-use count (user=%d group=%s): %v", userId, group, liveErr))
		}
		available := ent.Slots
		if inUse >= 0 {
			available = ent.Slots - inUse
			if available < 0 {
				available = 0
			}
		}
		usage, err := model.GetConcurrencyPassUsage(userId, group, ent.ActiveSince)
		if err != nil {
			common.SysLog(common.LogText("failed to query concurrency pass usage (user=%d group=%s): %v", userId, group, err))
			usage = &model.ConcurrencyPassUsage{Since: ent.ActiveSince, Models: make([]model.ConcurrencyPassUsageModel, 0)}
		}
		if usage.Models == nil {
			usage.Models = make([]model.ConcurrencyPassUsageModel, 0)
		}
		desc := descByGroup[group]
		if desc == "" {
			desc = group
		}
		pool := appendPool(group)
		response.Groups = append(response.Groups, ConcurrencyPassGroupOverview{
			Group:         group,
			Desc:          desc,
			Slots:         ent.Slots,
			InUse:         inUse,
			Available:     available,
			PoolSize:      pool.PoolSize,
			PoolRemaining: pool.RemainingSlots,
			ActiveSince:   ent.ActiveSince,
			ExpiresAt:     ent.ExpiresAt,
			Usage:         usage,
		})
		response.ActiveSlots += ent.Slots
		if inUse >= 0 {
			response.InUseSlots += inUse
		}
		response.AvailableSlots += available
		if ent.ActiveSince > 0 && (response.Usage.Since == 0 || ent.ActiveSince < response.Usage.Since) {
			response.Usage.Since = ent.ActiveSince
		}
		response.Usage.PromptTokens += usage.PromptTokens
		response.Usage.CompletionTokens += usage.CompletionTokens
		response.Usage.TotalTokens += usage.TotalTokens
		response.Usage.Requests += usage.Requests
		for _, m := range usage.Models {
			existing := aggregateModels[m.ModelName]
			if existing == nil {
				copied := m
				aggregateModels[m.ModelName] = &copied
				continue
			}
			existing.PromptTokens += m.PromptTokens
			existing.CompletionTokens += m.CompletionTokens
			existing.TotalTokens += m.TotalTokens
			existing.Requests += m.Requests
		}
	}
	for i := range plans {
		group := strings.TrimSpace(plans[i].ConcurrencyGroup)
		if group != "" {
			appendPool(group)
		}
	}
	sort.Slice(response.Pools, func(i, j int) bool {
		return response.Pools[i].Group < response.Pools[j].Group
	})
	for _, m := range aggregateModels {
		response.Usage.Models = append(response.Usage.Models, *m)
	}
	sort.Slice(response.Usage.Models, func(i, j int) bool {
		return response.Usage.Models[i].TotalTokens > response.Usage.Models[j].TotalTokens
	})
	common.ApiSuccess(c, response)
}

type AdminConcurrencyPassPoolView struct {
	model.ConcurrencyPassPoolSnapshot
	Desc string `json:"desc"`
}

type AdminConcurrencyPassPoolListResponse struct {
	Pools []AdminConcurrencyPassPoolView `json:"pools"`
}

type AdminSetConcurrencyPassPoolRequest struct {
	Group    string `json:"group"`
	PoolSize int    `json:"pool_size"`
}

func GetAdminConcurrencyPassPools(c *gin.Context) {
	groups, err := model.ListConcurrencyPassPoolGroups()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	sort.Strings(groups)
	descByGroup := setting.GetUserUsableGroupsCopy()
	pools := make([]AdminConcurrencyPassPoolView, 0, len(groups))
	for _, group := range groups {
		snapshot := buildConcurrencyPassPoolSnapshot(group)
		desc := descByGroup[group]
		if desc == "" {
			desc = group
		}
		pools = append(pools, AdminConcurrencyPassPoolView{
			ConcurrencyPassPoolSnapshot: snapshot,
			Desc:                        desc,
		})
	}
	common.ApiSuccess(c, AdminConcurrencyPassPoolListResponse{Pools: pools})
}

func SetAdminConcurrencyPassPool(c *gin.Context) {
	var req AdminSetConcurrencyPassPoolRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	req.Group = strings.TrimSpace(req.Group)
	if req.Group == "" {
		common.ApiErrorMsg(c, "分组不能为空")
		return
	}
	if req.PoolSize <= 0 || req.PoolSize > 1000000 {
		common.ApiErrorMsg(c, "并发池总量必须在 1-1000000 之间")
		return
	}
	if _, ok := ratio_setting.GetGroupRatioCopy()[req.Group]; !ok {
		if !model.IsConcurrencyPassGroup(req.Group) {
			common.ApiErrorMsg(c, "分组不存在（请先在分组定价中创建）: "+req.Group)
			return
		}
	}
	if err := model.SetConcurrencyPassPool(req.Group, req.PoolSize); err != nil {
		if errors.Is(err, model.ErrConcurrencyPassPoolNotConfigured) {
			common.ApiErrorMsg(c, err.Error())
			return
		}
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, buildConcurrencyPassPoolSnapshot(req.Group))
}
