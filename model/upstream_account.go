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
	ID           int    `gorm:"primaryKey" json:"id"`
	Name         string `gorm:"type:varchar(128);not null" json:"name"`
	UpstreamType string `gorm:"type:varchar(32);not null" json:"upstream_type"` // newapi | oneapi | sub2api | aggregator
	BaseURL      string `gorm:"type:text;not null" json:"base_url"`
	UsernameEnc  string `gorm:"type:text;not null" json:"-"`
	PasswordEnc  string `gorm:"type:text;not null" json:"-"`
	Nonce        string `gorm:"type:text;not null" json:"-"`
	AuthType     string `gorm:"type:varchar(16);not null;default:'password'" json:"auth_type"`
	// Persisted upstream session material. AccessTokenEnc also holds the
	// user-supplied credential when AuthType == "token".
	AccessTokenEnc    string `gorm:"type:text" json:"-"`
	AccessTokenNonce  string `gorm:"type:text" json:"-"`
	RefreshTokenEnc   string `gorm:"type:text" json:"-"`
	RefreshTokenNonce string `gorm:"type:text" json:"-"`
	SessionExpiresAt  int64  `gorm:"not null;default:0" json:"session_expires_at,omitempty"`
	SessionUpdatedAt  int64  `gorm:"not null;default:0" json:"-"`
	LastCheckedAt     int64  `gorm:"not null" json:"last_checked_at"`
	LastError         string `gorm:"type:text" json:"last_error"`
	CreatedAt         int64  `gorm:"not null" json:"created_at"`
	UpdatedAt         int64  `gorm:"not null" json:"updated_at"`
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

// UpstreamAuthTypePassword, UpstreamAuthTypeToken and UpstreamAuthTypeCookie
// are the supported ways an upstream account authenticates.
const (
	UpstreamAuthTypePassword = "password"
	UpstreamAuthTypeToken    = "token"
	UpstreamAuthTypeCookie   = "cookie"
)

// EffectiveUpstreamAuthType normalizes legacy rows that predate the column.
func (a *UpstreamAccount) EffectiveUpstreamAuthType() string {
	switch {
	case a == nil:
		return UpstreamAuthTypePassword
	case a.AuthType == UpstreamAuthTypeToken:
		return UpstreamAuthTypeToken
	case a.AuthType == UpstreamAuthTypeCookie:
		return UpstreamAuthTypeCookie
	default:
		return UpstreamAuthTypePassword
	}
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
