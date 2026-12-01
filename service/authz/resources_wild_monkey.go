package authz

// 野生猴子（Wild Monkey）的权限资源（spec 340）
//
// 野生猴子是与主站其它业务隔离的一条独立业务线：用户自配上游、按流量计费。
// 因为它涉及「代用户转发 + 扣费」，管理端查看权限必须单独授权：
//   wild_monkey  管理端查看所有用户的野生猴子渠道与用量
//
// 用户自己的面板（建渠道、看用量）走站内登录态 + 自己的数据，不需要独立权限。

const (
	ResourceWildMonkey = "wild_monkey"

	// ActionWildMonkeyRead 查看全部用户的野生猴子渠道与用量
	ActionWildMonkeyRead = "read"
	// ActionWildMonkeyWrite 管理野生猴子配置（如调整单价开关）
	ActionWildMonkeyWrite = "write"
)

var (
	WildMonkeyRead  = Permission{Resource: ResourceWildMonkey, Action: ActionWildMonkeyRead}
	WildMonkeyWrite = Permission{Resource: ResourceWildMonkey, Action: ActionWildMonkeyWrite}
)

func init() {
	RegisterResource(ResourceDefinition{
		Resource: ResourceWildMonkey,
		LabelKey: "Injection Center",
		Actions: []ActionDefinition{
			{
				Action:         ActionWildMonkeyRead,
				LabelKey:       "View Injection Center channels",
				DescriptionKey: "Read every user's Injection Center upstream channels, traffic and charges. Does not reveal upstream keys.",
			},
			{
				Action:         ActionWildMonkeyWrite,
				LabelKey:       "Manage Injection Center settings",
				DescriptionKey: "Change Injection Center settings such as the per-GB price. Economic grant.",
			},
		},
	})
}
