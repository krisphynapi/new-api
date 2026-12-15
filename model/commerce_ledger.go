package model

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// The first migration fixes the cutover for every web replica and future upgrades.
type LedgerOpening struct {
	ID       int   `gorm:"primaryKey"`
	OpenedAt int64 `json:"opened_at"`
}

var LedgerZone = time.FixedZone("Asia/Shanghai", 8*3600)

func EnsureLedgerOpening(db *gorm.DB) error {
	return db.Clauses(clause.OnConflict{DoNothing: true}).Create(&LedgerOpening{ID: 1, OpenedAt: time.Now().Unix()}).Error
}

type LedgerPeriod struct {
	ID              int     `gorm:"primaryKey" json:"id"`
	StartedAt       int64   `gorm:"not null;index" json:"started_at"`
	ClosedAt        int64   `gorm:"not null" json:"closed_at"`
	OpenKey         *string `gorm:"size:16;uniqueIndex" json:"-"`
	CloseNote       string  `gorm:"size:300" json:"close_note"`
	ClosedBy        int     `gorm:"not null" json:"closed_by"`
	CloseSubmission *string `gorm:"size:36;uniqueIndex" json:"-"`
	EpayFen         int64   `gorm:"not null" json:"epay_fen"`
	PrivateFen      int64   `gorm:"not null" json:"private_fen"`
	UpstreamFen     int64   `gorm:"not null" json:"upstream_fen"`
	ServerFen       int64   `gorm:"not null" json:"server_fen"`
	PromotionFen    int64   `gorm:"not null" json:"promotion_fen"`
	OtherExpenseFen int64   `gorm:"not null" json:"other_expense_fen"`
	AdjustmentFen   int64   `gorm:"not null" json:"adjustment_fen"`
}

func EnsureLedgerPeriod(db *gorm.DB) error {
	var current LedgerPeriod
	if err := db.Where("open_key = ?", "open").Take(&current).Error; err == nil {
		return nil
	} else if err != gorm.ErrRecordNotFound {
		return err
	}
	var opening LedgerOpening
	if err := db.First(&opening, 1).Error; err != nil {
		return err
	}
	var latest LedgerPeriod
	if err := db.Order("id DESC").Take(&latest).Error; err != nil && err != gorm.ErrRecordNotFound {
		return err
	}
	startedAt := opening.OpenedAt
	if latest.ID > 0 {
		startedAt = latest.ClosedAt
	}
	open := "open"
	if err := db.Create(&LedgerPeriod{StartedAt: startedAt, OpenKey: &open}).Error; err != nil {
		if db.Where("open_key = ?", open).Take(&current).Error == nil {
			return nil
		}
		return err
	}
	return nil
}

var ErrLedgerPeriodClosed = errors.New("ledger period is closed")

const maxLedgerFen int64 = 9_007_199_254_740_991

func addLedgerFen(total, amount int64) (int64, bool) {
	if amount < 0 || total > maxLedgerFen-amount {
		return 0, false
	}
	return total + amount, true
}

func LedgerPeriodIncludesEntry(period LedgerPeriod, entry LedgerEntry) bool {
	if entry.OccurredAt >= period.StartedAt {
		return true
	}
	if period.ID != 1 || entry.Kind != "cost" {
		return false
	}
	started := time.Unix(period.StartedAt, 0).In(LedgerZone)
	monthStart := time.Date(started.Year(), started.Month(), 1, 0, 0, 0, 0, LedgerZone).Unix()
	return entry.OccurredAt >= monthStart
}

func LedgerPeriodEntries(db *gorm.DB, period LedgerPeriod, end int64) *gorm.DB {
	entries := CurrentLedgerEntries(db)
	if period.ID == 1 {
		started := time.Unix(period.StartedAt, 0).In(LedgerZone)
		monthStart := time.Date(started.Year(), started.Month(), 1, 0, 0, 0, 0, LedgerZone).Unix()
		return entries.Where("(occurred_at >= ? AND occurred_at < ?) OR (kind = ? AND occurred_at >= ? AND occurred_at < ?)", period.StartedAt, end, "cost", monthStart, period.StartedAt)
	}
	return entries.Where("occurred_at >= ? AND occurred_at < ?", period.StartedAt, end)
}

func SaveLedgerEntry(db *gorm.DB, entry *LedgerEntry, previousID int) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var period LedgerPeriod
		if err := lockForUpdate(tx).Where("open_key = ?", "open").Take(&period).Error; err != nil {
			return err
		}
		if !LedgerPeriodIncludesEntry(period, *entry) {
			return ErrLedgerPeriodClosed
		}
		if previousID > 0 {
			var previous LedgerEntry
			if err := CurrentLedgerEntries(tx).Where("id = ?", previousID).Take(&previous).Error; err != nil {
				return ErrLedgerPeriodClosed
			}
			if !LedgerPeriodIncludesEntry(period, previous) || previous.Kind == "epay" || previous.Voided {
				return ErrLedgerPeriodClosed
			}
		}
		return tx.Create(entry).Error
	})
}

