package model

import (
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
)

// ConcurrencyPassEntitlement describes the aggregated concurrency-day-pass
// entitlement a user holds for one dedicated group. Multiple overlapping passes
// for the same group add their slots and stay valid until the latest EndTime.
type ConcurrencyPassEntitlement struct {
	Group       string `json:"group"`
	Slots       int    `json:"slots"`
	ActiveSince int64  `json:"active_since"`
	ExpiresAt   int64  `json:"expires_at"`
	PassIds     []int  `json:"pass_ids"`
}

// ConcurrencyPassRecord is one purchased day-pass subscription row enriched with
// plan metadata for the dedicated day-pass page.
type ConcurrencyPassRecord struct {
	Id           int    `json:"id"`
	PlanId       int    `json:"plan_id"`
	PlanTitle    string `json:"plan_title"`
	PlanSubtitle string `json:"plan_subtitle"`
	Group        string `json:"group"`
	Slots        int    `json:"slots"`
	StartTime    int64  `json:"start_time"`
	EndTime      int64  `json:"end_time"`
	Status       string `json:"status"`
	Source       string `json:"source"`
	Active       bool   `json:"active"`
}

type ConcurrencyPassUsageModel struct {
	ModelName        string `json:"model_name"`
	PromptTokens     int64  `json:"prompt_tokens"`
	CompletionTokens int64  `json:"completion_tokens"`
	TotalTokens      int64  `json:"total_tokens"`
	Requests         int64  `json:"requests"`
}

type ConcurrencyPassUsage struct {
	Since            int64                       `json:"since"`
	PromptTokens     int64                       `json:"prompt_tokens"`
	CompletionTokens int64                       `json:"completion_tokens"`
	TotalTokens      int64                       `json:"total_tokens"`
	Requests         int64                       `json:"requests"`
	Models           []ConcurrencyPassUsageModel `json:"models"`
}

var (
	concurrencyPassGroupMu     sync.RWMutex
	concurrencyPassGroupCache  map[string]struct{}
	concurrencyPassGroupExpiry time.Time
)

// InvalidateConcurrencyPassGroupCache clears the short-lived dedicated-group
// lookup so plan changes take effect immediately on this node.
func InvalidateConcurrencyPassGroupCache() {
	concurrencyPassGroupMu.Lock()
	concurrencyPassGroupCache = nil
	concurrencyPassGroupExpiry = time.Time{}
	concurrencyPassGroupMu.Unlock()
}

func loadConcurrencyPassGroups() map[string]struct{} {
	if DB == nil {
		return map[string]struct{}{}
	}
	var groups []string
	if err := DB.Model(&SubscriptionPlan{}).
		Where("plan_type = ? AND concurrency_group <> ''", SubscriptionPlanTypeConcurrencyDay).
		Distinct().Pluck("concurrency_group", &groups).Error; err != nil {
		return map[string]struct{}{}
	}
	set := make(map[string]struct{}, len(groups))
	for _, g := range groups {
		g = strings.TrimSpace(g)
		if g != "" {
			set[g] = struct{}{}
		}
	}
	return set
}

// GetConcurrencyPassGroups returns all groups that are reserved for concurrency day passes.
// The lookup is cached for a short moment to keep the relay hot path cheap.
func GetConcurrencyPassGroups() map[string]struct{} {
	now := time.Now()
	concurrencyPassGroupMu.RLock()
	if concurrencyPassGroupCache != nil && now.Before(concurrencyPassGroupExpiry) {
		cached := concurrencyPassGroupCache
		concurrencyPassGroupMu.RUnlock()
		return cached
	}
	concurrencyPassGroupMu.RUnlock()

	set := loadConcurrencyPassGroups()
	concurrencyPassGroupMu.Lock()
	concurrencyPassGroupCache = set
	concurrencyPassGroupExpiry = time.Now().Add(2 * time.Second)
	concurrencyPassGroupMu.Unlock()
	return set
}

// IsConcurrencyPassGroup reports whether group is a dedicated concurrency day-pass group.
func IsConcurrencyPassGroup(group string) bool {
	group = strings.TrimSpace(group)
	if group == "" {
		return false
	}
	_, ok := GetConcurrencyPassGroups()[group]
	return ok
}

// GetUserConcurrencyPassEntitlements aggregates all currently active day-pass
// entitlements for a user by group.
func GetUserConcurrencyPassEntitlements(userId int) (map[string]ConcurrencyPassEntitlement, error) {
	result := make(map[string]ConcurrencyPassEntitlement)
	if userId <= 0 {
		return result, nil
	}
	subs, err := getActiveUserSubscriptionsCached(userId)
	if err != nil {
		return nil, err
	}
	now := GetDBTimestamp()
	for i := range subs {
		sub := &subs[i]
		// Cached active subscriptions may have expired since they were loaded;
		// enforce exact expiry here so an expired day pass never leaks a slot.
		if sub.StartTime > now || sub.EndTime <= now {
			continue
		}
		plan, err := GetSubscriptionPlanById(sub.PlanId)
		if err != nil || plan == nil || !plan.IsConcurrencyDayPass() {
			continue
		}
		group := strings.TrimSpace(plan.ConcurrencyGroup)
		if group == "" || sub.ConcurrencySlots <= 0 {
			continue
		}
		ent := result[group]
		if ent.ActiveSince == 0 || sub.StartTime < ent.ActiveSince {
			ent.ActiveSince = sub.StartTime
		}
		if sub.EndTime > ent.ExpiresAt {
			ent.ExpiresAt = sub.EndTime
		}
		ent.Group = group
		ent.Slots += sub.ConcurrencySlots
		ent.PassIds = append(ent.PassIds, sub.Id)
		result[group] = ent
	}
	return result, nil
}

