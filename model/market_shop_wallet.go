package model

import (
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// MarketShopWalletSync records every cross-system wallet movement so a retried
// request with the same reference never debits or credits the user twice.
type MarketShopWalletSync struct {
	Id         int    `json:"id" gorm:"primaryKey"`
	Reference  string `json:"reference" gorm:"type:varchar(160);uniqueIndex"`
	UserId     int    `json:"user_id" gorm:"index"`
	DeltaCents int64  `json:"delta_cents"`
	DeltaQuota int64  `json:"delta_quota"`
	CreatedAt  int64  `json:"created_at"`
}

func (MarketShopWalletSync) TableName() string {
	return "market_shop_wallet_syncs"
}

var (
	ErrShopWalletInsufficient = errors.New("insufficient wallet balance")
	ErrShopWalletInvalid      = errors.New("invalid wallet adjustment")
	ErrShopWalletConflict     = errors.New("wallet reference conflicts with another user")
)

func quotaPerUnitInt64() (int64, bool) {
	q := math.Round(common.QuotaPerUnit)
	if q <= 0 || math.Abs(common.QuotaPerUnit-q) > 1e-9 {
		return 0, false
	}
	return int64(q), true
}

// ShopWalletBalanceCents converts the canonical wallet quota into integer CNY
// cents, rounding down so the shop's 2-decimal mirror never overstates funds.
func ShopWalletBalanceCents(quota int64) int64 {
	if quota <= 0 || common.QuotaPerUnit <= 0 {
		return 0
	}
	if qpu, ok := quotaPerUnitInt64(); ok {
		return (quota * 100) / qpu
	}
	return int64(math.Floor(float64(quota) * 100 / common.QuotaPerUnit))
}

func quotaDeltaFromCents(deltaCents int64) int64 {
	if deltaCents == 0 || common.QuotaPerUnit <= 0 {
		return 0
	}
	if qpu, ok := quotaPerUnitInt64(); ok {
		product := deltaCents * qpu
		if product >= 0 {
			return (product + 50) / 100
		}
		return -((-product + 50) / 100)
	}
	return int64(math.Round(float64(deltaCents) * common.QuotaPerUnit / 100))
}

// GetShopWalletBalanceCents reads the canonical wallet balance for a New API user.
func GetShopWalletBalanceCents(userID int) (int64, error) {
	if userID <= 0 {
		return 0, ErrShopWalletInvalid
	}
	var user User
	if err := DB.Select("id", "quota").First(&user, userID).Error; err != nil {
		return 0, err
	}
	return ShopWalletBalanceCents(int64(user.Quota)), nil
}

// AdjustShopWallet applies a signed CNY-cent delta to the canonical quota wallet.
// deltaCents > 0 credits; deltaCents < 0 debits. deltaCents == 0 is a read-only
// balance query and does not create an idempotency record.
func AdjustShopWallet(userID int, deltaCents int64, reference string) (int64, error) {
	if userID <= 0 {
		return 0, ErrShopWalletInvalid
	}
	reference = strings.TrimSpace(reference)
	if deltaCents == 0 {
		return GetShopWalletBalanceCents(userID)
	}
	if deltaCents > 500_000_000_00 || deltaCents < -500_000_000_00 || reference == "" || len(reference) > 160 {
		return 0, ErrShopWalletInvalid
	}
	deltaQuota := quotaDeltaFromCents(deltaCents)
	if deltaQuota == 0 {
		return 0, ErrShopWalletInvalid
	}

	var newCents int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		var existed MarketShopWalletSync
		if err := tx.Where("reference = ?", reference).First(&existed).Error; err == nil {
			if existed.UserId != userID || existed.DeltaCents != deltaCents {
				return ErrShopWalletConflict
			}
			balance, err := getWalletCentsTx(tx, userID)
			if err != nil {
				return err
			}
			newCents = balance
			return nil
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}

		var user User
		if err := lockForUpdate(tx).Select("id", "quota", "status").First(&user, userID).Error; err != nil {
			return err
		}
		if user.Status != common.UserStatusEnabled {
			return ErrShopWalletInvalid
		}
		newQuota := int64(user.Quota) + deltaQuota
		if newQuota < 0 {
			return ErrShopWalletInsufficient
		}
		if newQuota > common.MaxWalletQuota {
			return fmt.Errorf("wallet quota limit exceeded")
		}
		res := tx.Model(&User{}).Where("id = ?", userID).
			Update("quota", gorm.Expr("quota + ?", deltaQuota))
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrShopWalletInvalid
		}
		now := common.GetTimestamp()
		if err := tx.Create(&MarketShopWalletSync{
			Reference:  reference,
			UserId:     userID,
			DeltaCents: deltaCents,
			DeltaQuota: deltaQuota,
			CreatedAt:  now,
		}).Error; err != nil {
			return err
		}
		newCents = ShopWalletBalanceCents(newQuota)
		return nil
	})
	if err != nil {
		return 0, err
	}
	if deltaQuota > 0 {
		if err := cacheIncrUserQuota(userID, deltaQuota); err != nil {
			common.SysLog("failed to sync shop wallet credit to quota cache: " + err.Error())
		}
	} else if deltaQuota < 0 {
		if err := cacheDecrUserQuota(userID, -deltaQuota); err != nil {
			common.SysLog("failed to sync shop wallet debit to quota cache: " + err.Error())
		}
	}
	return newCents, nil
}

func getWalletCentsTx(tx *gorm.DB, userID int) (int64, error) {
	var user User
	if err := tx.Select("id", "quota").First(&user, userID).Error; err != nil {
		return 0, err
	}
	return ShopWalletBalanceCents(int64(user.Quota)), nil
}