func CloseLedgerPeriod(db *gorm.DB, actor int, note, submission string, closedAt int64) error {
	return db.Transaction(func(tx *gorm.DB) error {
		var closed LedgerPeriod
		if err := tx.Where("close_submission = ?", submission).Take(&closed).Error; err == nil {
			return nil
		} else if err != gorm.ErrRecordNotFound {
			return err
		}
		var period LedgerPeriod
		if err := lockForUpdate(tx).Where("open_key = ?", "open").Take(&period).Error; err != nil {
			return err
		}
		if closedAt < period.StartedAt {
			return gorm.ErrInvalidData
		}
		var orders []struct {
			TradeNo      string
			Money        float64
			CompleteTime int64
		}
		if err := PaidLedgerOrders(tx).Select("trade_no, money, complete_time").
			Where("complete_time >= ? AND complete_time < ?", period.StartedAt, closedAt).
			Order("complete_time ASC, id ASC").Scan(&orders).Error; err != nil {
			return err
		}
		for _, order := range orders {
			fen := decimal.NewFromFloat(order.Money).Shift(2).Round(0)
			if fen.IsNegative() || !fen.IsInteger() || fen.GreaterThan(decimal.NewFromInt(maxLedgerFen)) || !fen.BigInt().IsInt64() {
				return gorm.ErrInvalidData
			}
			digest := sha256.Sum256([]byte(order.TradeNo))
			entry := LedgerEntry{
				EntryKey: "epay-" + hex.EncodeToString(digest[:20]), Revision: 1,
				Submission: uuid.NewString(), Kind: "epay", AmountFen: fen.IntPart(),
				OccurredAt: order.CompleteTime, Note: order.TradeNo, CreatedAt: closedAt,
			}
			if err := tx.Create(&entry).Error; err != nil {
				return err
			}
		}
		var entries []LedgerEntry
		if err := LedgerPeriodEntries(tx, period, closedAt).Find(&entries).Error; err != nil {
			return err
		}
		for _, entry := range entries {
			if entry.Voided {
				continue
			}
			valid := true
			switch entry.Kind {
			case "epay":
				period.EpayFen, valid = addLedgerFen(period.EpayFen, entry.AmountFen)
			case "wechat", "alipay", "other":
				period.PrivateFen, valid = addLedgerFen(period.PrivateFen, entry.AmountFen)
			case "upstream":
				period.UpstreamFen, valid = addLedgerFen(period.UpstreamFen, entry.AmountFen)
			case "server":
				period.ServerFen, valid = addLedgerFen(period.ServerFen, entry.AmountFen)
			case "promotion":
				period.PromotionFen, valid = addLedgerFen(period.PromotionFen, entry.AmountFen)
			case "refund", "fee":
				period.AdjustmentFen, valid = addLedgerFen(period.AdjustmentFen, entry.AmountFen)
			case "other_expense":
				period.OtherExpenseFen, valid = addLedgerFen(period.OtherExpenseFen, entry.AmountFen)
			case "cost":
				period.UpstreamFen, valid = addLedgerFen(period.UpstreamFen, entry.AmountFen)
				if valid {
					period.ServerFen, valid = addLedgerFen(period.ServerFen, entry.ServerFen)
				}
			}
			if !valid {
				return gorm.ErrInvalidData
			}
		}
		period.ClosedAt = closedAt
		period.OpenKey = nil
		period.CloseNote = note
		period.ClosedBy = actor
		period.CloseSubmission = &submission
		if err := tx.Save(&period).Error; err != nil {
			return err
		}
		open := "open"
		return tx.Create(&LedgerPeriod{StartedAt: closedAt, OpenKey: &open}).Error
	})
}

// Each edit appends one immutable revision. Only the latest revision of each key contributes to totals.
type LedgerEntry struct {
	ID         int    `gorm:"primaryKey" json:"id"`
	EntryKey   string `gorm:"size:48;not null;uniqueIndex:idx_ledger_revision" json:"entry_key"`
	Revision   int    `gorm:"not null;uniqueIndex:idx_ledger_revision" json:"revision"`
	Submission string `gorm:"size:36;not null;uniqueIndex" json:"-"`
	Kind       string `gorm:"size:24;not null" json:"kind"`
	AmountFen  int64  `gorm:"not null" json:"amount_fen"`
	ServerFen  int64  `gorm:"not null" json:"server_fen"`
	OccurredAt int64  `gorm:"not null;index" json:"occurred_at"`
	Note       string `gorm:"size:300" json:"note"`
	Voided     bool   `gorm:"not null" json:"voided"`
	Actor      int    `gorm:"not null" json:"actor"`
	CreatedAt  int64  `gorm:"not null" json:"created_at"`
	HasImage   bool   `gorm:"not null" json:"has_image"`
	Image      []byte `gorm:"size:5242880" json:"-"`
}

func CurrentLedgerEntries(db *gorm.DB) *gorm.DB {
	return db.Model(&LedgerEntry{}).Omit("Image").Where("NOT EXISTS (?)",
		db.Table("ledger_entries AS newer").Select("1").Where("newer.entry_key = ledger_entries.entry_key AND newer.revision > ledger_entries.revision"))
}

func PaidLedgerOrders(db *gorm.DB) *gorm.DB {
	return db.Model(&TopUp{}).Where("payment_provider = ? AND status = ? AND complete_time > 0", PaymentProviderEpay, "success").
		Where("NOT EXISTS (?)", db.Table("subscription_orders").Select("1").Where("subscription_orders.trade_no = top_ups.trade_no"))
}
