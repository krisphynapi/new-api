package model

import (
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupLuckyWheelTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil { t.Fatal(err) }
	if err := db.AutoMigrate(&LuckyWheelChance{}, &LuckyWheelDraw{}, &LuckyWheelMilestoneGrant{}, &LuckyWheelWeeklyGrant{}); err != nil {
		t.Fatal(err)
	}
	old := DB
	DB = db
	t.Cleanup(func() { DB = old })
	return db
}

func TestLuckyWheelGrantAndDedup(t *testing.T) {
	setupLuckyWheelTestDB(t)
	n1, err := GrantChances(1, 1001, 3, 30, "topup")
	if err != nil || n1 != 3 { t.Fatalf("first grant n=%d err=%v", n1, err) }
	n2, err := GrantChances(1, 1001, 3, 30, "topup")
	if err != nil || n2 != 0 { t.Fatalf("dup grant n=%d err=%v (want 0)", n2, err) }
	cnt, err := CountAvailableChances(1)
	if err != nil || cnt != 3 { t.Fatalf("available=%d err=%v", cnt, err) }
}

func TestLuckyWheelExpiryBoundary(t *testing.T) {
	db := setupLuckyWheelTestDB(t)
	now := time.Now().Unix()
	db.Create(&LuckyWheelChance{UserId: 2, SourceKey: "a:0", GrantedAt: now - 100, ExpiresAt: now + 100, Status: LuckyWheelChanceStatusAvailable})
	db.Create(&LuckyWheelChance{UserId: 2, SourceKey: "b:0", GrantedAt: now - 200, ExpiresAt: now - 1, Status: LuckyWheelChanceStatusAvailable})
	cnt, err := CountAvailableChances(2)
	if err != nil || cnt != 1 { t.Fatalf("available=%d err=%v (want 1)", cnt, err) }
	var expired LuckyWheelChance
	db.Where("source_key = ?", "b:0").First(&expired)
	if expired.Status != LuckyWheelChanceStatusExpired { t.Fatalf("expired status=%d", expired.Status) }
}

func TestLuckyWheelMilestoneGrantOnce(t *testing.T) {
	setupLuckyWheelTestDB(t)
	if err := RecordMilestoneGrant(5, "m1"); err != nil { t.Fatal(err) }
	if err := RecordMilestoneGrant(5, "m1"); err == nil { t.Fatal("duplicate milestone grant should fail") }
	exists, _ := MilestoneGrantExists(5, "m1")
	if !exists { t.Fatal("milestone grant should exist") }
}

func TestLuckyWheelWeeklyGrantOnce(t *testing.T) {
	setupLuckyWheelTestDB(t)
	if err := RecordWeeklyGrant("2026-11-16", 7); err != nil { t.Fatal(err) }
	if err := RecordWeeklyGrant("2026-11-16", 7); err == nil { t.Fatal("duplicate weekly grant should fail") }
	exists, _ := WeeklyGrantExists("2026-11-16", 7)
	if !exists { t.Fatal("weekly grant should exist") }
}
