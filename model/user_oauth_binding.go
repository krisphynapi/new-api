package model

import (
	"errors"
	"fmt"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
	"gorm.io/gorm"
)

// UserOAuthBinding stores the binding relationship between users and custom OAuth providers
type UserOAuthBinding struct {
	Id             int       `json:"id" gorm:"primaryKey"`
	UserId         int       `json:"user_id" gorm:"not null;uniqueIndex:ux_user_provider"`                                    // User ID - one binding per user per provider
	ProviderId     int       `json:"provider_id" gorm:"not null;uniqueIndex:ux_user_provider;uniqueIndex:ux_provider_userid"` // Custom OAuth provider ID
	ProviderUserId string    `json:"provider_user_id" gorm:"type:varchar(256);not null;uniqueIndex:ux_provider_userid"`       // User ID from OAuth provider - one OAuth account per provider
	CreatedAt      time.Time `json:"created_at"`
}

func (UserOAuthBinding) TableName() string {
	return "user_oauth_bindings"
}

// GetUserOAuthBindingsByUserId returns all OAuth bindings for a user
func GetUserOAuthBindingsByUserId(userId int) ([]*UserOAuthBinding, error) {
	var bindings []*UserOAuthBinding
	err := DB.Where("user_id = ?", userId).Find(&bindings).Error
	return bindings, err
}

func countUserBuiltinOAuthBindings(user *User) int {
	if user == nil {
		return 0
	}
	n := 0
	for _, id := range []string{
		user.GitHubId,
		user.TelegramId,
		user.WeChatId,
		user.OidcId,
		user.DiscordId,
		user.LinuxDOId,
	} {
		if id != "" {
			n++
		}
	}
	return n
}

const userOAuthComplianceCacheTTL = 30 * time.Second

type userOAuthComplianceKey struct {
	db     *gorm.DB
	userId int
}

type userOAuthComplianceEntry struct {
	createdAt    int64
	bindingCount int
	expiresAt    time.Time
}

var (
	userOAuthComplianceCache  sync.Map
	userOAuthComplianceFlight singleflight.Group
)

func userOAuthComplianceFlightKey(db *gorm.DB, userId int) string {
	return fmt.Sprintf("%p:%d", db, userId)
}

// InvalidateUserOAuthComplianceCache clears cached OAuth compliance metadata for userId
// (or all entries when userId <= 0).
func InvalidateUserOAuthComplianceCache(userId int) {
	if userId <= 0 {
		userOAuthComplianceCache.Range(func(k, _ any) bool {
			userOAuthComplianceCache.Delete(k)
			return true
		})
		return
	}
	userOAuthComplianceCache.Delete(userOAuthComplianceKey{db: DB, userId: userId})
	userOAuthComplianceFlight.Forget(userOAuthComplianceFlightKey(DB, userId))
}

// CheckUserOAuthCompliance reports whether userId satisfies the OAuth binding requirement.
// Results are cached briefly per user to avoid repeated DB lookups on the relay hot path.
func CheckUserOAuthCompliance(userId int, requiredSince int64) (bool, error) {
	if userId <= 0 {
		return false, errors.New("invalid userId")
	}
	db := DB
	key := userOAuthComplianceKey{db: db, userId: userId}
	var entry userOAuthComplianceEntry
	if v, ok := userOAuthComplianceCache.Load(key); ok {
		cached := v.(userOAuthComplianceEntry)
		if time.Now().Before(cached.expiresAt) {
			entry = cached
			enforce := requiredSince == 0 || entry.createdAt >= requiredSince
			return !enforce || entry.bindingCount > 0, nil
		}
	}
	res, err, _ := userOAuthComplianceFlight.Do(userOAuthComplianceFlightKey(db, userId), func() (any, error) {
		user, err := GetUserById(userId, false)
		if err != nil {
			return nil, err
		}
		n := countUserBuiltinOAuthBindings(user)
		if n == 0 {
			var customCount int64
			if err := db.Model(&UserOAuthBinding{}).Where("user_id = ?", userId).Count(&customCount).Error; err != nil {
				return nil, err
			}
			n += int(customCount)
		}
		loaded := userOAuthComplianceEntry{
			createdAt:    user.CreatedAt,
			bindingCount: n,
			expiresAt:    time.Now().Add(userOAuthComplianceCacheTTL),
		}
		userOAuthComplianceCache.Store(key, loaded)
		return loaded, nil
	})
	if err != nil {
		return false, err
	}
	entry = res.(userOAuthComplianceEntry)
	enforce := requiredSince == 0 || entry.createdAt >= requiredSince
	return !enforce || entry.bindingCount > 0, nil
}

// GetUserOAuthBindingCount 统计用户已绑定的 OAuth 数量。
// 内置 OAuth（GitHub / Telegram / WeChat / OIDC / Discord / LinuxDO）存于 users 表列，
// 自定义 OAuth 存于 user_oauth_bindings 表，二者需一并计入，否则会漏算内置绑定。
func GetUserOAuthBindingCount(userId int) (int, error) {
	user, err := GetUserById(userId, false)
	if err != nil {
		return 0, err
	}
	n := countUserBuiltinOAuthBindings(user)
	custom, err := GetUserOAuthBindingsByUserId(userId)
	if err != nil {
		return n, err
	}
	return n + len(custom), nil
}

