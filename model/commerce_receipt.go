package model

// CommerceReceipt records external CNY receipts only. Never credit a wallet or create an order here.
type CommerceReceipt struct {
	ID         int    `gorm:"primaryKey" json:"id"`
	Submission string `gorm:"size:36;not null;uniqueIndex" json:"-"`
	AmountFen  int64  `gorm:"not null" json:"amount_fen"`
	Method     string `gorm:"size:16;not null" json:"method"`
	ReceivedAt int64  `gorm:"index;not null" json:"received_at"`
	Note       string `gorm:"size:300" json:"note"`
	CreatedBy  int    `gorm:"not null" json:"created_by"`
	CreatedAt  int64  `json:"created_at"`
	VoidedBy   int    `json:"voided_by"`
	VoidedAt   int64  `gorm:"not null" json:"voided_at"`
	HasImage   bool   `json:"has_image"`
	Image      []byte `gorm:"size:5242880" json:"-"`
}
