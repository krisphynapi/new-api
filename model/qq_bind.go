package model

import (
	"crypto/rand"
	"errors"
	"math/big"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	IdentityProviderQQ       = "qq"
	IdentityProviderTelegram = "telegram"

	qqBindCodeTTL      = 10 * 60
	qqBindCodeCooldown = 20
)

// IdentityBindCode 网页生成、机器人核销的一次性身份绑定码。
// 六位数字，十分钟有效，仅对生成它的用户有效，同一用户在同一平台同时只有一张有效码。
type IdentityBindCode struct {
	Id        int64  `json:"id" gorm:"primaryKey"`
	Provider  string `json:"provider" gorm:"type:varchar(16);not null;uniqueIndex:idx_identity_bind_provider_code,priority:1"`
	Code      string `json:"code" gorm:"type:varchar(8);not null;uniqueIndex:idx_identity_bind_provider_code,priority:2"`
	UserId    int    `json:"user_id" gorm:"index"`
	CreatedAt int64  `json:"created_at"`
	ExpiresAt int64  `json:"expires_at"`
	UsedAt    int64  `json:"used_at"`
}

func (IdentityBindCode) TableName() string { return "identity_bind_codes" }

func InitQQBindTable() error {
	return DB.AutoMigrate(&IdentityBindCode{})
}

var (
	ErrBindCodeInvalid          = errors.New("invalid")
	ErrBindCodeUsed             = errors.New("used")
	ErrBindCodeExpired          = errors.New("expired")
	ErrQQCodeInvalid            = ErrBindCodeInvalid
	ErrQQCodeUsed               = ErrBindCodeUsed
	ErrQQCodeExpired            = ErrBindCodeExpired
	ErrIdentityAlreadyBound     = errors.New("该身份已绑定其他账号，请先解绑")
	ErrInvalidIdentitySubject   = errors.New("身份标识格式不正确")
	ErrIdentityProviderInvalid  = errors.New("不支持的绑定类型")
	ErrIdentityAccountDifferent = errors.New("该账号已绑定其他身份，请先解绑")
)

func normalizeIdentityProvider(provider string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case IdentityProviderQQ:
		return IdentityProviderQQ, nil
	case IdentityProviderTelegram:
		return IdentityProviderTelegram, nil
	default:
		return "", ErrIdentityProviderInvalid
	}
}

// NormalizeIdentitySubject trims and validates a provider subject.
// Telegram identity is always the numeric Telegram user id (not @username or chat id).
func NormalizeIdentitySubject(provider, subject string) (string, error) {
	provider, err := normalizeIdentityProvider(provider)
	if err != nil {
		return "", err
	}
	subject = strings.TrimSpace(subject)
	if subject == "" {
		return "", ErrInvalidIdentitySubject
	}
	if provider == IdentityProviderTelegram {
		if len(subject) > 20 {
			return "", ErrInvalidIdentitySubject
		}
		for _, r := range subject {
			if r < '0' || r > '9' {
				return "", ErrInvalidIdentitySubject
			}
		}
	}
	return subject, nil
}

func identityColumn(provider string) string {
	if provider == IdentityProviderTelegram {
		return "telegram_id"
	}
	return "qq_id"
}

func identityValue(user *User, provider string) string {
	if provider == IdentityProviderTelegram {
		return user.TelegramId
	}
	return user.QQId
}

func qqRandomCode() (string, error) {
	// 6 位数字，首位不含 0
	buf := make([]byte, 6)
	for i := range buf {
		max := int64(10)
		if i == 0 {
			max = 9
		}
		n, err := rand.Int(rand.Reader, big.NewInt(max))
		if err != nil {
			return "", err
		}
		d := n.Int64()
		if i == 0 {
			d += 1 // 1..9
		}
		buf[i] = byte('0' + d)
	}
	return string(buf), nil
}

// IssueIdentityBindCode 为用户生成指定平台的绑定码（幂等：冷却期内返回原码）。
func IssueIdentityBindCode(provider string, userId int) (string, int64, error) {
	provider, err := normalizeIdentityProvider(provider)
	if err != nil {
		return "", 0, err
	}
	now := time.Now().Unix()
	var existing IdentityBindCode
	err = DB.Where("provider = ? AND user_id = ? AND used_at = 0 AND expires_at > ?", provider, userId, now).
		Order("created_at DESC").First(&existing).Error
	if err == nil && now-existing.CreatedAt < qqBindCodeCooldown {
		return existing.Code, existing.ExpiresAt, nil
	}
	// 作废旧码
	DB.Model(&IdentityBindCode{}).Where("provider = ? AND user_id = ? AND used_at = 0", provider, userId).
		Update("expires_at", now)

	for i := 0; i < 8; i++ {
		code, gerr := qqRandomCode()
		if gerr != nil {
			return "", 0, gerr
		}
		exp := now + qqBindCodeTTL
		row := IdentityBindCode{Provider: provider, Code: code, UserId: userId, CreatedAt: now, ExpiresAt: exp}
		result := DB.Clauses(clause.OnConflict{DoNothing: true}).Create(&row)
		if result.Error == nil && result.RowsAffected == 1 {
			return code, exp, nil
		}
	}
	return "", 0, errors.New("生成绑定码失败，请重试")
}

