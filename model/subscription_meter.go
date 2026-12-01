package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// SubscriptionMeterUsage records actual weighted-token consumption for metered_token subscriptions.
type SubscriptionMeterUsage struct {
	Id               int64  `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId           int    `json:"user_id" gorm:"index;index:idx_sub_meter_request,priority:1"`
	SubscriptionId   int    `json:"subscription_id" gorm:"index"`
	PlanId           int    `json:"plan_id"`
	Group            string `json:"group" gorm:"type:varchar(64);index"`
	ModelName        string `json:"model_name" gorm:"type:varchar(191);index"`
	RequestId        string `json:"request_id" gorm:"type:varchar(64);uniqueIndex;index:idx_sub_meter_request,priority:2"`
	PromptTokens     int    `json:"prompt_tokens"`
	CompletionTokens int    `json:"completion_tokens"`
	ActualQuota      int64  `json:"actual_quota"`
	WeightedTokens   int64  `json:"weighted_tokens"`
	Status           string `json:"status" gorm:"type:varchar(16);default:'consumed'"`
	CreatedAt        int64  `json:"created_at" gorm:"bigint;index"`
	UpdatedAt        int64  `json:"updated_at" gorm:"bigint"`
}

func (SubscriptionMeterUsage) TableName() string { return "subscription_meter_usage" }

// QuotaToWeightedTokens converts actual settlement quota to equivalent weighted tokens.
// QuotaPerUnit represents USD per 1M tokens; quota is USD * QuotaPerUnit.
func QuotaToWeightedTokens(quota int64) int64 {
	if quota <= 0 {
		return 0
	}
	return int64(float64(quota) / common.QuotaPerUnit * 1_000_000)
}

type MeteredSubscriptionResult struct {
	UserSubscriptionId int
	PreConsumedTokens  int64
	MeterTokenTotal    int64
	MeterTokenUsed     int64
}

// parseMeteredModels accepts both JSON arrays and plain text lists.
// Existing plans were saved as "gpt-6-luna" or "a,b,c", while newer admin
// forms may still produce ["a","b"], so both must match the same way.
func parseMeteredModels(raw string) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	if json.Unmarshal([]byte(raw), &[]string{}) == nil {
		var models []string
		if err := json.Unmarshal([]byte(raw), &models); err == nil {
			return normalizeMeteredModels(models)
		}
	}
	replacer := strings.NewReplacer(
		",", " ", "，", " ", ";", " ", "；", " ", "|", " ", "+", " ", "\n", " ", "\r", " ",
	)
	return normalizeMeteredModels(strings.Fields(replacer.Replace(raw)))
}

func normalizeMeteredModels(values []string) []string {
	result := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(strings.Trim(value, `"`))
		if value != "" {
			result = append(result, value)
		}
	}
	return result
}

// FindMeteredTokenSubscription selects the earliest-expiring matching metered subscription.
func FindMeteredTokenSubscription(userId int, group, modelName string) (*UserSubscription, *SubscriptionPlan, error) {
	if userId <= 0 || strings.TrimSpace(group) == "" || strings.TrimSpace(modelName) == "" {
		return nil, nil, errors.New("invalid metered subscription match input")
	}
	now := GetDBTimestamp()
	var subs []UserSubscription
	err := DB.Where("user_id = ? AND status = ? AND end_time > ? AND start_time <= ?",
		userId, "active", now, now).
		Order("end_time asc, id asc").
		Find(&subs).Error
	if err != nil {
		return nil, nil, err
	}
	for i := range subs {
		sub := subs[i]
		plan, err := getSubscriptionPlanByIdTx(nil, sub.PlanId)
		if err != nil || plan == nil || !plan.IsMeteredToken() {
			continue
		}
		if strings.TrimSpace(plan.MeterGroup) != group {
			continue
		}
		models := parseMeteredModels(plan.MeterModels)
		matched := false
		for _, name := range models {
			if strings.TrimSpace(name) == modelName {
				matched = true
				break
			}
		}
		if !matched {
			continue
		}
		return &sub, plan, nil
	}
	return nil, nil, nil
}

