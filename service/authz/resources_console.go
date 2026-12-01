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
package authz

// 管理台细粒度权限（spec 253）
//
// 老板要求：管理员（role=10）**默认不带任何管理权限**，所有能力必须由 root
// 在「用户 → 编辑用户 → 管理权限」里逐项授予。
//
// 因此下面所有 ActionDefinition 都**刻意不填 DefaultRoles** —— 连 admin 角色基线
// 也拿不到。root 是 superuser，在 resolver.Can 里短路放行，不受影响。
//
// 资源划分与左侧菜单一一对应，便于老板按「菜单」理解与授权。

const (
	// ResourceLog 查看他人的使用 / 任务日志与数据看板。
	ResourceLog = "log"
	// ResourceModel 模型元数据、供应商、上游同步、分组可用模型。
	ResourceModel = "model"
	// spec 339：原 ResourceBilling 已拆成 billing_plan / billing_order /
	// billing_subscription / billing_recharge（见 resources_billing_fine.go）。
	// 保留常量名仅为了不破坏旧代码引用，但**不再注册粗粒度资源**。
	// ResourceRedemption 兑换码的增删改。
	ResourceRedemption = "redemption"
	// ResourceGroup 用户分组与预填分组。
	ResourceGroup = "group"
	// ResourceDeployment 部署实例管理。
	ResourceDeployment = "deployment"
	// ResourceOption 系统设置（站点、内容、模型、集成、请求策略等）。
	ResourceOption = "option"
	// ResourceOps 运维：系统信息、性能、优先级队列、模型监控测活。
	ResourceOps = "ops"
	// ResourceUserStats 全站用户统计。
	ResourceUserStats = "user_stats"
	// ResourceSurvey 问卷调查管理与回答查看。
	ResourceSurvey = "survey"
	// ResourceTicket 工单管理与知识库维护。
	ResourceTicket = "ticket"
	// ResourceRisk 风控：注册/邀请滥用事件查看与处置。
	ResourceRisk = "risk"
)

var (
	LogRead = Permission{Resource: ResourceLog, Action: ActionRead}

	ModelRead  = Permission{Resource: ResourceModel, Action: ActionRead}
	ModelWrite = Permission{Resource: ResourceModel, Action: ActionWrite}

	// spec 339：BillingRead/BillingWrite 保留为兼容别名，指向订单读写。
	// 路由已全部改挂细粒度权限，这两个别名不再注册资源定义。
	BillingRead  = BillingOrderRead
	BillingWrite = BillingOrderWrite

	RedemptionRead  = Permission{Resource: ResourceRedemption, Action: ActionRead}
	RedemptionWrite = Permission{Resource: ResourceRedemption, Action: ActionWrite}

	GroupRead  = Permission{Resource: ResourceGroup, Action: ActionRead}
	GroupWrite = Permission{Resource: ResourceGroup, Action: ActionWrite}

	DeploymentRead  = Permission{Resource: ResourceDeployment, Action: ActionRead}
	DeploymentWrite = Permission{Resource: ResourceDeployment, Action: ActionWrite}

	OptionRead  = Permission{Resource: ResourceOption, Action: ActionRead}
	OptionWrite = Permission{Resource: ResourceOption, Action: ActionWrite}

	OpsRead  = Permission{Resource: ResourceOps, Action: ActionRead}
	OpsWrite = Permission{Resource: ResourceOps, Action: ActionWrite}

	UserStatsRead = Permission{Resource: ResourceUserStats, Action: ActionRead}

	SurveyRead  = Permission{Resource: ResourceSurvey, Action: ActionRead}
	SurveyWrite = Permission{Resource: ResourceSurvey, Action: ActionWrite}
	// TicketRead/Write 工单与知识库的读写权限。
	TicketRead  = Permission{Resource: ResourceTicket, Action: ActionRead}
	TicketWrite = Permission{Resource: ResourceTicket, Action: ActionWrite}

	RiskRead  = Permission{Resource: ResourceRisk, Action: ActionRead}
	RiskWrite = Permission{Resource: ResourceRisk, Action: ActionWrite}
)

