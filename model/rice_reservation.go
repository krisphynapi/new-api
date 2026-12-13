package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Each scope has one reusable row, independent of the application node. The
// site row serializes admission against the authoritative balance sum. Model
// counters include in-flight requests, which are absent from the consume log.
type RiceDailyAdmission struct {
	ScopeKey   string `gorm:"type:varchar(96);primaryKey"`
	DailyDate  int
	UsedTokens int64
}

var ErrRiceSiteQuotaExceeded = errors.New("rice site quota exceeded")

// RiceReservation pins adjustments to the original billing model and day,
// even if routing changes before a retry or a stream ends after midnight.
type RiceReservation struct {
	UserID    int64
	ModelName string
	date      int
	permanent int64
	amount    int64
	scopes    []string
	Remaining int64
}

func riceScope(modelName string, userID int64) string {
	return fmt.Sprintf("%x:%d", sha256.Sum256([]byte(modelName)), userID)
}

func lockRiceScope(tx *gorm.DB, key string) (*RiceDailyAdmission, error) {
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&RiceDailyAdmission{ScopeKey: key}).Error; err != nil {
		return nil, err
	}
	var row RiceDailyAdmission
	err := lockForUpdate(tx).Where("scope_key = ?", key).Take(&row).Error
	return &row, err
}

func riceModelBaseline(tx *gorm.DB, modelName string, userID, midnight int64) (int64, error) {
	logs := riceLogDB()
	if logs == DB {
		logs = tx
	}
	q := logs.Model(&Log{}).Where("type = ? AND created_at >= ? AND created_at < ? AND model_name = ?", LogTypeConsume, midnight, midnight+86400, modelName)
	if userID != 0 {
		q = q.Where("user_id = ?", userID)
	}
	if groups := operation_setting.GetRiceSetting().Groups; len(groups) > 0 {
		q = q.Where(riceLogGroupCol()+" IN ?", groups)
	}
	var used int64
	err := q.Select("COALESCE(SUM(prompt_tokens + completion_tokens),0)").Scan(&used).Error
	return max(0, used), err
}

func reserveRiceModel(tx *gorm.DB, r *RiceReservation, midnight int64) error {
	if r.ModelName == "" {
		return nil
	}
	var limit RiceModelLimit
	if err := tx.Where("model_name = ?", r.ModelName).Limit(1).Find(&limit).Error; err != nil {
		return err
	}
	if limit.ModelName != "" {
		r.ModelName = limit.ModelName
	}
	// A temporarily disabled cap must retain in-flight reservations and count
	// interim traffic until midnight. Do not create counters for uncapped scopes.
	var existing []string
	if limit.GlobalLimitTokens == 0 || limit.UserLimitTokens == 0 {
		keys := []string{riceScope(r.ModelName, 0), riceScope(r.ModelName, r.UserID)}
		if err := tx.Model(&RiceDailyAdmission{}).Where("scope_key IN ? AND daily_date = ?", keys, r.date).Pluck("scope_key", &existing).Error; err != nil {
			return err
		}
	}
	for _, scope := range []struct {
		name          string
		userID, limit int64
	}{{"global", 0, limit.GlobalLimitTokens}, {"user", r.UserID, limit.UserLimitTokens}} {
		key := riceScope(r.ModelName, scope.userID)
		if scope.limit <= 0 && !slices.Contains(existing, key) {
			continue
		}
		row, err := lockRiceScope(tx, key)
		if err != nil {
			return err
		}
		if row.DailyDate != r.date {
			row.UsedTokens, err = riceModelBaseline(tx, r.ModelName, scope.userID, midnight)
			if err != nil {
				return err
			}
			row.DailyDate = r.date
		}
		if scope.limit > 0 && r.amount > scope.limit-row.UsedTokens {
			return &RiceModelQuotaError{ModelName: r.ModelName, Scope: scope.name, Used: row.UsedTokens, Limit: scope.limit}
		}
		if row.UsedTokens > math.MaxInt64-r.amount {
			return ErrInsufficientRiceQuota
		}
		r.scopes = append(r.scopes, key)
		row.UsedTokens += r.amount
		if err := tx.Save(row).Error; err != nil {
			return err
		}
	}
	return nil
}

