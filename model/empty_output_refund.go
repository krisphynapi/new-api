package model

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

// EmptyOutputRefund records one compensation for one consume log.
// log_id unique prevents double crediting.
type EmptyOutputRefund struct {
	Id           int64  `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId       int    `json:"user_id" gorm:"index;index:idx_empty_refund_user_time,priority:1"`
	LogId        int    `json:"log_id" gorm:"uniqueIndex:uk_empty_refund_log"`
	RequestId    string `json:"request_id" gorm:"type:varchar(64);index"`
	Group        string `json:"group" gorm:"type:varchar(64);index"`
	ModelName    string `json:"model_name" gorm:"type:varchar(191);index"`
	Source       string `json:"source" gorm:"type:varchar(32)"`
	PromptTokens int    `json:"prompt_tokens"`
	Quota        int    `json:"quota"`
	RefundTokens int64  `json:"refund_tokens"`
	RefundQuota  int    `json:"refund_quota"`
	CreatedAt    int64  `json:"created_at" gorm:"index:idx_empty_refund_user_time,priority:2"`
}

func (EmptyOutputRefund) TableName() string { return "empty_output_refunds" }

type EmptyOutputRefundSummary struct {
	TodayPendingTokens int64 `json:"today_pending_tokens"`
	TodayPendingQuota  int64 `json:"today_pending_quota"`
	TodayPendingCount  int64 `json:"today_pending_count"`
	TotalRefundTokens  int64 `json:"total_refund_tokens"`
	TotalRefundQuota   int64 `json:"total_refund_quota"`
	TotalRefundCount   int64 `json:"total_refund_count"`
}

func detectBillingSource(other string) string {
	for _, s := range []string{"subscription_metered", "subscription", "wallet", "rice"} {
		if strings.Contains(other, `"billing_source":"`+s+`"`) {
			return s
		}
	}
	return ""
}

func sourceAllowed(source string) bool {
	s := operation_setting.GetEmptyOutputRefundSetting()
	if source == "" {
		return false
	}
	if len(s.Sources) == 0 {
		return source == "rice"
	}
	for _, item := range s.Sources {
		if item == source {
			return true
		}
	}
	return false
}

// ListPendingEmptyOutputs returns eligible zero-completion logs that have not been refunded.
func ListPendingEmptyOutputs(since int64, limit int) ([]Log, error) {
	s := operation_setting.GetEmptyOutputRefundSetting()
	if !operation_setting.IsEmptyOutputRefundEnabled() {
		return nil, nil
	}
	placeholders := make([]string, len(s.Groups))
	args := []any{LogTypeConsume, since}
	for i, g := range s.Groups {
		placeholders[i] = "?"
		args = append(args, g)
	}
	sql := fmt.Sprintf(`SELECT * FROM logs
WHERE type = ? AND created_at >= ? AND completion_tokens = 0 AND prompt_tokens > 0
AND "group" IN (%s)
AND id NOT IN (SELECT log_id FROM empty_output_refunds)
ORDER BY id ASC LIMIT ?`, joinPlaceholders(placeholders))
	args = append(args, limit)
	var rows []Log
	if err := DB.Raw(sql, args...).Scan(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

func joinPlaceholders(items []string) string {
	out := ""
	for i, item := range items {
		if i > 0 {
			out += ","
		}
		out += item
	}
	return out
}

// RefundEmptyOutput credits the user back according to the original billing source.
// The ledger insert is the idempotency guard; credit failures leave no ledger row.
func RefundEmptyOutput(logRow Log) error {
	if logRow.CompletionTokens != 0 || logRow.PromptTokens <= 0 {
		return fmt.Errorf("log is not an empty-output candidate")
	}
	source := detectBillingSource(logRow.Other)
	if !sourceAllowed(source) {
		return fmt.Errorf("billing source %q not enabled for empty-output refund", source)
	}
	refundTokens := int64(logRow.PromptTokens)
	refundQuota := 0

	return DB.Transaction(func(tx *gorm.DB) error {
		var exists EmptyOutputRefund
		res := tx.Where("log_id = ?", logRow.Id).First(&exists)
		if res.Error == nil {
			return nil
		}
		if !errors.Is(res.Error, gorm.ErrRecordNotFound) {
			return res.Error
		}

		switch source {
		case "rice":
			date, midnight := riceToday()
			var metadata struct {
				Admin struct {
					Charge *riceCharge `json:"rice_charge"`
				} `json:"admin_info"`
			}
			if err := common.UnmarshalJsonStr(logRow.Other, &metadata); err != nil {
				return err
			}
			r := RiceReservation{UserID: int64(logRow.UserId), ModelName: logRow.ModelName, date: date}
			if charge := metadata.Admin.Charge; charge != nil {
				if charge.Tokens <= 0 || charge.Permanent < 0 || charge.Permanent > charge.Tokens || charge.Date <= 0 {
					return errors.New("invalid Rice charge in consume log")
				}
				r.date, r.permanent, r.ModelName = charge.Date, charge.Permanent, charge.Model
				refundTokens = min(refundTokens, charge.Tokens)
				if r.date != date {
					refundTokens = min(refundTokens, r.permanent)
				}
			} else if logRow.CreatedAt < midnight {
				// Legacy logs have no proof of a permanent debit. Do not spend today's grant.
				refundTokens = 0
			}
			if refundTokens > 0 {
				r.scopes = []string{riceScope(r.ModelName, 0), riceScope(r.ModelName, r.UserID)}
				if err := r.adjust(tx, -refundTokens); err != nil {
					return err
				}
			}
		case "subscription_metered":
			var usage SubscriptionMeterUsage
			if err := tx.Where("request_id = ?", logRow.RequestId).First(&usage).Error; err != nil {
				// If the ledger row is absent, nothing was metered; still record to avoid retries.
				if !errors.Is(err, gorm.ErrRecordNotFound) {
					return err
				}
				refundTokens = 0
			} else {
				refundTokens = usage.WeightedTokens
				if err := AdjustMeteredTokens(usage.SubscriptionId, -refundTokens); err != nil {
					return err
				}
			}
		case "wallet", "subscription":
			refundQuota = logRow.Quota
			if refundQuota > 0 {
				if err := IncreaseUserQuota(logRow.UserId, refundQuota, true); err != nil {
					return err
				}
			}
		default:
			refundTokens = 0
			refundQuota = 0
		}

		rec := EmptyOutputRefund{
			UserId: logRow.UserId, LogId: logRow.Id, RequestId: logRow.RequestId,
			Group: logRow.Group, ModelName: logRow.ModelName, Source: source,
			PromptTokens: logRow.PromptTokens, Quota: logRow.Quota,
			RefundTokens: refundTokens, RefundQuota: refundQuota,
			CreatedAt: common.GetTimestamp(),
		}
		return tx.Create(&rec).Error
	})
}

func GetEmptyOutputRefundSummary(userId int) (EmptyOutputRefundSummary, error) {
	var out EmptyOutputRefundSummary
	now := time.Now()
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Unix()
	// Pending: eligible logs not yet in ledger, today only.
	s := operation_setting.GetEmptyOutputRefundSetting()
	if operation_setting.IsEmptyOutputRefundEnabled() {
		placeholders := make([]string, len(s.Groups))
		args := []any{LogTypeConsume, start}
		for i, g := range s.Groups {
			placeholders[i] = "?"
			args = append(args, g)
		}
		args = append(args, userId)
		sql := fmt.Sprintf(`SELECT COUNT(*) AS count, COALESCE(SUM(prompt_tokens),0) AS tokens, COALESCE(SUM(quota),0) AS quota
FROM logs WHERE type=? AND created_at>=? AND completion_tokens=0 AND prompt_tokens>0
AND "group" IN (%s) AND user_id=?
AND id NOT IN (SELECT log_id FROM empty_output_refunds)`, joinPlaceholders(placeholders))
		var pending struct {
			Count  int64
			Tokens int64
			Quota  int64
		}
		if err := DB.Raw(sql, args...).Scan(&pending).Error; err != nil {
			return out, err
		}
		out.TodayPendingCount = pending.Count
		out.TodayPendingTokens = pending.Tokens
		out.TodayPendingQuota = pending.Quota
	}
	if err := DB.Model(&EmptyOutputRefund{}).
		Where("user_id = ?", userId).
		Select("COALESCE(SUM(refund_tokens),0), COALESCE(SUM(refund_quota),0), COUNT(*)").
		Row().Scan(&out.TotalRefundTokens, &out.TotalRefundQuota, &out.TotalRefundCount); err != nil {
		return out, err
	}
	return out, nil
}
