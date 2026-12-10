/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package model

import (
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"

	"github.com/QuantumNous/new-api/common"
)

func setupQuotaGrantTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{
		NamingStrategy: schema.NamingStrategy{TablePrefix: "qg_test_"},
	})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	previous := DB
	DB = db
	InitColumnNamesForTest()
	require.NoError(t, db.AutoMigrate(&User{}, &QuotaGrant{}))
	t.Cleanup(func() {
		DB = previous
		assert.NoError(t, sqlDB.Close())
	})
	return db
}

func seedQuotaUser(t *testing.T, db *gorm.DB, id int, quota int) {
	t.Helper()
	require.NoError(t, db.Create(&User{
		Id:       id,
		Username: "u" + string(rune('0'+id)),
		Password: "x",
		Status:   common.UserStatusEnabled,
		AffCode:  "aff" + string(rune('0'+id)),
		Quota:    quota,
	}).Error)
}

// 签到奖励批次与余额汇总的基线行为。
func TestQuotaGrantSummaryAndPermanentSplit(t *testing.T) {
	db := setupQuotaGrantTestDB(t)
	seedQuotaUser(t, db, 1, 3000)
	now := common.GetTimestamp()

	require.NoError(t, CreateQuotaGrant(db, 1, QuotaGrantSourceCheckin, 1000, now+3600))
	require.NoError(t, CreateQuotaGrant(db, 1, QuotaGrantSourceCheckin, 500, now+7200))

	total, earliest, err := ActiveQuotaGrantSummary(1)
	require.NoError(t, err)
	assert.Equal(t, int64(1500), total)
	assert.Equal(t, now+3600, earliest)

	grants, err := ListActiveQuotaGrants(1)
	require.NoError(t, err)
	require.Len(t, grants, 2)
	// 最早到期优先排序：expires_at 小的在前，消费时先花快过期的券
	assert.Equal(t, now+3600, grants[0].ExpiresAt)
}

// 用户消费后，批次剩余必须收敛到不超过余额，且按「最早到期优先」扣减。
func TestReconcileQuotaGrantsConsumesEarliestExpiringFirst(t *testing.T) {
	db := setupQuotaGrantTestDB(t)
	seedQuotaUser(t, db, 2, 2000)
	now := common.GetTimestamp()

	require.NoError(t, CreateQuotaGrant(db, 2, QuotaGrantSourceCheckin, 1000, now+3600))
	require.NoError(t, CreateQuotaGrant(db, 2, QuotaGrantSourceCheckin, 500, now+7200))

	// 用户花掉 1800：余额剩 200，批次剩余合计 1500 → 需扣 1300
	require.NoError(t, db.Model(&User{}).Where("id = ?", 2).
		Update("quota", gorm.Expr("quota - ?", 1800)).Error)
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return ReconcileQuotaGrants(tx, 2)
	}))

	var latest, earliest QuotaGrant
	require.NoError(t, db.Where("user_id = ? AND expires_at = ?", 2, now+7200).First(&latest).Error)
	require.NoError(t, db.Where("user_id = ? AND expires_at = ?", 2, now+3600).First(&earliest).Error)
	// 最早到期的 1000 先被核销，剩余的 300 从最晚到期的批次扣
	assert.Equal(t, int64(0), earliest.Remaining)
	assert.Equal(t, int64(200), latest.Remaining)

	var user User
	require.NoError(t, db.First(&user, 2).Error)
	total, _, err := ActiveQuotaGrantSummary(2)
	require.NoError(t, err)
	assert.LessOrEqual(t, total, int64(user.Quota), "限时额度不得超过余额")
}

// 到期只扣该批未用完的部分，且不会把余额扣成负数。
func TestExpireDueQuotaGrantsDeductsOnlyRemaining(t *testing.T) {
	db := setupQuotaGrantTestDB(t)
	seedQuotaUser(t, db, 3, 1200)
	now := common.GetTimestamp()

	// 已到期批次：发 1000，已花 600（剩余 400）
	require.NoError(t, CreateQuotaGrant(db, 3, QuotaGrantSourceCheckin, 1000, now-60))
	require.NoError(t, db.Model(&QuotaGrant{}).Where("user_id = ?", 3).
		Update("remaining", 400).Error)

	details, err := ExpireDueQuotaGrants(now, 100)
	require.NoError(t, err)
	require.Len(t, details, 1)
	assert.Equal(t, int64(400), details[0].Deducted)

	var user User
	require.NoError(t, db.First(&user, 3).Error)
	assert.Equal(t, 800, user.Quota)

	var grant QuotaGrant
	require.NoError(t, db.Where("user_id = ?", 3).First(&grant).Error)
	assert.Equal(t, QuotaGrantStatusExpired, grant.Status)
	assert.Equal(t, int64(0), grant.Remaining)

	// 再跑一次不应重复扣减
	again, err := ExpireDueQuotaGrants(now, 100)
	require.NoError(t, err)
	assert.Empty(t, again)
}

// 余额不足（用户已花光）时，过期扣减把余额压到 0 而不是负数。
func TestExpireDueQuotaGrantsClampsAtZero(t *testing.T) {
	db := setupQuotaGrantTestDB(t)
	seedQuotaUser(t, db, 4, 100)
	now := common.GetTimestamp()

	require.NoError(t, CreateQuotaGrant(db, 4, QuotaGrantSourceCheckin, 1000, now-60))

	details, err := ExpireDueQuotaGrants(now, 100)
	require.NoError(t, err)
	require.Len(t, details, 1)

	var user User
	require.NoError(t, db.First(&user, 4).Error)
	assert.Equal(t, 0, user.Quota, "余额不得为负")
}

