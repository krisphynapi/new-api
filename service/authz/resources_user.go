package authz

const (
	ResourceUser = "user"

	// ActionQuotaWrite 调整用户余额（加 / 减 / 覆盖）—— spec 064。
	//
	// 老板要求：「我希望管理员不能够修改用户的余额」，同时保留
	// 「root 可以把它单独授予某个管理员」的能力。
	//
	// 实现方式就是**不设 DefaultRoles**：连 admin 角色基线都拿不到，
	// 只有 root 能改（resolver.Can 对 superuser 角色短路放行）。
	ActionQuotaWrite = "quota_write"
	// spec 253：用户管理的细分动作（默认全部仅 root 可授）。
	// create / delete 复用 resources_channel.go 里的通用常量。
	ActionTwoFAReset = "two_fa_reset"
	ActionPreDelete  = "pre_delete"
	ActionRoleManage = "role_manage"
)

var (
	UserRead         = Permission{Resource: ResourceUser, Action: ActionRead}
	UserWrite        = Permission{Resource: ResourceUser, Action: ActionWrite}
	UserCreate       = Permission{Resource: ResourceUser, Action: ActionCreate}
	UserDelete       = Permission{Resource: ResourceUser, Action: ActionDelete}
	UserQuotaWrite   = Permission{Resource: ResourceUser, Action: ActionQuotaWrite}
	UserTwoFAReset   = Permission{Resource: ResourceUser, Action: ActionTwoFAReset}
	UserPreDeleteOps = Permission{Resource: ResourceUser, Action: ActionPreDelete}
	UserRoleManage   = Permission{Resource: ResourceUser, Action: ActionRoleManage}
)

func init() {
	RegisterResource(ResourceDefinition{
		Resource: ResourceUser,
		LabelKey: "User Management",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View users",
				DescriptionKey: "Read the user list, user details, sign-in bindings, and 2FA status.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Edit users",
				DescriptionKey: "Edit user profiles, move users between groups, and manage their sign-in bindings.",
			},
			{
				Action:         ActionUserStatus,
				LabelKey:       "Enable or disable accounts",
				DescriptionKey: "Ban or unban a user account. Split out from editing so an administrator who can edit profiles cannot necessarily ban users.",
			},
			{
				Action:         ActionCreate,
				LabelKey:       "Create users",
				DescriptionKey: "Create new user accounts.",
			},
			{
				Action:         ActionDelete,
				LabelKey:       "Delete users",
				DescriptionKey: "Delete user accounts.",
			},
			{
				Action:         ActionTwoFAReset,
				LabelKey:       "Reset user security",
				DescriptionKey: "Disable another user's two-factor authentication and reset their passkeys. This weakens their account security.",
			},
			{
				Action:         ActionPreDelete,
				LabelKey:       "Manage pre-deleted accounts",
				DescriptionKey: "Restore accounts from the pre-deletion list, or permanently delete them.",
			},
			{
				Action:         ActionRoleManage,
				LabelKey:       "Manage administrator roles",
				DescriptionKey: "Promote users to administrator or remove administrator status.",
			},
			{
				Action:         ActionQuotaWrite,
				LabelKey:       "Adjust user balance",
				DescriptionKey: "Add, subtract, or override another user's balance. Granting this lets an administrator change money; the default is root-only.",
				// DefaultRoles 刻意留空 —— 见 ActionQuotaWrite 注释。
			},
		},
	})
}