// GetUserOAuthBinding returns a specific binding for a user and provider
func GetUserOAuthBinding(userId, providerId int) (*UserOAuthBinding, error) {
	var binding UserOAuthBinding
	err := DB.Where("user_id = ? AND provider_id = ?", userId, providerId).First(&binding).Error
	if err != nil {
		return nil, err
	}
	return &binding, nil
}

// GetUserByOAuthBinding finds a user by provider ID and provider user ID
func GetUserByOAuthBinding(providerId int, providerUserId string) (*User, error) {
	var binding UserOAuthBinding
	err := DB.Where("provider_id = ? AND provider_user_id = ?", providerId, providerUserId).First(&binding).Error
	if err != nil {
		return nil, err
	}

	var user User
	err = DB.First(&user, binding.UserId).Error
	if err != nil {
		return nil, err
	}
	return &user, nil
}

// IsProviderUserIdTaken checks if a provider user ID is already bound to any user
func IsProviderUserIdTaken(providerId int, providerUserId string) bool {
	var count int64
	DB.Model(&UserOAuthBinding{}).Where("provider_id = ? AND provider_user_id = ?", providerId, providerUserId).Count(&count)
	return count > 0
}

// CreateUserOAuthBinding creates a new OAuth binding
func CreateUserOAuthBinding(binding *UserOAuthBinding) error {
	if binding.UserId == 0 {
		return errors.New("user ID is required")
	}
	if binding.ProviderId == 0 {
		return errors.New("provider ID is required")
	}
	if binding.ProviderUserId == "" {
		return errors.New("provider user ID is required")
	}

	// Check if this provider user ID is already taken
	if IsProviderUserIdTaken(binding.ProviderId, binding.ProviderUserId) {
		return errors.New("this OAuth account is already bound to another user")
	}

	binding.CreatedAt = time.Now()
	err := DB.Create(binding).Error
	if err == nil {
		InvalidateUserOAuthComplianceCache(binding.UserId)
	}
	return err
}

// CreateUserOAuthBindingWithTx creates a new OAuth binding within a transaction
func CreateUserOAuthBindingWithTx(tx *gorm.DB, binding *UserOAuthBinding) error {
	if binding.UserId == 0 {
		return errors.New("user ID is required")
	}
	if binding.ProviderId == 0 {
		return errors.New("provider ID is required")
	}
	if binding.ProviderUserId == "" {
		return errors.New("provider user ID is required")
	}

	// Check if this provider user ID is already taken (use tx to check within the same transaction)
	var count int64
	tx.Model(&UserOAuthBinding{}).Where("provider_id = ? AND provider_user_id = ?", binding.ProviderId, binding.ProviderUserId).Count(&count)
	if count > 0 {
		return errors.New("this OAuth account is already bound to another user")
	}

	binding.CreatedAt = time.Now()
	err := tx.Create(binding).Error
	if err == nil {
		InvalidateUserOAuthComplianceCache(binding.UserId)
	}
	return err
}

// UpdateUserOAuthBinding updates an existing OAuth binding (e.g., rebind to different OAuth account)
func UpdateUserOAuthBinding(userId, providerId int, newProviderUserId string) error {
	// Check if the new provider user ID is already taken by another user
	var existingBinding UserOAuthBinding
	err := DB.Where("provider_id = ? AND provider_user_id = ?", providerId, newProviderUserId).First(&existingBinding).Error
	if err == nil && existingBinding.UserId != userId {
		return errors.New("this OAuth account is already bound to another user")
	}

	// Check if user already has a binding for this provider
	var binding UserOAuthBinding
	err = DB.Where("user_id = ? AND provider_id = ?", userId, providerId).First(&binding).Error
	if err != nil {
		// No existing binding, create new one
		return CreateUserOAuthBinding(&UserOAuthBinding{
			UserId:         userId,
			ProviderId:     providerId,
			ProviderUserId: newProviderUserId,
		})
	}

	// Update existing binding
	err = DB.Model(&binding).Update("provider_user_id", newProviderUserId).Error
	if err == nil {
		InvalidateUserOAuthComplianceCache(userId)
	}
	return err
}

// DeleteUserOAuthBinding deletes an OAuth binding
func DeleteUserOAuthBinding(userId, providerId int) error {
	err := DB.Where("user_id = ? AND provider_id = ?", userId, providerId).Delete(&UserOAuthBinding{}).Error
	if err == nil {
		InvalidateUserOAuthComplianceCache(userId)
	}
	return err
}

func deleteUserOAuthBindingsByUserId(tx *gorm.DB, userId int) error {
	err := tx.Where("user_id = ?", userId).Delete(&UserOAuthBinding{}).Error
	if err == nil {
		InvalidateUserOAuthComplianceCache(userId)
	}
	return err
}

// GetBindingCountByProviderId returns the number of bindings for a provider
func GetBindingCountByProviderId(providerId int) (int64, error) {
	var count int64
	err := DB.Model(&UserOAuthBinding{}).Where("provider_id = ?", providerId).Count(&count).Error
	return count, err
}
