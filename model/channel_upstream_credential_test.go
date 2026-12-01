package model

import (
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupCredentialTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&ChannelUpstreamCredential{}); err != nil {
		t.Fatal(err)
	}
	old := DB
	DB = db
	t.Cleanup(func() { DB = old })
	return db
}

func TestSaveAndGetUpstreamCredential(t *testing.T) {
	setupCredentialTestDB(t)
	c := &ChannelUpstreamCredential{
		ChannelID: 42, UpstreamType: "sub2api", BaseURL: "https://tkapi.cc.cd",
		UsernameEnc: "cipher-u", PasswordEnc: "cipher-p", Nonce: "nonce1",
		KeyID: "193293", RotateHours: 24,
	}
	if err := SaveUpsertUpstreamCredential(c); err != nil {
		t.Fatal(err)
	}
	got, err := GetUpstreamCredentialByChannel(42)
	if err != nil {
		t.Fatal(err)
	}
	if got.UsernameEnc != "cipher-u" || got.PasswordEnc != "cipher-p" || got.KeyID != "193293" {
		t.Fatalf("unexpected credential: %+v", got)
	}
	if got.CreatedAt == 0 {
		t.Fatal("created_at must be set")
	}
}

func TestUpsertUpdatesExisting(t *testing.T) {
	setupCredentialTestDB(t)
	c := &ChannelUpstreamCredential{ChannelID: 7, UpstreamType: "newapi", BaseURL: "https://a", RotateHours: 12}
	if err := SaveUpsertUpstreamCredential(c); err != nil {
		t.Fatal(err)
	}
	c.RotateHours = 6
	c.KeyID = "new-key-id"
	if err := SaveUpsertUpstreamCredential(c); err != nil {
		t.Fatal(err)
	}
	var count int64
	DB.Model(&ChannelUpstreamCredential{}).Where("channel_id = ?", 7).Count(&count)
	if count != 1 {
		t.Fatalf("expected 1 row, got %d", count)
	}
	got, _ := GetUpstreamCredentialByChannel(7)
	if got.RotateHours != 6 || got.KeyID != "new-key-id" {
		t.Fatalf("upsert did not update: %+v", got)
	}
}

func TestListDueUpstreamCredentials(t *testing.T) {
	setupCredentialTestDB(t)
	now := time.Unix(1000000, 0)
	// due: last_rotate + rotate_hours*3600 <= now
	due := &ChannelUpstreamCredential{ChannelID: 1, RotateHours: 1, LastRotateAt: now.Unix() - 7200}
	// not due (rotate disabled)
	disabled := &ChannelUpstreamCredential{ChannelID: 2, RotateHours: 0, LastRotateAt: 0}
	// not due (recent)
	fresh := &ChannelUpstreamCredential{ChannelID: 3, RotateHours: 24, LastRotateAt: now.Unix()}
	for _, c := range []*ChannelUpstreamCredential{due, disabled, fresh} {
		if err := SaveUpsertUpstreamCredential(c); err != nil {
			t.Fatal(err)
		}
	}
	items, err := ListDueUpstreamCredentials(now)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].ChannelID != 1 {
		t.Fatalf("expected only channel 1 due, got %+v", items)
	}
}

func TestDeleteUpstreamCredential(t *testing.T) {
	setupCredentialTestDB(t)
	c := &ChannelUpstreamCredential{ChannelID: 9, RotateHours: 1}
	if err := SaveUpsertUpstreamCredential(c); err != nil {
		t.Fatal(err)
	}
	if err := DeleteUpstreamCredentialByChannel(9); err != nil {
		t.Fatal(err)
	}
	if _, err := GetUpstreamCredentialByChannel(9); err == nil {
		t.Fatal("expected not found after delete")
	}
}
