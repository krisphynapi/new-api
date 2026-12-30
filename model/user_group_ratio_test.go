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
	"math"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestResolveEffectiveGroupRatioOverrideLifecycle(t *testing.T) {
	oldDB := DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	DB = db
	defer func() {
		DB = oldDB
		InvalidateUserGroupRatioOverrideCache()
	}()
	if err := db.AutoMigrate(&UserGroupRatioOverride{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	oldGroupRatio := ratio_setting.GroupRatio2JSONString()
	oldGroupGroupRatio := ratio_setting.GroupGroupRatio2JSONString()
	defer func() {
		if err := ratio_setting.UpdateGroupRatioByJSONString(oldGroupRatio); err != nil {
			t.Fatalf("restore group ratio: %v", err)
		}
		if err := ratio_setting.UpdateGroupGroupRatioByJSONString(oldGroupGroupRatio); err != nil {
			t.Fatalf("restore group-group ratio: %v", err)
		}
	}()
	if err := ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"GPT-原生":0.12,"vip":0.9}`); err != nil {
		t.Fatalf("set group ratio: %v", err)
	}
	if err := ratio_setting.UpdateGroupGroupRatioByJSONString(`{}`); err != nil {
		t.Fatalf("set group-group ratio: %v", err)
	}
	InvalidateUserGroupRatioOverrideCache()

	const userID = 7
	const group = "GPT-原生"

	assertRatio := func(name string, want float64, wantSource string) {
		t.Helper()
		got := ResolveEffectiveGroupRatio(userID, "default", group)
		if math.Abs(got.Ratio-want) > 1e-9 || got.Source != wantSource {
			t.Fatalf("%s: got ratio=%v source=%q, want ratio=%v source=%q", name, got.Ratio, got.Source, want, wantSource)
		}
	}

	assertRatio("base", 0.12, UserGroupRatioSourceGroup)

	if err := SaveUserGroupRatioOverride(&UserGroupRatioOverride{
		UserId: userID, GroupName: group, Ratio: 0.11, Enabled: true, Note: "partner",
	}); err != nil {
		t.Fatalf("save override: %v", err)
	}
	assertRatio("active override", 0.11, UserGroupRatioSourceUserOverride)

	if err := SaveUserGroupRatioOverride(&UserGroupRatioOverride{
		UserId: userID, GroupName: group, Ratio: 0.11, Enabled: false,
	}); err != nil {
		t.Fatalf("disable override: %v", err)
	}
	assertRatio("disabled override", 0.12, UserGroupRatioSourceGroup)

	past := time.Now().Add(-time.Hour)
	if err := SaveUserGroupRatioOverride(&UserGroupRatioOverride{
		UserId: userID, GroupName: group, Ratio: 0.10, Enabled: true, ExpiresAt: &past,
	}); err != nil {
		t.Fatalf("save expired override: %v", err)
	}
	assertRatio("expired override", 0.12, UserGroupRatioSourceGroup)

	future := time.Now().Add(time.Hour)
	if err := SaveUserGroupRatioOverride(&UserGroupRatioOverride{
		UserId: userID, GroupName: group, Ratio: 0.10, Enabled: true, ExpiresAt: &future,
	}); err != nil {
		t.Fatalf("save future override: %v", err)
	}
	assertRatio("future override", 0.10, UserGroupRatioSourceUserOverride)

	rows, err := ListUserGroupRatioOverrides(userID)
	if err != nil {
		t.Fatalf("list overrides: %v", err)
	}
	if len(rows) != 1 || math.Abs(rows[0].Ratio-0.10) > 1e-9 {
		t.Fatalf("unexpected rows: %+v", rows)
	}
	if err := DeleteUserGroupRatioOverride(rows[0].Id); err != nil {
		t.Fatalf("delete override: %v", err)
	}
	assertRatio("after delete", 0.12, UserGroupRatioSourceGroup)
}