func IssueQQBindCode(userId int) (string, int64, error) {
	return IssueIdentityBindCode(IdentityProviderQQ, userId)
}

func IssueTelegramBindCode(userId int) (string, int64, error) {
	return IssueIdentityBindCode(IdentityProviderTelegram, userId)
}

// ConsumeIdentityBindCode 机器人核销绑定码：把 subject 绑定到码所属的 userId。
// 同一身份已属于其他账号时拒绝绑定，需先解绑或由管理员强制改绑。
func ConsumeIdentityBindCode(provider, code, subject string) (int, error) {
	provider, err := normalizeIdentityProvider(provider)
	if err != nil {
		return 0, err
	}
	code = strings.TrimSpace(code)
	subject, err = NormalizeIdentitySubject(provider, subject)
	if err != nil {
		return 0, err
	}
	if code == "" {
		return 0, ErrBindCodeInvalid
	}
	now := time.Now().Unix()
	var rc IdentityBindCode
	if err := DB.Where("provider = ? AND code = ?", provider, code).First(&rc).Error; err != nil {
		return 0, ErrBindCodeInvalid
	}
	if rc.UsedAt != 0 {
		return 0, ErrBindCodeUsed
	}
	if rc.ExpiresAt < now {
		return 0, ErrBindCodeExpired
	}

	column := identityColumn(provider)
	err = DB.Transaction(func(tx *gorm.DB) error {
		// 先抢占绑定码，防止并发重复核销。
		used := tx.Model(&IdentityBindCode{}).
			Where("id = ? AND used_at = 0", rc.Id).
			Update("used_at", now)
		if used.Error != nil {
			return used.Error
		}
		if used.RowsAffected != 1 {
			return ErrBindCodeUsed
		}

		var target User
		if err := tx.First(&target, rc.UserId).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrBindCodeInvalid
			}
			return err
		}
		current := identityValue(&target, provider)
		if current != "" && current != subject {
			return ErrIdentityAccountDifferent
		}

		var owner User
		ownerErr := tx.Where(column+" = ? AND id <> ?", subject, rc.UserId).First(&owner).Error
		if ownerErr == nil {
			return ErrIdentityAlreadyBound
		}
		if !errors.Is(ownerErr, gorm.ErrRecordNotFound) {
			return ownerErr
		}

		if provider == IdentityProviderTelegram {
			if err := ClaimExternalIdentityWithTx(tx, ExternalIdentityProviderTelegram, subject, rc.UserId); err != nil {
				if errors.Is(err, ErrExternalIdentityAlreadyClaimed) {
					return ErrIdentityAlreadyBound
				}
				return err
			}
		}

		if current == subject {
			return nil
		}
		updated := tx.Model(&User{}).
			Where("id = ? AND COALESCE("+column+", '') IN ('', ?)", rc.UserId, subject).
			Update(column, subject)
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return ErrIdentityAlreadyBound
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return rc.UserId, nil
}

func ConsumeQQBindCode(code, subject string) (int, error) {
	return ConsumeQQBindCodeReason(code, subject)
}

// ConsumeQQBindCodeReason 同 ConsumeQQBindCode，错误为 ErrQQCodeInvalid/Used/Expired。
func ConsumeQQBindCodeReason(code, subject string) (int, error) {
	return ConsumeIdentityBindCode(IdentityProviderQQ, code, subject)
}

func ConsumeTelegramBindCode(code, subject string) (int, error) {
	return ConsumeIdentityBindCode(IdentityProviderTelegram, code, subject)
}

// GetUserByIdentity 依平台身份查绑定的用户。
func GetUserByIdentity(provider, subject string) (*User, error) {
	provider, err := normalizeIdentityProvider(provider)
	if err != nil {
		return nil, err
	}
	subject, err = NormalizeIdentitySubject(provider, subject)
	if err != nil {
		return nil, err
	}
	if provider == IdentityProviderTelegram {
		return GetUserByTelegramID(subject)
	}
	return GetUserByQQId(subject)
}

