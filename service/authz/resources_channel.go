package authz

const (
	ResourceChannel = "channel"

	ActionRead    = "read"
	ActionOperate = "operate"
	ActionWrite   = "write"

	// spec 074：把原来一坨的 `sensitive_write` 拆成 6 个细权限。
	//
	// 老板要求：「如果是 key，那我们就把它给拆成 key；如果它包含其他的，
	// 我们就给它拆成小功能」。
	//
	// 拆之前 sensitive_write 一个权限同时管着：建渠道 / 删渠道 / 改 key /
	// 改上游地址 / 改覆盖 / 拉模型 / Codex 刷新 / Ollama / 复制渠道 —— 粒度太粗。
	// 拆之后**读侧与写侧对称**（读侧 spec 064 已有 secret_view / base_url_view）。
	//
	// ★ 全部 **DefaultRoles 留空 = 默认只有 root**（与 user.quota_write 同款），
	//   root 可以按人单独授予某一个。
	ActionCreate        = "create"
	ActionDelete        = "delete"
	ActionKeyWrite      = "key_write"
	ActionBaseURLWrite  = "base_url_write"
	ActionOverrideWrite = "override_write"
	ActionUpstreamOps   = "upstream_ops"

	ActionSecretView = "secret_view"
	// spec 064：把「上游 API 地址」从 sensitive_write 里拆出来单独控制。
	ActionBaseURLView = "base_url_view"
)

var (
	ChannelRead          = Permission{Resource: ResourceChannel, Action: ActionRead}
	ChannelOperate       = Permission{Resource: ResourceChannel, Action: ActionOperate}
	ChannelWrite         = Permission{Resource: ResourceChannel, Action: ActionWrite}
	ChannelCreate        = Permission{Resource: ResourceChannel, Action: ActionCreate}
	ChannelDelete        = Permission{Resource: ResourceChannel, Action: ActionDelete}
	ChannelKeyWrite      = Permission{Resource: ResourceChannel, Action: ActionKeyWrite}
	ChannelBaseURLWrite  = Permission{Resource: ResourceChannel, Action: ActionBaseURLWrite}
	ChannelOverrideWrite = Permission{Resource: ResourceChannel, Action: ActionOverrideWrite}
	ChannelUpstreamOps   = Permission{Resource: ResourceChannel, Action: ActionUpstreamOps}
	ChannelSecretView    = Permission{Resource: ResourceChannel, Action: ActionSecretView}
	ChannelBaseURLView   = Permission{Resource: ResourceChannel, Action: ActionBaseURLView}
)

func init() {
	// 说明：6 个写权限都**不写 DefaultRoles** → 默认只有 root（与 user.quota_write 同款），
	// root 可按人单独授予某一个。
	RegisterResource(ResourceDefinition{
		Resource: ResourceChannel,
		LabelKey: "Channel Management",
		Actions: []ActionDefinition{
			{
				Action:         ActionRead,
				LabelKey:       "Read channels",
				DescriptionKey: "View channel lists and details without secrets.",
				// spec 253：管理员默认不带任何权限，由 root 逐项授予。
			},
			{
				Action:         ActionOperate,
				LabelKey:       "Operate channels",
				DescriptionKey: "Test channels, refresh balances, and enable/disable individual, batch, or tagged channels.",
				// spec 253：管理员默认不带任何权限，由 root 逐项授予。
			},
			{
				Action:         ActionWrite,
				LabelKey:       "Edit channel routing",
				DescriptionKey: "Edit non-sensitive settings such as models, groups, and routing rules.",
				// spec 253：管理员默认不带任何权限，由 root 逐项授予。
			},
			{
				Action:         ActionBaseURLView,
				LabelKey:       "View channel API addresses",
				DescriptionKey: "See the upstream base URL of a channel. Without it the address is masked in every response.",
			},
			{
				Action:         ActionSecretView,
				LabelKey:       "View channel secret keys",
				DescriptionKey: "See complete channel keys. Without it keys are masked in every response and only root can reveal them after secure verification.",
			},
			// ---- spec 074 新增的 6 个写权限（默认全部仅 root）----
			{
				Action:         ActionCreate,
				LabelKey:       "Create channels",
				DescriptionKey: "Create new channels. Usually needs the key or address edit rights to be useful.",
			},
			{
				Action:         ActionDelete,
				LabelKey:       "Delete channels",
				DescriptionKey: "Delete individual, batch, or disabled channels.",
			},
			{
				Action:         ActionKeyWrite,
				LabelKey:       "Edit channel keys",
				DescriptionKey: "Change a channel's upstream API key. Holding it also lets you view keys (edit implies view).",
			},
			{
				Action:         ActionBaseURLWrite,
				LabelKey:       "Edit channel base URLs",
				DescriptionKey: "Change a channel's upstream base URL. Holding it also lets you view addresses (edit implies view).",
			},
			{
				Action:         ActionOverrideWrite,
				LabelKey:       "Edit channel overrides",
				DescriptionKey: "Change parameter/header overrides, the OpenAI organization, and advanced channel settings.",
			},
			{
				Action:         ActionUpstreamOps,
				LabelKey:       "Channel upstream operations",
				DescriptionKey: "Fetch models from upstream, refresh Codex credentials, manage Ollama models, and copy channels.",
			},
		},
	})
}
