package model

import (
	"time"

	"github.com/QuantumNous/new-api/common"
)

// ChannelUpstreamCredential stores encrypted credentials used to log into an
// upstream console (NewAPI/Sub2API) and rotate its API key automatically.
// Plaintext credentials are never persisted: Username/Password hold AES-GCM
// ciphertext produced by common.EncryptCredential, with Nonce as the base64
// nonce. KeyID is the upstream key currently bound to the channel.
type ChannelUpstreamCredential struct {
	ID           int    `gorm:"primaryKey" json:"id"`
	ChannelID    int    `gorm:"uniqueIndex:idx_cuc_channel;not null" json:"channel_id"`
	UpstreamType string `gorm:"type:varchar(32);not null" json:"upstream_type"`
	BaseURL      string `gorm:"type:text;not null" json:"base_url"`
	UsernameEnc  string `gorm:"type:text;not null" json:"username_enc"`
	PasswordEnc  string `gorm:"type:text;not null" json:"password_enc"`
	Nonce        string `gorm:"type:text;not null" json:"nonce"`
	KeyID        string `gorm:"type:varchar(128)" json:"key_id"`
	RotateHours  int    `gorm:"not null" json:"rotate_hours"`
	LastRotateAt int64  `gorm:"not null" json:"last_rotate_at"`
	CreatedAt    int64  `gorm:"not null" json:"created_at"`
	UpdatedAt    int64  `gorm:"not null" json:"updated_at"`
}

func (c *ChannelUpstreamCredential) TableName() string {
	return "channel_upstream_credentials"
}

// InitChannelUpstreamCredential registers the table at startup. Two layers:
// migrateDB() also lists it; this init covers injected-DB test environments.
func InitChannelUpstreamCredential() error {
	if DB == nil || !common.IsMasterNode {
		return nil
	}
	if DB.Migrator().HasTable(&ChannelUpstreamCredential{}) {
		return nil
	}
	return DB.AutoMigrate(&ChannelUpstreamCredential{})
}

// GetUpstreamCredentialByChannel returns the credential bound to a channel.
func GetUpstreamCredentialByChannel(channelID int) (*ChannelUpstreamCredential, error) {
	var c ChannelUpstreamCredential
	err := DB.Where("channel_id = ?", channelID).First(&c).Error
	if err != nil {
		return nil, err
	}
	return &c, nil
}

// ListDueUpstreamCredentials returns active rotation credentials whose next
// rotation time has arrived (last_rotate_at + rotate_hours <= now).
func ListDueUpstreamCredentials(now time.Time) ([]*ChannelUpstreamCredential, error) {
	var items []*ChannelUpstreamCredential
	cutoff := now.Unix()
	err := DB.Where("rotate_hours > 0 AND last_rotate_at + rotate_hours * 3600 <= ?", cutoff).
		Find(&items).Error
	if err != nil {
		return nil, err
	}
	return items, nil
}

// SaveUpsertUpstreamCredential creates or updates a credential for a channel.
func SaveUpsertUpstreamCredential(c *ChannelUpstreamCredential) error {
	c.UpdatedAt = time.Now().Unix()
	if c.CreatedAt == 0 {
		c.CreatedAt = c.UpdatedAt
	}
	return DB.Save(c).Error
}

// DeleteUpstreamCredentialByChannel removes the credential for a channel.
func DeleteUpstreamCredentialByChannel(channelID int) error {
	return DB.Where("channel_id = ?", channelID).Delete(&ChannelUpstreamCredential{}).Error
}
