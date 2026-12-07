package authz

// 计费域细粒度权限（spec 339）
//
// 老板要求：招管理员时，「我能做的任何调整」都必须能逐项挑：
//   给用户加额度 / 绑定订阅 / 创建兑换码 / 查看订单 / 更改渠道 ……
// 原来 billing.write 一个权限同时管着建套餐、改套餐、绑订阅、调订阅额度、
// 补单、返佣重试、重置订阅 —— 粒度太粗，且和 redemption.write /
// user.quota_write 各自独立，禁掉「调整用户额度」后管理员仍能通过
// 建大额兑换码自兑、或给自己绑订阅拿到额度。
//
// 本文件把计费域按「资产流向」拆成 4 组，全部 **默认仅 root**：
//   billing_plan     套餐定义（影响未来价格）
//   billing_order    订单/补单/返佣（读 + 写分开）
//   billing_subscription 用户订阅的绑定/创建/额度/失效/删除
//   billing_recharge 充值记录（只读）
//
// 同时提供 EconomicGrantPermissions()：所有「能凭空产生额度/资产」的权限
// 集合，供权限分配 UI 打「经济权限」标记、以及自利防护校验使用。

const (
	ResourceBillingPlan         = "billing_plan"
	ResourceBillingOrder        = "billing_order"
	ResourceBillingSubscription = "billing_subscription"
	ResourceBillingRecharge     = "billing_recharge"
	ResourceBillingRefund       = "billing_refund"

	// 套餐动作
	ActionPlanRead  = "plan_read"
	ActionPlanWrite = "plan_write"

	// 订单动作
	ActionOrderRead   = "order_read"
	ActionOrderWrite  = "order_write"
	ActionRebateRetry = "rebate_retry"

	// 用户订阅动作
	ActionSubscriptionRead       = "subscription_read"
	ActionSubscriptionBind       = "subscription_bind"
	ActionSubscriptionQuota      = "subscription_quota"
	ActionSubscriptionInvalidate = "subscription_invalidate"

	// 充值记录
	ActionRechargeRead = "recharge_read"

	// 退款申请
	ActionRefundRead  = "refund_read"
	ActionRefundWrite = "refund_write"
)

var (
	BillingPlanRead  = Permission{Resource: ResourceBillingPlan, Action: ActionPlanRead}
	BillingPlanWrite = Permission{Resource: ResourceBillingPlan, Action: ActionPlanWrite}

	BillingOrderRead   = Permission{Resource: ResourceBillingOrder, Action: ActionOrderRead}
	BillingOrderWrite  = Permission{Resource: ResourceBillingOrder, Action: ActionOrderWrite}
	BillingRebateRetry = Permission{Resource: ResourceBillingOrder, Action: ActionRebateRetry}

	BillingSubscriptionRead       = Permission{Resource: ResourceBillingSubscription, Action: ActionSubscriptionRead}
	BillingSubscriptionBind       = Permission{Resource: ResourceBillingSubscription, Action: ActionSubscriptionBind}
	BillingSubscriptionQuota      = Permission{Resource: ResourceBillingSubscription, Action: ActionSubscriptionQuota}
	BillingSubscriptionInvalidate = Permission{Resource: ResourceBillingSubscription, Action: ActionSubscriptionInvalidate}

	BillingRechargeRead = Permission{Resource: ResourceBillingRecharge, Action: ActionRechargeRead}

	RefundRead  = Permission{Resource: ResourceBillingRefund, Action: ActionRefundRead}
	RefundWrite = Permission{Resource: ResourceBillingRefund, Action: ActionRefundWrite}
)

