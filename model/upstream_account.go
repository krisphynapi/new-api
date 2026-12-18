package model

import (
	"time"
)

// UpstreamAccount stores an independently managed upstream console account.
// Unlike ChannelUpstreamCredential (bound to a rotation channel), this record
// is a standalone admin-managed entry: the account password is encrypted at
// rest and the admin console proxies key/account operations through it.
//
// Plaintext credentials are never persisted: Username/Password hold AES-GCM
// ciphertext produced by common.EncryptCredential, with Nonce carrying the
// base64 nonces.
type UpstreamAccount struct {
	ID            int    `gorm:"primaryKey" json:"id"`
	Name          string `gorm:"type:varchar(128);not null" json:"name"`
	UpstreamType  string `gorm:"type:varchar(32);not null" json:"upstream_type"` // newapi | oneapi | sub2api | aggregator
	BaseURL       string `gorm:"type:text;not null" json:"base_url"`
	UsernameEnc   string `gorm:"type:text;not null" json:"-"`
	PasswordEnc   string `gorm:"type:text;not null" json:"-"`
	Nonce         string `gorm:"type:text;not null" json:"-"`
	LastCheckedAt int64  `gorm:"not null" json:"last_checked_at"`
	LastError     string `gorm:"type:text" json:"last_error"`
	CreatedAt     int64  `gorm:"not null" json:"created_at"`
	UpdatedAt     int64  `gorm:"not null" json:"updated_at"`
}

func (a *UpstreamAccount) TableName() string {
	return "upstream_accounts"
}

// ListUpstreamAccounts returns all managed upstream accounts, newest first.
func ListUpstreamAccounts() ([]*UpstreamAccount, error) {
	var items []*UpstreamAccount
	err := DB.Order("id DESC").Find(&items).Error
	return items, err
}

// GetUpstreamAccountByID loads a single upstream account.
func GetUpstreamAccountByID(id int) (*UpstreamAccount, error) {
	var a UpstreamAccount
	err := DB.Where("id = ?", id).First(&a).Error
	return &a, err
}

// SaveUpsertUpstreamAccount creates or updates an upstream account.
func SaveUpsertUpstreamAccount(a *UpstreamAccount) error {
	a.UpdatedAt = time.Now().Unix()
	if a.CreatedAt == 0 {
		a.CreatedAt = a.UpdatedAt
	}
	return DB.Save(a).Error
}

// DeleteUpstreamAccountByID removes an upstream account.
func DeleteUpstreamAccountByID(id int) error {
	return DB.Where("id = ?", id).Delete(&UpstreamAccount{}).Error
}