// GetUserConcurrencyPasses returns the user's day-pass purchase history (current and expired).
func GetUserConcurrencyPasses(userId int) ([]ConcurrencyPassRecord, error) {
	records := make([]ConcurrencyPassRecord, 0)
	if userId <= 0 {
		return records, nil
	}
	var subs []UserSubscription
	planIDs := DB.Model(&SubscriptionPlan{}).
		Select("id").
		Where("plan_type = ? AND concurrency_group <> ''", SubscriptionPlanTypeConcurrencyDay)
	if err := DB.Where("user_id = ? AND plan_id IN (?)", userId, planIDs).
		Order("end_time DESC, id DESC").
		Limit(100).
		Find(&subs).Error; err != nil {
		return nil, err
	}
	now := GetDBTimestamp()
	for i := range subs {
		sub := &subs[i]
		plan, err := GetSubscriptionPlanById(sub.PlanId)
		if err != nil || plan == nil || !plan.IsConcurrencyDayPass() {
			continue
		}
		group := strings.TrimSpace(plan.ConcurrencyGroup)
		if group == "" {
			continue
		}
		status := sub.Status
		active := sub.Status == "active" && sub.EndTime > now
		if sub.Status == "active" && sub.EndTime <= now {
			status = "expired"
		}
		records = append(records, ConcurrencyPassRecord{
			Id:           sub.Id,
			PlanId:       sub.PlanId,
			PlanTitle:    plan.Title,
			PlanSubtitle: plan.Subtitle,
			Group:        group,
			Slots:        sub.ConcurrencySlots,
			StartTime:    sub.StartTime,
			EndTime:      sub.EndTime,
			Status:       status,
			Source:       sub.Source,
			Active:       active,
		})
	}
	return records, nil
}

// GetConcurrencyPassUsage aggregates real token usage and request counts from
// consume logs for one user in one day-pass group since the given timestamp.
func GetConcurrencyPassUsage(userId int, group string, since int64) (*ConcurrencyPassUsage, error) {
	usage := &ConcurrencyPassUsage{Since: since, Models: make([]ConcurrencyPassUsageModel, 0)}
	if LOG_DB == nil || userId <= 0 || group == "" || since <= 0 {
		return usage, nil
	}
	base := func() *gorm.DB {
		return LOG_DB.Model(&Log{}).
			Where("type = ? AND user_id = ? AND "+logGroupCol+" = ? AND created_at >= ?", LogTypeConsume, userId, group, since)
	}
	var totals struct {
		PromptTokens     int64 `gorm:"column:prompt_tokens"`
		CompletionTokens int64 `gorm:"column:completion_tokens"`
		Requests         int64 `gorm:"column:requests"`
	}
	if err := base().
		Select("COALESCE(SUM(prompt_tokens),0) AS prompt_tokens, COALESCE(SUM(completion_tokens),0) AS completion_tokens, COUNT(*) AS requests").
		Scan(&totals).Error; err != nil {
		return nil, err
	}
	usage.PromptTokens = totals.PromptTokens
	usage.CompletionTokens = totals.CompletionTokens
	usage.TotalTokens = totals.PromptTokens + totals.CompletionTokens
	usage.Requests = totals.Requests
	var models []struct {
		ModelName        string `gorm:"column:model_name"`
		PromptTokens     int64  `gorm:"column:prompt_tokens"`
		CompletionTokens int64  `gorm:"column:completion_tokens"`
		TotalTokens      int64  `gorm:"column:total_tokens"`
		Requests         int64  `gorm:"column:requests"`
	}
	if err := base().
		Select("model_name, COALESCE(SUM(prompt_tokens),0) AS prompt_tokens, COALESCE(SUM(completion_tokens),0) AS completion_tokens, COALESCE(SUM(prompt_tokens + completion_tokens),0) AS total_tokens, COUNT(*) AS requests").
		Group("model_name").
		Order("total_tokens DESC").
		Limit(50).
		Scan(&models).Error; err != nil {
		return nil, err
	}
	for _, m := range models {
		usage.Models = append(usage.Models, ConcurrencyPassUsageModel{
			ModelName:        m.ModelName,
			PromptTokens:     m.PromptTokens,
			CompletionTokens: m.CompletionTokens,
			TotalTokens:      m.PromptTokens + m.CompletionTokens,
			Requests:         m.Requests,
		})
	}
	return usage, nil
}
