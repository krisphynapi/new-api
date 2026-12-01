package authz

import "testing"

// spec 064：新权限点必须注册，且**默认不给 admin 角色**。
//
// 这是本次改动的安全底线 —— 如果谁不小心往 DefaultRoles 里加了
// BuiltInRoleAdmin，所有管理员会立刻拿到「改余额 / 看渠道密钥」的能力。
func TestSpec064PermissionsRegisteredAndNotDefaultForAdmin(t *testing.T) {
	// 1) 权限点必须已注册，否则 resolver.Can 会一律返回 false，
	//    root 之外的任何人都拿不到（更糟的是 root 也走不了 superuser 之外的分支）
	for _, p := range []Permission{UserQuotaWrite, ChannelBaseURLView, ChannelSecretView} {
		if !isKnownPermission(p) {
			t.Fatalf("permission %s/%s is not registered", p.Resource, p.Action)
		}
	}

	// 2) user 资源与 channel 资源都在目录里（前端权限矩阵据此渲染勾选项）
	resources := map[string]bool{}
	for _, r := range Catalog() {
		resources[r.Resource] = true
	}
	for _, want := range []string{ResourceUser, ResourceChannel, ResourceAudit, ResourceTaskPlugin} {
		if !resources[want] {
			t.Fatalf("resource %q missing from catalog", want)
		}
	}

	// 3) ★ 核心断言：admin 基线里绝不能出现这三个权限
	for _, p := range PermissionsForRole(BuiltInRoleAdmin) {
		switch p {
		case UserQuotaWrite:
			t.Fatal("admin must NOT get user.quota_write by default (spec 064)")
		case ChannelSecretView:
			t.Fatal("admin must NOT get channel.secret_view by default (spec 064)")
		case ChannelBaseURLView:
			t.Fatal("admin must NOT get channel.base_url_view by default (spec 064)")
		}
	}

	// 4) spec 253 起：管理员基线**不带任何权限**，必须由 root 逐项授予。
	//    这里反向断言，防止有人把 DefaultRoles 又加回去。
	for _, p := range PermissionsForRole(BuiltInRoleAdmin) {
		t.Fatalf("admin baseline must be empty, but %s.%s is granted by default", p.Resource, p.Action)
	}
}

// user 资源的动作集合必须恰好是这些（防止误加动作悄悄放开别的能力）。
// spec 253：管理员默认零权限后，用户管理被拆成 read/write/create/delete/
// two_fa_reset/pre_delete/quota_write；spec 339 又单独拆出 status_write
// （启停账号与改资料分离）。**全部**不得带 DefaultRoles。
func TestSpec064UserResourceActions(t *testing.T) {
	actions := catalogActions(ResourceUser)
	want := []string{ActionRead, ActionWrite, ActionUserStatus, ActionCreate, ActionDelete, ActionTwoFAReset, ActionPreDelete, ActionRoleManage, ActionQuotaWrite}
	if len(actions) != len(want) {
		t.Fatalf("user resource should expose exactly %v, got %+v", want, actions)
	}
	for index, action := range actions {
		if action.Action != want[index] {
			t.Fatalf("user action %d should be %q, got %q", index, want[index], action.Action)
		}
		if len(action.DefaultRoles) != 0 {
			t.Fatalf("user action %q must not be granted by default (spec 253)", action.Action)
		}
	}
}
