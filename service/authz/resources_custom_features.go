package authz

// 自定义功能的细粒度权限。
//
// 这些模块此前都借用通用权限（option.read/write、user.read/write、
// wild_monkey.read）来挡管理接口，结果是「能看站点设置的人顺带能改转盘」
// 「能看用户列表的人顺带能解绑 QQ」。这里把它们拆成独立资源/动作，
// 由 root 在「用户 → 编辑管理员 → 管理员权限」矩阵里逐项授权。
//
// 约定：
//   - 只登记管理端动作；用户自助接口（如 /api/user/rice/*）保持登录态自助，
//     机器人接口（/api/qqbot/*、/bind/api/bot/*）继续用机器人令牌鉴权，
//     两者都不吃管理员授权。
//   - 新动作默认不进 admin 基线（DefaultRoles 留空），默认仅 root。
//   - 经济类动作（能凭空发额度/资产）由 resources_billing_fine.go 的
//     经济权限全集统一标记，前端据此显示警示。

const (
	ResourceRice            = "rice"
	ResourceQQBinding       = "qq_binding"
	ResourceTelegramBinding = "telegram_binding"
	ResourceLuckyWheel      = "lucky_wheel"
	ResourcePriorityQueue   = "priority_queue"
	ResourceInjection       = "injection"

	ActionQQBind           = "bind"
	ActionQQUnbind         = "unbind"
	ActionLuckyWheelGrant  = "grant"
	ActionInjectionOperate = "operate"
)

var (
	RiceRead              = Permission{Resource: ResourceRice, Action: ActionRead}
	RiceConfigure         = Permission{Resource: ResourceRice, Action: ActionConfigure}
	QQBindingRead         = Permission{Resource: ResourceQQBinding, Action: ActionRead}
	QQBindingBind         = Permission{Resource: ResourceQQBinding, Action: ActionQQBind}
	QQBindingUnbind       = Permission{Resource: ResourceQQBinding, Action: ActionQQUnbind}
	TelegramBindingRead   = Permission{Resource: ResourceTelegramBinding, Action: ActionRead}
	TelegramBindingBind   = Permission{Resource: ResourceTelegramBinding, Action: ActionQQBind}
	TelegramBindingUnbind = Permission{Resource: ResourceTelegramBinding, Action: ActionQQUnbind}
	LuckyWheelRead        = Permission{Resource: ResourceLuckyWheel, Action: ActionRead}
	LuckyWheelConfigure   = Permission{Resource: ResourceLuckyWheel, Action: ActionConfigure}
	LuckyWheelGrant       = Permission{Resource: ResourceLuckyWheel, Action: ActionLuckyWheelGrant}
	PriorityQueueRead     = Permission{Resource: ResourcePriorityQueue, Action: ActionRead}
	PriorityQueueConfig   = Permission{Resource: ResourcePriorityQueue, Action: ActionConfigure}
	InjectionRead         = Permission{Resource: ResourceInjection, Action: ActionRead}
	InjectionConfigure    = Permission{Resource: ResourceInjection, Action: ActionConfigure}
	InjectionOperate      = Permission{Resource: ResourceInjection, Action: ActionInjectionOperate}
)

func init() {
	RegisterResource(ResourceDefinition{
		Resource: ResourceRice,
		LabelKey: "Rice",
		Actions: []ActionDefinition{
			{Action: ActionRead, LabelKey: "View Rice configuration", DescriptionKey: "View global Rice settings and aggregate user quota statistics."},
			{Action: ActionConfigure, LabelKey: "Configure Rice", DescriptionKey: "Change Rice issuance, invite reward and group settings."},
		},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourceQQBinding,
		LabelKey: "QQ binding management",
		Actions: []ActionDefinition{
			{Action: ActionRead, LabelKey: "View QQ bindings", DescriptionKey: "Read QQ bindings and binding statistics for all users."},
			{Action: ActionQQBind, LabelKey: "Bind QQ accounts", DescriptionKey: "Set or replace a user's QQ binding."},
			{Action: ActionQQUnbind, LabelKey: "Unbind QQ accounts", DescriptionKey: "Remove an existing QQ binding."},
		},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourceTelegramBinding,
		LabelKey: "Telegram binding management",
		Actions: []ActionDefinition{
			{Action: ActionRead, LabelKey: "View Telegram bindings", DescriptionKey: "Read Telegram bindings and binding statistics for all users."},
			{Action: ActionQQBind, LabelKey: "Bind Telegram accounts", DescriptionKey: "Set or replace a user's Telegram binding."},
			{Action: ActionQQUnbind, LabelKey: "Unbind Telegram accounts", DescriptionKey: "Remove an existing Telegram binding."},
		},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourceLuckyWheel,
		LabelKey: "Lucky Wheel",
		Actions: []ActionDefinition{
			{Action: ActionRead, LabelKey: "View Lucky Wheel", DescriptionKey: "View wheel configuration, draws and statistics."},
			{Action: ActionConfigure, LabelKey: "Configure Lucky Wheel", DescriptionKey: "Change wheel prizes, probabilities, stock and milestones."},
			{Action: ActionLuckyWheelGrant, LabelKey: "Grant Lucky Wheel chances", DescriptionKey: "Grant or remove paid or promotional draw chances. Economic grant."},
		},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourcePriorityQueue,
		LabelKey: "Priority queue",
		Actions: []ActionDefinition{
			{Action: ActionRead, LabelKey: "View priority queue", DescriptionKey: "View priority queue settings and current status."},
			{Action: ActionConfigure, LabelKey: "Configure priority queue", DescriptionKey: "Change priority queue settings."},
		},
	})
	RegisterResource(ResourceDefinition{
		Resource: ResourceInjection,
		LabelKey: "Injection Center",
		Actions: []ActionDefinition{
			{Action: ActionRead, LabelKey: "View Injection Center operations", DescriptionKey: "Read global Injection Center channels, usage, presets and operations."},
			{Action: ActionConfigure, LabelKey: "Configure Injection Center", DescriptionKey: "Create, edit and remove global Injection Center presets and settings."},
			{Action: ActionInjectionOperate, LabelKey: "Operate Injection Center upstreams", DescriptionKey: "Block or disable upstream operations. Account blocking separately requires risk.ban."},
		},
	})
}
