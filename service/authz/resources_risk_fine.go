package authz

// 风控 / 用户 / 系统设置 的细粒度拆分（spec 339）
//
// 老板要求：「调整风控以及对用户的管理（比如封禁还是预删除）全部都得细化」。
// 原来 risk.write 一个权限同时管：处置事件 / 封 IP / 解封 / 加白名单 /
// 批准申诉 / 改阈值 / 切 enforce 模式 / 手动扫描 / 批量封账号 —— 粒度太粗。
//
// 按「能造成什么后果」拆：
//   risk_event     处置事件（标记 handled/ignored，不改账号）
//   risk_block     拦截名单增删（IP/UV/设备）
//   risk_ban       封禁账号 / 批量清算 / purge（不可逆感最强）
//   risk_unban     解封 / 加白名单 / 批准申诉（能把资产拉回来，属经济授予）
//   risk_settings  改阈值 / 切模式
//   risk_scan      手动触发扫描（只读产出）
//
// user 域补：启停账号、预删除管理单独拆（原来混在 user.write / user.pre_delete）。
// option 域补：价格与支付合规单独拆（原来混在 option.write）。

const (
	ResourceRiskEvent    = "risk_event"
	ResourceRiskBlock    = "risk_block"
	ResourceRiskBan      = "risk_ban"
	ResourceRiskUnban    = "risk_unban"
	ResourceRiskSettings = "risk_settings"
	ResourceRiskScan     = "risk_scan"

	ActionHandle    = "handle"
	ActionBlock     = "block"
	ActionBan       = "ban"
	ActionUnban     = "unban"
	ActionConfigure = "configure"
	ActionTrigger   = "trigger"

	// user 域补充动作（注册在 resources_user.go 的 ResourceUser 里）
	ActionUserStatus = "status_write"

	// option 域补充动作（注册在 resources_console.go 的 ResourceOption 里）
	ActionPricingWrite    = "pricing_write"
	ActionComplianceWrite = "compliance_write"
)

var (
	RiskEventHandle   = Permission{Resource: ResourceRiskEvent, Action: ActionHandle}
	RiskBlockManage   = Permission{Resource: ResourceRiskBlock, Action: ActionBlock}
	RiskBanAccounts   = Permission{Resource: ResourceRiskBan, Action: ActionBan}
	RiskUnbanAccounts = Permission{Resource: ResourceRiskUnban, Action: ActionUnban}
	RiskSettingsWrite = Permission{Resource: ResourceRiskSettings, Action: ActionConfigure}
	RiskScanTrigger   = Permission{Resource: ResourceRiskScan, Action: ActionTrigger}

	UserStatusWrite       = Permission{Resource: ResourceUser, Action: ActionUserStatus}
	OptionPricingWrite    = Permission{Resource: ResourceOption, Action: ActionPricingWrite}
	OptionComplianceWrite = Permission{Resource: ResourceOption, Action: ActionComplianceWrite}
)

func init() {
	RegisterResource(ResourceDefinition{
		Resource: ResourceRiskEvent,
		LabelKey: "Risk: events",
		Actions: []ActionDefinition{{
			Action:         ActionHandle,
			LabelKey:       "Handle risk events",
			DescriptionKey: "Mark detected events as handled or ignored. Does not change any account.",
		}},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourceRiskBlock,
		LabelKey: "Risk: blocklist",
		Actions: []ActionDefinition{{
			Action:         ActionBlock,
			LabelKey:       "Manage blocklist and allowlist",
			DescriptionKey: "Add or remove IP/device/UV blocks and allowlist entries.",
		}},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourceRiskBan,
		LabelKey: "Risk: ban accounts",
		Actions: []ActionDefinition{{
			Action:         ActionBan,
			LabelKey:       "Ban accounts",
			DescriptionKey: "Ban accounts, run bulk resolutions and purge by identity. Disables accounts and revokes their tokens.",
		}},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourceRiskUnban,
		LabelKey: "Risk: unban and verify",
		Actions: []ActionDefinition{{
			Action:         ActionUnban,
			LabelKey:       "Unban, verify users and approve appeals",
			DescriptionKey: "Add verified users, remove them, and approve appeals. Restores accounts and grants permanent exemption. Economic grant.",
		}},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourceRiskSettings,
		LabelKey: "Risk: settings",
		Actions: []ActionDefinition{{
			Action:         ActionConfigure,
			LabelKey:       "Change risk thresholds and mode",
			DescriptionKey: "Edit detection thresholds and switch between simulation and enforce mode.",
		}},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourceRiskScan,
		LabelKey: "Risk: scan",
		Actions: []ActionDefinition{{
			Action:         ActionTrigger,
			LabelKey:       "Trigger risk scans",
			DescriptionKey: "Manually run a detection scan. Produces events only.",
		}},
	})
}
