package model

import (
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
)

const (
	UserGroupRatioSourceUserOverride      = "user_override"
	UserGroupRatioSourceUserGroupOverride = "user_group_override"
	UserGroupRatioSourceGroup             = "group_ratio"

	userGroupRatioOverrideCacheTTL = 5 * time.Second
)

// UserGroupRatioOverride stores a per-user billing multiplier override for a
// single group. It is intentionally independent from users.group: changing an
// override never moves the user into another user group.
type UserGroupRatioOverride struct {
	Id        int        `json:"id" gorm:"primaryKey"`
	UserId    int        `json:"user_id" gorm:"not null;uniqueIndex:idx_user_group_ratio_override,priority:1;index"`
	GroupName string     `json:"group_name" gorm:"type:varchar(64);not null;uniqueIndex:idx_user_group_ratio_override,priority:2"`
	Ratio     float64    `json:"ratio" gorm:"type:decimal(12,6);not null;default:0"`
	Enabled   bool       `json:"enabled" gorm:"not null;default:true"`
	ExpiresAt *time.Time `json:"expires_at" gorm:"index"`
	Note      string     `json:"note" gorm:"type:varchar(255);not null;default:''"`
	CreatedBy int        `json:"created_by" gorm:"not null;default:0"`
	CreatedAt time.Time  `json:"created_at"`
	UpdatedAt time.Time  `json:"updated_at"`
}

// EffectiveGroupRatio is the final billing multiplier and its source.
type EffectiveGroupRatio struct {
	Ratio             float64
	GroupSpecialRatio float64
	HasSpecialRatio   bool
	Source            string
}

type userGroupRatioOverrideCacheEntry struct {
	Ratio     float64
	ExpiresAt *time.Time
}

var userGroupRatioOverrideCache = struct {
	mu       sync.Mutex
	loadedAt time.Time
	entries  map[int]map[string]userGroupRatioOverrideCacheEntry
}{}

func loadUserGroupRatioOverrideCache() map[int]map[string]userGroupRatioOverrideCacheEntry {
	userGroupRatioOverrideCache.mu.Lock()
	defer userGroupRatioOverrideCache.mu.Unlock()

	now := time.Now()
	if !userGroupRatioOverrideCache.loadedAt.IsZero() &&
		now.Sub(userGroupRatioOverrideCache.loadedAt) < userGroupRatioOverrideCacheTTL {
		return userGroupRatioOverrideCache.entries
	}

	entries := make(map[int]map[string]userGroupRatioOverrideCacheEntry)
	if DB != nil {
		var rows []UserGroupRatioOverride
		if err := DB.Where("enabled = ?", true).Find(&rows).Error; err != nil {
			common.SysError("failed to load user group ratio overrides: " + err.Error())
			// Keep the previous snapshot if one exists, and avoid spamming the
			// database on every request while an outage is in progress.
			userGroupRatioOverrideCache.loadedAt = now
			if userGroupRatioOverrideCache.entries != nil {
				return userGroupRatioOverrideCache.entries
			}
			userGroupRatioOverrideCache.entries = entries
			return entries
		}
		for _, row := range rows {
			byGroup, ok := entries[row.UserId]
			if !ok {
				byGroup = make(map[string]userGroupRatioOverrideCacheEntry)
				entries[row.UserId] = byGroup
			}
			var expiresAt *time.Time
			if row.ExpiresAt != nil {
				t := *row.ExpiresAt
				expiresAt = &t
			}
			byGroup[row.GroupName] = userGroupRatioOverrideCacheEntry{
				Ratio:     row.Ratio,
				ExpiresAt: expiresAt,
			}
		}
	}

	userGroupRatioOverrideCache.entries = entries
	userGroupRatioOverrideCache.loadedAt = now
	return entries
}

// InvalidateUserGroupRatioOverrideCache makes the current process reload the
// table on its next lookup. Other API instances pick up changes within the
// cache TTL.
func InvalidateUserGroupRatioOverrideCache() {
	userGroupRatioOverrideCache.mu.Lock()
	userGroupRatioOverrideCache.loadedAt = time.Time{}
	userGroupRatioOverrideCache.entries = nil
	userGroupRatioOverrideCache.mu.Unlock()
}

// GetUserGroupRatioOverride returns an active per-user override for a group.
func GetUserGroupRatioOverride(userID int, groupName string) (float64, bool) {
	if userID <= 0 || groupName == "" {
		return 0, false
	}
	entries := loadUserGroupRatioOverrideCache()
	byGroup, ok := entries[userID]
	if !ok {
		return 0, false
	}
	rule, ok := byGroup[groupName]
	if !ok {
		return 0, false
	}
	if rule.ExpiresAt != nil && !time.Now().Before(*rule.ExpiresAt) {
		return 0, false
	}
	return rule.Ratio, true
}

// ResolveEffectiveGroupRatio resolves the final group ratio in priority order:
// per-user override -> existing user-group override -> base group ratio.
func ResolveEffectiveGroupRatio(userID int, userGroup, usingGroup string) EffectiveGroupRatio {
	if ratio, ok := GetUserGroupRatioOverride(userID, usingGroup); ok {
		return EffectiveGroupRatio{
			Ratio:             ratio,
			GroupSpecialRatio: ratio,
			HasSpecialRatio:   true,
			Source:            UserGroupRatioSourceUserOverride,
		}
	}
	if ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, usingGroup); ok {
		return EffectiveGroupRatio{
			Ratio:             ratio,
			GroupSpecialRatio: ratio,
			HasSpecialRatio:   true,
			Source:            UserGroupRatioSourceUserGroupOverride,
		}
	}
	return EffectiveGroupRatio{
		Ratio:             ratio_setting.GetGroupRatio(usingGroup),
		GroupSpecialRatio: -1,
		HasSpecialRatio:   false,
		Source:            UserGroupRatioSourceGroup,
	}
}

// ListUserGroupRatioOverrides lists overrides for one user (or all users when
// userID is zero).
func ListUserGroupRatioOverrides(userID int) ([]UserGroupRatioOverride, error) {
	rows := make([]UserGroupRatioOverride, 0)
	if DB == nil {
		return rows, fmt.Errorf("database is not initialized")
	}
	query := DB.Model(&UserGroupRatioOverride{}).Order("group_name asc, id asc")
	if userID > 0 {
		query = query.Where("user_id = ?", userID)
	}
	if err := query.Find(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// SaveUserGroupRatioOverride creates or updates one (user, group) rule.
func SaveUserGroupRatioOverride(record *UserGroupRatioOverride) error {
	if record == nil {
		return errors.New("override is required")
	}
	if DB == nil {
		return fmt.Errorf("database is not initialized")
	}

	var existing UserGroupRatioOverride
	err := DB.Where("user_id = ? AND group_name = ?", record.UserId, record.GroupName).
		First(&existing).Error
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		if err := DB.Create(record).Error; err != nil {
			return err
		}
	case err != nil:
		return err
	default:
		existing.Ratio = record.Ratio
		existing.Enabled = record.Enabled
		existing.ExpiresAt = record.ExpiresAt
		existing.Note = record.Note
		if err := DB.Save(&existing).Error; err != nil {
			return err
		}
		*record = existing
	}
	InvalidateUserGroupRatioOverrideCache()
	return nil
}

func DeleteUserGroupRatioOverride(id int) error {
	if DB == nil {
		return fmt.Errorf("database is not initialized")
	}
	result := DB.Delete(&UserGroupRatioOverride{}, id)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	InvalidateUserGroupRatioOverrideCache()
	return nil
}
