package model

import (
	"testing"

	"gorm.io/gorm"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestIdentityBindCodesSupportQQAndTelegram(t *testing.T) {
	truncateTables(t)

	user := User{Username: "bind-owner", Password: "password", AffCode: "bind-owner"}
	require.NoError(t, DB.Create(&user).Error)

	qqCode, _, err := IssueQQBindCode(user.Id)
	require.NoError(t, err)
	boundId, err := ConsumeQQBindCodeReason(qqCode, "10001")
	require.NoError(t, err)
	assert.Equal(t, user.Id, boundId)
	_, err = ConsumeQQBindCodeReason(qqCode, "10002")
	assert.ErrorIs(t, err, ErrBindCodeUsed)

	tgCode, _, err := IssueTelegramBindCode(user.Id)
	require.NoError(t, err)
	boundId, err = ConsumeTelegramBindCode(tgCode, "5550012345")
	require.NoError(t, err)
	assert.Equal(t, user.Id, boundId)

	var stored User
	require.NoError(t, DB.First(&stored, user.Id).Error)
	assert.Equal(t, "10001", stored.QQId)
	assert.Equal(t, "5550012345", stored.TelegramId)

	var claim ExternalIdentityClaim
	require.NoError(t, DB.Where("provider = ? AND user_id = ?", ExternalIdentityProviderTelegram, user.Id).First(&claim).Error)
	assert.Equal(t, "5550012345", claim.Subject)

	require.NoError(t, ClearTelegramBind(user.Id, ""))
	require.NoError(t, DB.First(&stored, user.Id).Error)
	assert.Empty(t, stored.TelegramId)
	var claims int64
	require.NoError(t, DB.Model(&ExternalIdentityClaim{}).Where("user_id = ?", user.Id).Count(&claims).Error)
	assert.Zero(t, claims)
	assert.Equal(t, "10001", stored.QQId, "clearing Telegram must not touch QQ")
}

func TestIdentityBindCodeRejectsIdentityOwnedByAnotherAccount(t *testing.T) {
	truncateTables(t)

	first := User{Username: "bind-first", Password: "password", AffCode: "bind-first"}
	second := User{Username: "bind-second", Password: "password", AffCode: "bind-second"}
	require.NoError(t, DB.Create(&first).Error)
	require.NoError(t, DB.Create(&second).Error)

	code1, _, err := IssueQQBindCode(first.Id)
	require.NoError(t, err)
	_, err = ConsumeQQBindCodeReason(code1, "20001")
	require.NoError(t, err)

	code2, _, err := IssueQQBindCode(second.Id)
	require.NoError(t, err)
	_, err = ConsumeQQBindCodeReason(code2, "20001")
	assert.ErrorIs(t, err, ErrIdentityAlreadyBound)

	var storedFirst, storedSecond User
	require.NoError(t, DB.First(&storedFirst, first.Id).Error)
	assert.Equal(t, "20001", storedFirst.QQId)
	require.NoError(t, DB.First(&storedSecond, second.Id).Error)
	assert.Empty(t, storedSecond.QQId)
}

func TestTelegramBindCodeRejectsExistingOAuthClaim(t *testing.T) {
	truncateTables(t)

	owner := User{Username: "tg-owner", Password: "password", TelegramId: "7770001", AffCode: "tg-owner"}
	other := User{Username: "tg-other", Password: "password", AffCode: "tg-other"}
	require.NoError(t, DB.Create(&owner).Error)
	require.NoError(t, DB.Create(&other).Error)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return ClaimExternalIdentityWithTx(tx, ExternalIdentityProviderTelegram, owner.TelegramId, owner.Id)
	}))

	code, _, err := IssueTelegramBindCode(other.Id)
	require.NoError(t, err)
	_, err = ConsumeTelegramBindCode(code, "7770001")
	assert.ErrorIs(t, err, ErrIdentityAlreadyBound)
}

func TestInvalidTelegramSubjectIsRejected(t *testing.T) {
	truncateTables(t)

	user := User{Username: "tg-invalid", Password: "password", AffCode: "tg-invalid"}
	require.NoError(t, DB.Create(&user).Error)
	code, _, err := IssueTelegramBindCode(user.Id)
	require.NoError(t, err)
	for _, subject := range []string{"@username", "abc123", ""} {
		_, err = ConsumeTelegramBindCode(code, subject)
		assert.ErrorIs(t, err, ErrInvalidIdentitySubject)
	}
}

func TestTelegramAdminSetTransfersOwnershipAndClaims(t *testing.T) {
	truncateTables(t)

	oldOwner := User{Username: "tg-admin-old", Password: "password", TelegramId: "8880001", AffCode: "tg-admin-old"}
	newOwner := User{Username: "tg-admin-new", Password: "password", AffCode: "tg-admin-new"}
	require.NoError(t, DB.Create(&oldOwner).Error)
	require.NoError(t, DB.Create(&newOwner).Error)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return ClaimExternalIdentityWithTx(tx, ExternalIdentityProviderTelegram, oldOwner.TelegramId, oldOwner.Id)
	}))

	require.NoError(t, SetTelegramBindForAdmin(newOwner.Id, "8880001"))

	var storedOld, storedNew User
	require.NoError(t, DB.First(&storedOld, oldOwner.Id).Error)
	require.NoError(t, DB.First(&storedNew, newOwner.Id).Error)
	assert.Empty(t, storedOld.TelegramId)
	assert.Equal(t, "8880001", storedNew.TelegramId)

	var claim ExternalIdentityClaim
	require.NoError(t, DB.Where("provider = ? AND subject = ?", ExternalIdentityProviderTelegram, "8880001").First(&claim).Error)
	assert.Equal(t, newOwner.Id, claim.UserId)
}
