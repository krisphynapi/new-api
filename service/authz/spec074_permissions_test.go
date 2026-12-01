package authz

import (
	"slices"
	"testing"

	"github.com/QuantumNous/new-api/common"
)

// spec 074：sensitive_write 必须已被拆掉，6 个新权限都在，且**默认只有 root**。
func TestSpec074ChannelPermissionsSplit(t *testing.T) {
	all := AllPermissions()

	// 1) 老的粗粒度权限必须已经不存在（防止有人又加回去）
	if slices.Contains(all, Permission{Resource: ResourceChannel, Action: "sensitive_write"}) {
		t.Fatal("channel.sensitive_write 应已在 spec 074 中拆除")
	}

	// 2) 6 个新权限都要在目录里
	for _, perm := range []Permission{
		ChannelCreate, ChannelDelete, ChannelKeyWrite,
		ChannelBaseURLWrite, ChannelOverrideWrite, ChannelUpstreamOps,
	} {
		if !slices.Contains(all, perm) {
			t.Fatalf("权限 %s:%s 必须已注册", perm.Resource, perm.Action)
		}
	}

	// 3) 默认角色基线里**不能**出现这 6 个（= 默认只有 root）
	//    PermissionsForRole 返回 []Permission
	admin := PermissionsForRole(BuiltInRoleAdmin)
	for _, perm := range []Permission{
		ChannelCreate, ChannelDelete, ChannelKeyWrite,
		ChannelBaseURLWrite, ChannelOverrideWrite, ChannelUpstreamOps,
	} {
		if slices.Contains(admin, perm) {
			t.Fatalf("admin 角色不应默认拥有 %s:%s（应仅 root）", perm.Resource, perm.Action)
		}
	}
}

// spec 074：写权限蕴含查看（掩码逻辑据此放行），但不会顺带拿到别的权限。
func TestSpec074KeyWriteDoesNotGrantOthers(t *testing.T) {
	db := newAuthzTestDB(t)
	if err := Init(db); err != nil {
		t.Fatalf("init: %v", err)
	}

	// 只给 key_write，不给 secret_view / delete
	if err := SetUserPermissions(77, PermissionsMap{
		ResourceChannel: {ActionKeyWrite: true},
	}); err != nil {
		t.Fatalf("set permissions: %v", err)
	}
	if !Can(77, common.RoleAdminUser, ChannelKeyWrite) {
		t.Fatal("user 77 应拥有 channel:key_write")
	}
	if Can(77, common.RoleAdminUser, ChannelSecretView) {
		t.Fatal("不该顺带拥有 channel:secret_view（掩码用 key_write||secret_view 放行）")
	}
	if Can(77, common.RoleAdminUser, ChannelDelete) {
		t.Fatal("不该顺带拥有 channel:delete")
	}
	if Can(77, common.RoleAdminUser, ChannelUpstreamOps) {
		t.Fatal("不该顺带拥有 channel:upstream_ops")
	}
}