// 永不过期的批次（expires_at=0）不应被清扫。
func TestExpireDueQuotaGrantsSkipsPermanentGrants(t *testing.T) {
	db := setupQuotaGrantTestDB(t)
	seedQuotaUser(t, db, 5, 1000)
	require.NoError(t, db.Create(&QuotaGrant{
		UserId: 5, Source: QuotaGrantSourceCheckin, Amount: 500, Remaining: 500,
		GrantedAt: common.GetTimestamp(), ExpiresAt: 0, Status: QuotaGrantStatusActive,
	}).Error)

	details, err := ExpireDueQuotaGrants(common.GetTimestamp(), 100)
	require.NoError(t, err)
	assert.Empty(t, details)

	var user User
	require.NoError(t, db.First(&user, 5).Error)
	assert.Equal(t, 1000, user.Quota)
}

// 消费优先核销最早到期的签到额度：有效期内花掉的部分，到期不再重复扣。
func TestConsumeQuotaGrantsPrefersEarliestExpiring(t *testing.T) {
	db := setupQuotaGrantTestDB(t)
	seedQuotaUser(t, db, 6, 2000)
	now := common.GetTimestamp()

	// 两批签到：先到期 1000，后到期 500
	require.NoError(t, CreateQuotaGrant(db, 6, QuotaGrantSourceCheckin, 1000, now+3600))
	require.NoError(t, CreateQuotaGrant(db, 6, QuotaGrantSourceCheckin, 500, now+7200))

	// 用户在有效期内消费 800
	require.NoError(t, db.Model(&User{}).Where("id = ?", 6).
		Update("quota", gorm.Expr("quota - ?", 800)).Error)
	ConsumeQuotaGrants(6, 800)

	earliest, latest := loadTwoGrants(t, db, 6, now)
	assert.Equal(t, int64(200), earliest.Remaining, "先花最早到期的那批")
	assert.Equal(t, int64(500), latest.Remaining, "后到期的批次先不动")

	// 先到期的批次到期：只扣它没花掉的 200，余额从 1200 → 1000
	details, err := ExpireDueQuotaGrants(now+3600+1, 100)
	require.NoError(t, err)
	require.Len(t, details, 1)
	assert.Equal(t, int64(200), details[0].Deducted, "已花掉的 800 不得二次扣")

	var user User
	require.NoError(t, db.First(&user, 6).Error)
	assert.Equal(t, 1000, user.Quota)

	// 后到期那批仍然完整保留
	var after QuotaGrant
	require.NoError(t, db.Where("user_id = ? AND expires_at = ?", 6, now+7200).First(&after).Error)
	assert.Equal(t, QuotaGrantStatusActive, after.Status)
	assert.Equal(t, int64(500), after.Remaining)
}

// 签到额度全部花光后，到期扣减为 0，不再动用户余额。
func TestExpireSkipsFullyConsumedGrant(t *testing.T) {
	db := setupQuotaGrantTestDB(t)
	seedQuotaUser(t, db, 7, 5000)
	now := common.GetTimestamp()

	require.NoError(t, CreateQuotaGrant(db, 7, QuotaGrantSourceCheckin, 1000, now+3600))
	require.NoError(t, db.Model(&User{}).Where("id = ?", 7).
		Update("quota", gorm.Expr("quota - ?", 1000)).Error)
	ConsumeQuotaGrants(7, 1000)

	details, err := ExpireDueQuotaGrants(now+3600+1, 100)
	require.NoError(t, err)
	require.Len(t, details, 1)
	assert.Equal(t, int64(0), details[0].Deducted, "签到额度已用完，到期不再扣")

	var user User
	require.NoError(t, db.First(&user, 7).Error)
	assert.Equal(t, 4000, user.Quota)
}

// 消费超过签到总额时，只核销签到部分，超出部分落在长期额度上。
func TestConsumeQuotaGrantsStopsWhenBatchesEmpty(t *testing.T) {
	db := setupQuotaGrantTestDB(t)
	seedQuotaUser(t, db, 8, 3000)
	now := common.GetTimestamp()

	require.NoError(t, CreateQuotaGrant(db, 8, QuotaGrantSourceCheckin, 1000, now+3600))
	require.NoError(t, db.Model(&User{}).Where("id = ?", 8).
		Update("quota", gorm.Expr("quota - ?", 2500)).Error)
	ConsumeQuotaGrants(8, 2500)

	grant, err := findGrant(t, db, 8)
	require.NoError(t, err)
	assert.Equal(t, int64(0), grant.Remaining)

	details, err := ExpireDueQuotaGrants(now+3600+1, 100)
	require.NoError(t, err)
	require.Len(t, details, 1)
	assert.Equal(t, int64(0), details[0].Deducted)

	var user User
	require.NoError(t, db.First(&user, 8).Error)
	assert.Equal(t, 500, user.Quota)
}

func findGrant(t *testing.T, db *gorm.DB, userId int) (*QuotaGrant, error) {
	t.Helper()
	var grant QuotaGrant
	err := db.Where("user_id = ?", userId).First(&grant).Error
	return &grant, err
}

func loadTwoGrants(t *testing.T, db *gorm.DB, userId int, now int64) (*QuotaGrant, *QuotaGrant) {
	t.Helper()
	var earliest, latest QuotaGrant
	require.NoError(t, db.Where("user_id = ? AND expires_at = ?", userId, now+3600).First(&earliest).Error)
	require.NoError(t, db.Where("user_id = ? AND expires_at = ?", userId, now+7200).First(&latest).Error)
	return &earliest, &latest
}