// PreConsumeMeteredTokens reserves weighted tokens atomically and idempotently by requestId.
func PreConsumeMeteredTokens(requestId string, userId int, group, modelName string, tokens int64, promptTokens, completionTokens int, actualQuota int64) (*MeteredSubscriptionResult, error) {
	if strings.TrimSpace(requestId) == "" {
		return nil, errors.New("requestId is empty")
	}
	if tokens <= 0 {
		tokens = 1
	}
	result := &MeteredSubscriptionResult{}
	err := DB.Transaction(func(tx *gorm.DB) error {
		var existing SubscriptionMeterUsage
		query := tx.Where("request_id = ?", requestId).Limit(1).Find(&existing)
		if query.Error != nil {
			return query.Error
		}
		if query.RowsAffected > 0 {
			if existing.Status == "refunded" {
				return errors.New("metered subscription pre-consume already refunded")
			}
			result.UserSubscriptionId = existing.SubscriptionId
			result.PreConsumedTokens = existing.WeightedTokens
			var sub UserSubscription
			if err := tx.Where("id = ?", existing.SubscriptionId).First(&sub).Error; err != nil {
				return err
			}
			plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
			if err != nil {
				return err
			}
			result.MeterTokenTotal = plan.MeterTokenTotal
			result.MeterTokenUsed = sub.MeterTokenUsed
			return nil
		}

		now := GetDBTimestamp()
		var subs []UserSubscription
		if err := lockForUpdate(tx).
			Where("user_id = ? AND status = ? AND end_time > ? AND start_time <= ?", userId, "active", now, now).
			Order("end_time asc, id asc").
			Find(&subs).Error; err != nil {
			return err
		}
		for i := range subs {
			sub := subs[i]
			plan, err := getSubscriptionPlanByIdTx(tx, sub.PlanId)
			if err != nil || plan == nil || !plan.IsMeteredToken() {
				continue
			}
			if strings.TrimSpace(plan.MeterGroup) != group {
				continue
			}
			models := parseMeteredModels(plan.MeterModels)
			matched := false
			for _, name := range models {
				if strings.TrimSpace(name) == modelName {
					matched = true
					break
				}
			}
			if !matched {
				continue
			}
			if plan.MeterTokenTotal > 0 && sub.MeterTokenUsed+tokens > plan.MeterTokenTotal {
				continue
			}
			usage := SubscriptionMeterUsage{
				UserId: userId, SubscriptionId: sub.Id, PlanId: sub.PlanId,
				Group: group, ModelName: modelName, RequestId: requestId,
				PromptTokens: promptTokens, CompletionTokens: completionTokens,
				ActualQuota: actualQuota, WeightedTokens: tokens,
				Status: "consumed", CreatedAt: now, UpdatedAt: now,
			}
			if err := tx.Create(&usage).Error; err != nil {
				return err
			}
			sub.MeterTokenUsed += tokens
			if err := tx.Save(&sub).Error; err != nil {
				return err
			}
			result.UserSubscriptionId = sub.Id
			result.PreConsumedTokens = tokens
			result.MeterTokenTotal = plan.MeterTokenTotal
			result.MeterTokenUsed = sub.MeterTokenUsed
			return nil
		}
		return fmt.Errorf("metered subscription token insufficient")
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

// SettleMeteredTokensUsage records the final actual token count on the ledger row.
func SettleMeteredTokensUsage(requestId string, actualTokens int64) error {
	if strings.TrimSpace(requestId) == "" {
		return nil
	}
	return DB.Model(&SubscriptionMeterUsage{}).
		Where("request_id = ? AND status = ?", requestId, "consumed").
		Updates(map[string]any{
			"weighted_tokens": actualTokens,
			"updated_at":      common.GetTimestamp(),
		}).Error
}

// AdjustMeteredTokens settles the difference for a metered subscription.
func AdjustMeteredTokens(subscriptionId int, delta int64) error {
	if subscriptionId <= 0 || delta == 0 {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var sub UserSubscription
		if err := lockForUpdate(tx).Where("id = ?", subscriptionId).First(&sub).Error; err != nil {
			return err
		}
		sub.MeterTokenUsed = max(sub.MeterTokenUsed+delta, 0)
		sub.UpdatedAt = common.GetTimestamp()
		return tx.Save(&sub).Error
	})
}

// RefundMeteredTokens refunds the reservation by requestId (idempotent).
func RefundMeteredTokens(requestId string) error {
	if strings.TrimSpace(requestId) == "" {
		return errors.New("requestId is empty")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var usage SubscriptionMeterUsage
		if err := lockForUpdate(tx).Where("request_id = ?", requestId).First(&usage).Error; err != nil {
			return err
		}
		if usage.Status == "refunded" {
			return nil
		}
		if err := AdjustMeteredTokens(usage.SubscriptionId, -usage.WeightedTokens); err != nil {
			return err
		}
		usage.Status = "refunded"
		usage.UpdatedAt = common.GetTimestamp()
		return tx.Save(&usage).Error
	})
}
