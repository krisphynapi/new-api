package model

import (
	"testing"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func withTempDB(t *testing.T) {
	t.Helper()
	prev := DB
	db, err := gorm.Open(sqlite.Open("file::memory:?cache=shared"), &gorm.Config{})
	if err != nil {
		t.Skipf("sqlite unavailable: %v", err)
	}
	if err := db.AutoMigrate(&VendorIcon{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	DB = db
	t.Cleanup(func() { DB = prev })
}

func TestSaveAndGetVendorIconRoundTrip(t *testing.T) {
	withTempDB(t)
	data := []byte("png-bytes")
	if err := SaveVendorIcon("abc", data, 123); err != nil {
		t.Fatalf("save: %v", err)
	}
	got, updatedAt, ok := GetVendorIcon("abc")
	if !ok || string(got) != string(data) || updatedAt != 123 {
		t.Fatalf("unexpected read: ok=%v updatedAt=%d", ok, updatedAt)
	}

	// 覆盖写入同名的图标
	if err := SaveVendorIcon("abc", []byte("png2"), 456); err != nil {
		t.Fatalf("overwrite: %v", err)
	}
	got, updatedAt, ok = GetVendorIcon("abc")
	if !ok || string(got) != "png2" || updatedAt != 456 {
		t.Fatalf("unexpected overwrite read: %s %d", got, updatedAt)
	}

	if _, _, ok := GetVendorIcon("missing"); ok {
		t.Fatal("expected missing icon")
	}
}

func TestSaveVendorIconWithoutDatabase(t *testing.T) {
	prev := DB
	DB = nil
	t.Cleanup(func() { DB = prev })
	if err := SaveVendorIcon("abc", []byte("x"), 1); err == nil {
		t.Fatal("expected error without database")
	}
	if _, _, ok := GetVendorIcon("abc"); ok {
		t.Fatal("expected no icon without database")
	}
}
