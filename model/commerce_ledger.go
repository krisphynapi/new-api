package model

import (
	"time"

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

// Each edit appends one immutable revision. A month has a single cost pair.
// Only the latest revision of each key contributes to totals.
type LedgerEntry struct {
	ID         int    `gorm:"primaryKey" json:"id"`
	EntryKey   string `gorm:"size:48;not null;uniqueIndex:idx_ledger_revision" json:"entry_key"`
	Revision   int    `gorm:"not null;uniqueIndex:idx_ledger_revision" json:"revision"`
	Submission string `gorm:"size:36;not null;uniqueIndex" json:"-"`
	Kind       string `gorm:"size:12;not null" json:"kind"`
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