// EconomicGrantPermissions 是「能凭空产生或改变额度/资产」的权限全集。
// 授权 UI 必须对这些权限显示醒目警示；IsEconomicGrant 用于运行时自利防护。
func EconomicGrantPermissions() []Permission {
	return []Permission{
		UserQuotaWrite,
		RedemptionWrite,
		BillingPlanWrite,
		BillingOrderWrite,
		BillingRebateRetry,
		BillingSubscriptionBind,
		BillingSubscriptionQuota,
		MarketWrite,
		MarketContentRead,
		BillingSubscriptionInvalidate,
		// 风控解封 / 加白名单、预删除恢复：能把被扣回的额度/账号拉回来
		RiskUnbanAccounts,
		UserPreDeleteOps,
		// 系统设置里的价格/计费策略
		OptionPricingWrite,
		OptionWrite,
		// 野生猴子：调整按流量计费的单价
		WildMonkeyWrite,
		// 自定义功能：发放幸运转盘抽奖机会
		LuckyWheelGrant,
		// 退款审核：驱动线下打款，属于资金流出
		RefundWrite,
	}
}

// IsEconomicGrant 判断某权限是否属于「经济授予」类。
func IsEconomicGrant(p Permission) bool {
	for _, known := range EconomicGrantPermissions() {
		if known.Resource == p.Resource && known.Action == p.Action {
			return true
		}
	}
	return false
}

func init() {
	RegisterResource(ResourceDefinition{
		Resource: ResourceBillingPlan,
		LabelKey: "Billing: plans",
		Actions: []ActionDefinition{
			{
				Action:         ActionPlanRead,
				LabelKey:       "View subscription plans",
				DescriptionKey: "Read plan definitions, prices, quotas and status.",
			},
			{
				Action:         ActionPlanWrite,
				LabelKey:       "Edit subscription plans",
				DescriptionKey: "Create, edit, enable/disable and reset plans. Changing a plan changes how much quota a purchase grants. Economic grant.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceBillingOrder,
		LabelKey: "Billing: orders",
		Actions: []ActionDefinition{
			{
				Action:         ActionOrderRead,
				LabelKey:       "View orders",
				DescriptionKey: "Read top-up orders, subscription orders, unified orders, referral rebates and commerce statistics.",
			},
			{
				Action:         ActionOrderWrite,
				LabelKey:       "Complete orders manually",
				DescriptionKey: "Mark a pending top-up as complete, which credits the user's balance. Economic grant.",
			},
			{
				Action:         ActionRebateRetry,
				LabelKey:       "Retry referral rebates",
				DescriptionKey: "Re-issue a referral rebate, which credits a user's balance. Economic grant.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceBillingSubscription,
		LabelKey: "Billing: user subscriptions",
		Actions: []ActionDefinition{
			{
				Action:         ActionSubscriptionRead,
				LabelKey:       "View user subscriptions",
				DescriptionKey: "Read which subscriptions a user holds.",
			},
			{
				Action:         ActionSubscriptionBind,
				LabelKey:       "Bind subscriptions to users",
				DescriptionKey: "Bind, create or reset a user's subscription. Grants quota. Economic grant.",
			},
			{
				Action:         ActionSubscriptionQuota,
				LabelKey:       "Adjust subscription quota",
				DescriptionKey: "Change how much quota a user subscription holds. Economic grant.",
			},
			{
				Action:         ActionSubscriptionInvalidate,
				LabelKey:       "Invalidate user subscriptions",
				DescriptionKey: "Invalidate or delete a user subscription, removing its quota. Economic grant.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceBillingRecharge,
		LabelKey: "Billing: recharge records",
		Actions: []ActionDefinition{{
			Action:         ActionRechargeRead,
			LabelKey:       "View recharge records",
			DescriptionKey: "Read the list of successful top-ups.",
		}},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceBillingRefund,
		LabelKey: "Billing: refund requests",
		Actions: []ActionDefinition{
			{
				Action:         ActionRefundRead,
				LabelKey:       "View refund requests",
				DescriptionKey: "Read refund applications and their private payment QR codes.",
			},
			{
				Action:         ActionRefundWrite,
				LabelKey:       "Review refund requests",
				DescriptionKey: "Approve or reject refund applications. Economic grant; does not trigger automatic payment.",
			},
		},
	})
}
