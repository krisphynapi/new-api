package authz

import (
	"slices"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
)

// spec 339：粗粒度 billing.write 必须已拆除，防止管理员拿旧权限绕过。
func TestSpec339CoarseBillingRemoved(t *testing.T) {
	all := AllPermissions()
	assert.False(t, slices.Contains(all, Permission{Resource: "billing", Action: ActionWrite}),
		"billing:write 粗粒度权限必须移除")
	assert.False(t, slices.Contains(all, Permission{Resource: "billing", Action: ActionRead}))
	for _, p := range []Permission{
		BillingPlanWrite, BillingOrderWrite, BillingRebateRetry,
		BillingSubscriptionBind, BillingSubscriptionQuota,
		BillingSubscriptionInvalidate, BillingRechargeRead,
	} {
		assert.True(t, slices.Contains(all, p), "细粒度权限 %s:%s 必须注册", p.Resource, p.Action)
	}
}

// spec 339：所有新增权限默认仅 root（admin 基线一个都不给）。
func TestSpec339FinePermissionsDefaultRootOnly(t *testing.T) {
	admin := PermissionsForRole(BuiltInRoleAdmin)
	check := []Permission{
		BillingPlanRead, BillingPlanWrite, BillingOrderRead, BillingOrderWrite,
		BillingRebateRetry, BillingSubscriptionRead, BillingSubscriptionBind,
		BillingSubscriptionQuota, BillingSubscriptionInvalidate, BillingRechargeRead,
		RiskEventHandle, RiskBlockManage, RiskBanAccounts, RiskUnbanAccounts,
		RiskSettingsWrite, RiskScanTrigger, UserStatusWrite,
		OptionPricingWrite, OptionComplianceWrite,
		RiceRead, RiceConfigure,
		QQBindingRead, QQBindingBind, QQBindingUnbind,
		LuckyWheelRead, LuckyWheelConfigure, LuckyWheelGrant,
		PriorityQueueRead, PriorityQueueConfig,
		InjectionRead, InjectionConfigure, InjectionOperate,
	}
	for _, p := range check {
		assert.False(t, slices.Contains(admin, p),
			"admin 不应默认拥有 %s:%s（应仅 root 可授）", p.Resource, p.Action)
	}
}

func TestCustomFeaturePermissionsRegisteredDefaultClosedAndEconomic(t *testing.T) {
	admin := PermissionsForRole(BuiltInRoleAdmin)
	for _, permission := range []Permission{
		RiceRead, RiceConfigure,
		QQBindingRead, QQBindingBind, QQBindingUnbind,
		LuckyWheelRead, LuckyWheelConfigure, LuckyWheelGrant,
		PriorityQueueRead, PriorityQueueConfig,
		InjectionRead, InjectionConfigure, InjectionOperate,
	} {
		assert.True(t, slices.Contains(AllPermissions(), permission), "permission %s:%s must be registered", permission.Resource, permission.Action)
		assert.False(t, slices.Contains(admin, permission), "admin baseline must remain closed for %s:%s", permission.Resource, permission.Action)
	}
	assert.True(t, IsEconomicGrant(LuckyWheelGrant))
	assert.False(t, IsEconomicGrant(RiceRead))
}

func TestCustomFeaturePermissionGrantsAreIndependent(t *testing.T) {
	db := newAuthzTestDB(t)
	if err := Init(db); err != nil {
		t.Fatal(err)
	}
	if err := SetUserPermissions(93, PermissionsMap{ResourceQQBinding: {ActionQQBind: true}}); err != nil {
		t.Fatal(err)
	}
	assert.True(t, Can(93, common.RoleAdminUser, QQBindingBind))
	assert.False(t, Can(93, common.RoleAdminUser, QQBindingUnbind))
	assert.False(t, Can(93, common.RoleAdminUser, LuckyWheelGrant))
}

// spec 339：授一个细权限不会顺带拿到其它权限（防串权）。
func TestSpec339FinePermissionsDoNotImplyEachOther(t *testing.T) {
	db := newAuthzTestDB(t)
	if err := Init(db); err != nil {
		t.Fatal(err)
	}
	if err := SetUserPermissions(91, PermissionsMap{
		ResourceBillingPlan: {ActionPlanRead: true},
	}); err != nil {
		t.Fatal(err)
	}
	id, role := 91, common.RoleAdminUser
	assert.True(t, Can(id, role, BillingPlanRead))
	assert.False(t, Can(id, role, BillingPlanWrite))
	assert.False(t, Can(id, role, BillingSubscriptionBind))
	assert.False(t, Can(id, role, BillingOrderWrite))
	assert.False(t, Can(id, role, UserQuotaWrite))
	assert.False(t, Can(id, role, RedemptionWrite))
}

// spec 339：经济权限全集必须包含所有「能凭空产生额度」的路径，
// 这是老板踩过的坑（禁了 add_quota，管理员建大额兑换码自兑）。
func TestSpec339EconomicGrantSetCoversAllAssetPaths(t *testing.T) {
	must := []Permission{
		UserQuotaWrite, RedemptionWrite,
		BillingPlanWrite, BillingOrderWrite, BillingRebateRetry,
		BillingSubscriptionBind, BillingSubscriptionQuota, BillingSubscriptionInvalidate,
		RiskUnbanAccounts, UserPreDeleteOps, OptionPricingWrite,
		LuckyWheelGrant,
	}
	for _, p := range must {
		assert.True(t, IsEconomicGrant(p),
			"%s:%s 属于能产生额度/资产的路径，必须标记为经济权限", p.Resource, p.Action)
	}
	assert.False(t, IsEconomicGrant(BillingOrderRead))
	assert.False(t, IsEconomicGrant(RiskRead))
	assert.False(t, IsEconomicGrant(ChannelRead))
}

// spec 339：风控细权限互不蕴含（能处置事件 ≠ 能封号 ≠ 能解封）。
func TestSpec339RiskPermissionsAreIndependent(t *testing.T) {
	db := newAuthzTestDB(t)
	if err := Init(db); err != nil {
		t.Fatal(err)
	}
	if err := SetUserPermissions(92, PermissionsMap{
		ResourceRiskEvent: {ActionHandle: true},
	}); err != nil {
		t.Fatal(err)
	}
	id, role := 92, common.RoleAdminUser
	assert.True(t, Can(id, role, RiskEventHandle))
	assert.False(t, Can(id, role, RiskBanAccounts))
	assert.False(t, Can(id, role, RiskUnbanAccounts))
	assert.False(t, Can(id, role, RiskSettingsWrite))
	assert.False(t, Can(id, role, RiskScanTrigger))
}