func init() {
	RegisterResource(ResourceDefinition{
		Resource: ResourceLog,
		LabelKey: "Logs",
		Actions: []ActionDefinition{{
			Action:         ActionRead,
			LabelKey:       "View all users' logs and data",
			DescriptionKey: "Read every user's usage logs, task logs, and the data dashboard. Root records stay excluded.",
		}},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceModel,
		LabelKey: "Models",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View models and vendors",
				DescriptionKey: "Read model metadata, vendors, group-available models, and preview upstream sync.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Edit models and vendors",
				DescriptionKey: "Create, edit, and delete models and vendors, and sync them from upstream.",
			},
		},
	})

	// spec 339：Billing 粗粒度资源已拆除，改用 4 个细粒度资源。
	RegisterResource(ResourceDefinition{
		Resource: ResourceRedemption,
		LabelKey: "Redemption Codes",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View redemption codes",
				DescriptionKey: "Read redemption codes and their usage.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Manage redemption codes",
				DescriptionKey: "Create, edit, invalidate, and delete redemption codes. Codes grant balance, so this can affect money.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceGroup,
		LabelKey: "Groups",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View groups",
				DescriptionKey: "Read user groups and prefill groups.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Edit groups",
				DescriptionKey: "Create, edit, and delete prefill groups.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceDeployment,
		LabelKey: "Deployments",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View deployments",
				DescriptionKey: "Read deployments, containers, logs, and price estimates.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Manage deployments",
				DescriptionKey: "Create, extend, rename, and delete deployments, and test provider connections.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceOption,
		LabelKey: "System Settings",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View system settings",
				DescriptionKey: "Read site, content, model, integration, request-policy, and pricing settings.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Edit system settings",
				DescriptionKey: "Change site, content, integration, and request-policy settings.",
			},
			{
				Action:         ActionPricingWrite,
				LabelKey:       "Edit pricing",
				DescriptionKey: "Change model ratios, group ratios, pricing configs and reset model ratios. Directly affects how much users are charged. Economic grant.",
			},
			{
				Action:         ActionComplianceWrite,
				LabelKey:       "Confirm payment compliance",
				DescriptionKey: "Confirm payment compliance and edit payment-channel settings. Required before billing features can be enabled.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceOps,
		LabelKey: "Operations",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View operations data",
				DescriptionKey: "Read system info, performance metrics, priority queue status, and model monitoring results.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Run operations actions",
				DescriptionKey: "Run maintenance tasks, clear caches, change the priority queue, and trigger outbound model probes.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceUserStats,
		LabelKey: "User statistics",
		Actions: []ActionDefinition{{
			Action:         ActionRead,
			LabelKey:       "View user statistics",
			DescriptionKey: "View read-only aggregate statistics over all users.",
		}},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceTicket,
		LabelKey: "Support tickets",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View support tickets",
				DescriptionKey: "Read every support ticket, its replies, and the bot knowledge base.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Manage support tickets",
				DescriptionKey: "Reply to tickets, change their status, and edit the bot knowledge base.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceSurvey,
		LabelKey: "Questionnaires",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View questionnaires and responses",
				DescriptionKey: "Read every questionnaire, its questions, and submitted responses.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Manage questionnaires",
				DescriptionKey: "Create, edit, publish, close, and delete questionnaires.",
			},
		},
	})

	RegisterResource(ResourceDefinition{
		Resource: ResourceRisk,
		LabelKey: "Risk control",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "View risk events",
				DescriptionKey: "Read detected registration and invitation abuse events, blocks, and the allowlist.",
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Handle risk events",
				DescriptionKey: "Block or unblock IPs and devices, resolve events, edit thresholds, and switch between simulation and enforce mode.",
			},
		},
	})
}
