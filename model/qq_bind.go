package model

import (
	"crypto/rand"
	"errors"
	"math/big"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// QQBindCode 网页生成、机器人核销的一次性绑定码。
// 六位数字，十分钟有效，仅对生成它的用户有效，同一用户同时只有一张有效码。
type QQBindCode struct {
	Code      string `json:"code" gorm:"primaryKey;type:varchar(8)"`
	UserId    int    `json:"user_id" gorm:"index"`
	CreatedAt int64  `json:"created_at"`
	ExpiresAt int64  `json:"expires_at"`
	UsedAt    int64  `json:"used_at"`
}

func (QQBindCode) TableName() string { return "qq_bind_codes" }

func InitQQBindTable() error {
	return DB.AutoMigrate(&QQBindCode{})
}

const (
	qqBindCodeTTL      = 10 * 60
	qqBindCodeCooldown = 20
)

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

// IssueQQBindCode 为用户生成绑定码（幂等：冷却期内返回原码）。
func IssueQQBindCode(userId int) (string, int64, error) {
	now := time.Now().Unix()
	var existing QQBindCode
	err := DB.Where("user_id = ? AND used_at = 0 AND expires_at > ?", userId, now).
		Order("created_at DESC").First(&existing).Error
	if err == nil && now-existing.CreatedAt < qqBindCodeCooldown {
		return existing.Code, existing.ExpiresAt, nil
	}
	// 作废旧码
	DB.Model(&QQBindCode{}).Where("user_id = ? AND used_at = 0", userId).
		Update("expires_at", now)

	for i := 0; i < 8; i++ {
		code, gerr := qqRandomCode()
		if gerr != nil {
			return "", 0, gerr
		}
		exp := now + qqBindCodeTTL
		row := QQBindCode{Code: code, UserId: userId, CreatedAt: now, ExpiresAt: exp}
		if cerr := DB.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; cerr == nil {
			return code, exp, nil
		}
	}
	return "", 0, errors.New("生成绑定码失败，请重试")
}

// ConsumeQQBindCode 机器人核销绑定码：把 qq subject 绑定到码所属的 userId。
// 返回被绑定用户 id。会先解除该 QQ 与其它账号、以及该账号与其它 QQ 的旧绑定。
// 绑定码核销的稳定错误标识（供兼容层翻译成机器人可读的 why）。
var (
	ErrQQCodeInvalid = errors.New("invalid")
	ErrQQCodeUsed    = errors.New("used")
	ErrQQCodeExpired = errors.New("expired")
)

func ConsumeQQBindCode(code, subject string) (int, error) {
	return ConsumeQQBindCodeReason(code, subject)
}

// ConsumeQQBindCodeReason 同 ConsumeQQBindCode，错误为 ErrQQCodeInvalid/Used/Expired。
func ConsumeQQBindCodeReason(code, subject string) (int, error) {
	if code == "" || subject == "" {
		return 0, ErrQQCodeInvalid
	}
	now := time.Now().Unix()
	var rc QQBindCode
	if err := DB.Where("code = ?", code).First(&rc).Error; err != nil {
		return 0, ErrQQCodeInvalid
	}
	if rc.UsedAt != 0 {
		return 0, ErrQQCodeUsed
	}
	if rc.ExpiresAt < now {
		return 0, ErrQQCodeExpired
	}

	err := DB.Transaction(func(tx *gorm.DB) error {
		// 该 QQ 之前绑定的账号解绑
		if err := tx.Model(&User{}).Where("qq_id = ?", subject).
			Update("qq_id", "").Error; err != nil {
			return err
		}
		// 该账号之前的 QQ 直接覆盖即可
		if err := tx.Model(&User{}).Where("id = ?", rc.UserId).
			Update("qq_id", subject).Error; err != nil {
			return err
		}
		return tx.Model(&QQBindCode{}).Where("code = ?", code).
			Update("used_at", now).Error
	})
	if err != nil {
		return 0, err
	}
	return rc.UserId, nil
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

// ClearQQBind 解绑：按 userId 或 subject。
func ClearQQBind(userId int, subject string) error {
	if userId > 0 {
		return DB.Model(&User{}).Where("id = ?", userId).Update("qq_id", "").Error
	}
	if subject != "" {
		return DB.Model(&User{}).Where("qq_id = ?", subject).Update("qq_id", "").Error
	}
	return nil
}

// qqBotConfig 读取机器人接口配置。
func QQBotEnabled() bool {
	return common.OptionMap["qqbot.enabled"] == "true" && common.OptionMap["qqbot.token"] != ""
}

func QQBotToken() string {
	return common.OptionMap["qqbot.token"]
}