// GetUserByQQId 依 QQ 号查绑定的用户。
func GetUserByQQId(subject string) (*User, error) {
	if subject == "" {
		return nil, errors.New("QQ 号为空")
	}
	var u User
	if err := DB.Where("qq_id = ?", subject).First(&u).Error; err != nil {
		return nil, err
	}
	return &u, nil
}

// ClearIdentityBind 解绑：按 userId 或 subject。
func ClearIdentityBind(provider string, userId int, subject string) error {
	provider, err := normalizeIdentityProvider(provider)
	if err != nil {
		return err
	}
	column := identityColumn(provider)
	return DB.Transaction(func(tx *gorm.DB) error {
		if provider == IdentityProviderTelegram {
			if userId > 0 {
				if err := ReleaseExternalIdentityWithTx(tx, ExternalIdentityProviderTelegram, userId); err != nil {
					return err
				}
			} else if subject != "" {
				subject, err = NormalizeIdentitySubject(provider, subject)
				if err != nil {
					return err
				}
				var owners []User
				if err := tx.Select("id").Where(column+" = ?", subject).Find(&owners).Error; err != nil {
					return err
				}
				for _, owner := range owners {
					if err := ReleaseExternalIdentityWithTx(tx, ExternalIdentityProviderTelegram, owner.Id); err != nil {
						return err
					}
				}
			}
		}
		if userId > 0 {
			return tx.Model(&User{}).Where("id = ?", userId).Update(column, "").Error
		}
		if subject != "" {
			return tx.Model(&User{}).Where(column+" = ?", subject).Update(column, "").Error
		}
		return nil
	})
}

// ClearQQBind 解绑 QQ：按 userId 或 subject。
func ClearQQBind(userId int, subject string) error {
	return ClearIdentityBind(IdentityProviderQQ, userId, subject)
}

// ClearTelegramBind 解绑 Telegram：按 userId 或 subject，同时释放 OAuth 身份声明。
func ClearTelegramBind(userId int, subject string) error {
	return ClearIdentityBind(IdentityProviderTelegram, userId, subject)
}

// SetTelegramBindForAdmin 管理员强制为指定用户绑定 Telegram（会清理其他用户上的同一身份）。
func SetTelegramBindForAdmin(userId int, rawSubject string) error {
	subject, err := NormalizeIdentitySubject(IdentityProviderTelegram, rawSubject)
	if err != nil {
		return err
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var user User
		if err := tx.First(&user, userId).Error; err != nil {
			return err
		}
		var others []User
		if err := tx.Select("id").Where("telegram_id = ? AND id <> ?", subject, userId).Find(&others).Error; err != nil {
			return err
		}
		for _, other := range others {
			if err := tx.Model(&User{}).Where("id = ?", other.Id).Update("telegram_id", "").Error; err != nil {
				return err
			}
			if err := ReleaseExternalIdentityWithTx(tx, ExternalIdentityProviderTelegram, other.Id); err != nil {
				return err
			}
		}
		// Free this user's previous Telegram slot/claim before claiming the new identity.
		if err := tx.Where("provider = ? AND user_id = ?", ExternalIdentityProviderTelegram, userId).
			Delete(&ExternalIdentityClaim{}).Error; err != nil {
			return err
		}
		if err := tx.Where("provider = ? AND subject = ? AND user_id <> ?", ExternalIdentityProviderTelegram, subject, userId).
			Delete(&ExternalIdentityClaim{}).Error; err != nil {
			return err
		}
		if err := ClaimExternalIdentityWithTx(tx, ExternalIdentityProviderTelegram, subject, userId); err != nil {
			return err
		}
		return tx.Model(&User{}).Where("id = ?", userId).Update("telegram_id", subject).Error
	})
}

// QQ 机器人配置。
func QQBotEnabled() bool {
	return common.OptionMap["qqbot.enabled"] == "true" && common.OptionMap["qqbot.token"] != ""
}

func QQBotToken() string {
	return common.OptionMap["qqbot.token"]
}

// Telegram 机器人配置。复用 Telegram 登录组件已有的 Bot Token / Bot Username，
// 显式配置 telegrambot.enabled=false 可关闭机器人接口。
func TelegramBotEnabled() bool {
	token := TelegramBotToken()
	if token == "" {
		return false
	}
	if v, ok := common.OptionMap["telegrambot.enabled"]; ok && strings.TrimSpace(v) != "" {
		return strings.EqualFold(strings.TrimSpace(v), "true")
	}
	return true
}

func TelegramBotToken() string {
	return strings.TrimSpace(common.TelegramBotToken)
}

func TelegramBotUsername() string {
	return strings.TrimLeft(strings.TrimSpace(common.TelegramBotName), "@")
}
