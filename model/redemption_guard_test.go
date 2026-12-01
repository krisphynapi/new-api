package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRedemptionGuardTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(
		&User{}, &Token{}, &Redemption{}, &TopUp{}, &Log{},
	))
	DB = db
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	InitColumnNamesForTest()
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
	return db
}

// spec 339：管理员建了大额兑换码自己兑 —— 必须被拒。
func TestRedeemRejectsOwnCode(t *testing.T) {
	setupRedemptionGuardTestDB(t)
	creator := &User{Username: "admin-creator", Status: common.UserStatusEnabled, AffCode: "aff-r1"}
	require.NoError(t, DB.Create(creator).Error)
	code := &Redemption{
		UserId: creator.Id, Key: "OWNCODE", Quota: 5000000,
		Status: common.RedemptionCodeStatusEnabled,
	}
	require.NoError(t, DB.Create(code).Error)

	_, err := Redeem("OWNCODE", creator.Id)
	assert.Error(t, err, "创建人不能兑换自己创建的码")
	// 码必须仍是可用状态，不能被消耗
	var got Redemption
	require.NoError(t, DB.Where("key=?", "OWNCODE").First(&got).Error)
	assert.Equal(t, common.RedemptionCodeStatusEnabled, got.Status)
	var u User
	require.NoError(t, DB.First(&u, creator.Id).Error)
	assert.Equal(t, 0, u.Quota, "额度没有被加上")
}

// 别人兑换正常可用（不影响正常业务）。
func TestRedeemAllowsOtherUser(t *testing.T) {
	setupRedemptionGuardTestDB(t)
	creator := &User{Username: "creator2", Status: common.UserStatusEnabled, AffCode: "aff-r2"}
	other := &User{Username: "redeemer", Status: common.UserStatusEnabled, AffCode: "aff-r3"}
	require.NoError(t, DB.Create(creator).Error)
	require.NoError(t, DB.Create(other).Error)
	require.NoError(t, DB.Create(&Redemption{
		UserId: creator.Id, Key: "OTHERCODE", Quota: 100000,
		Status: common.RedemptionCodeStatusEnabled,
	}).Error)
	quota, err := Redeem("OTHERCODE", other.Id)
	require.NoError(t, err)
	assert.Equal(t, 100000, quota)
}