func ReserveRiceQuota(userID int64, modelName string, amount int64) (RiceReservation, error) {
	if userID <= 0 || amount <= 0 {
		return RiceReservation{}, ErrInsufficientRiceQuota
	}
	r := RiceReservation{UserID: userID, ModelName: strings.TrimSpace(modelName), amount: amount}
	err := DB.Transaction(func(tx *gorm.DB) error {
		capTokens := RiceSiteCapTokens()
		// Acquire the site lock before any consistent read (MySQL repeatable read).
		if capTokens > 0 {
			if _, err := lockRiceScope(tx, "site"); err != nil {
				return err
			}
		}
		rb, err := loadRiceBalanceForUpdate(tx, userID)
		if err != nil {
			return err
		}
		date, midnight := riceToday()
		r.date = date
		ensureRiceGrantForDate(rb, date)
		available := RiceAvailableTokens(rb)
		if amount > available {
			return ErrInsufficientRiceQuota
		}
		if capTokens > 0 {
			var used int64
			if err := tx.Model(&RiceBalance{}).Where("daily_date = ?", date).Select("COALESCE(SUM(daily_total_used_tokens),0)").Scan(&used).Error; err != nil {
				return err
			}
			if used < 0 || amount > capTokens-used {
				return ErrRiceSiteQuotaExceeded
			}
		}
		if err := reserveRiceModel(tx, &r, midnight); err != nil {
			return err
		}
		r.Remaining = available - amount
		r.permanent = max(0, amount-max(0, rb.DailyLimitTokens-rb.DailyUsedTokens))
		if rb.DailyTotalUsedTokens > math.MaxInt64-amount || rb.PermanentUsedTokens > math.MaxInt64-r.permanent {
			return ErrInsufficientRiceQuota
		}
		rb.DailyUsedTokens += amount - r.permanent
		rb.PermanentTokens -= r.permanent
		rb.PermanentUsedTokens += r.permanent
		rb.DailyTotalUsedTokens += amount
		return saveRiceBalance(tx, rb)
	})
	if err != nil {
		return RiceReservation{}, err
	}
	return r, nil
}

func (r *RiceReservation) Cancel() error { return r.Adjust(-r.amount) }

// Settlement records actual usage even if a response exceeded the estimate.
// Further requests must then wait for quota. Never turn expired daily tokens
// into permanent credit when releasing a reservation after midnight.
func (r *RiceReservation) Adjust(delta int64) error {
	if delta == 0 {
		return nil
	}
	if r.UserID <= 0 || delta < -r.amount || delta > math.MaxInt64-r.amount {
		return ErrInsufficientRiceQuota
	}
	next := *r
	if err := DB.Transaction(func(tx *gorm.DB) error { return next.adjust(tx, delta) }); err != nil {
		return err
	}
	next.amount += delta
	*r = next
	return nil
}

func (r *RiceReservation) adjust(tx *gorm.DB, delta int64) error {
	if RiceSiteCapTokens() > 0 {
		if _, err := lockRiceScope(tx, "site"); err != nil {
			return err
		}
	}
	rb, err := loadRiceBalanceForUpdate(tx, r.UserID)
	if err != nil {
		return err
	}
	date, _ := riceToday()
	if r.date != date {
		if delta > 0 {
			ensureRiceGrantForDate(rb, date)
			return r.adjustBalance(tx, rb, delta)
		}
		if r.permanent == 0 {
			return nil
		}
		refund := min(-delta, r.permanent, rb.PermanentUsedTokens)
		if rb.PermanentTokens > math.MaxInt64-refund {
			return ErrInsufficientRiceQuota
		}
		rb.PermanentTokens += refund
		rb.PermanentUsedTokens -= refund
		r.permanent -= refund
		return saveRiceBalance(tx, rb)
	}
	for _, key := range r.scopes {
		var row RiceDailyAdmission
		res := lockForUpdate(tx).Where("scope_key = ? AND daily_date = ?", key, date).Limit(1).Find(&row)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			continue
		}
		if delta > 0 && row.UsedTokens > math.MaxInt64-delta {
			return ErrInsufficientRiceQuota
		}
		row.UsedTokens = max(0, row.UsedTokens+delta)
		if err := tx.Save(&row).Error; err != nil {
			return err
		}
	}
	return r.adjustBalance(tx, rb, delta)
}

// RecordRiceCharge preserves the split needed for delayed empty-output refunds.
func (r RiceReservation) RecordRiceCharge(other *LogOther) {
	other.SetAdmin("rice_charge", riceCharge{Date: r.date, Permanent: r.permanent, Tokens: r.amount, Model: r.ModelName})
}

type riceCharge struct {
	Date      int    `json:"date"`
	Permanent int64  `json:"permanent"`
	Tokens    int64  `json:"tokens"`
	Model     string `json:"model"`
}
