package common

import (
	"crypto/tls"
	//"os"
	//"strconv"
	"sync"
	"time"

	"github.com/google/uuid"
)

var StartTime = time.Now().Unix() // unit: second
var Version = "v0.0.0"            // this hard coding will be replaced automatically when building, no need to manually change
var SystemName = "New API"
var Footer = ""
var Logo = ""
var TopUpLink = ""

// var ChatLink = ""
// var ChatLink2 = ""
var QuotaPerUnit = 500 * 1000.0 // $0.002 / 1K tokens
// 保留旧变量以兼容历史逻辑，实际展示由 general_setting.quota_display_type 控制
var DisplayInCurrencyEnabled = true
var DisplayTokenStatEnabled = true
var DrawingEnabled = true
var TaskEnabled = true
var DataExportEnabled = true
var DataExportInterval = 5         // unit: minute
var DataExportDefaultTime = "hour" // unit: minute
var DefaultCollapseSidebar = false // default value of collapse sidebar

// Any options with "Secret", "Token" in its key won't be return by GetOptions

var SessionSecret = uuid.New().String()
var CryptoSecret = uuid.New().String()
var SessionCookieSecure = false

// DefaultLanguage is the DEFAULT_LANGUAGE environment variable: the language of
// server log lines and of text for a reader who states no language: en, zh-CN
// or zh-TW. English when empty.
var DefaultLanguage string
var SessionCookieTrustedURLs []string

const (
	DefaultUserSessionActiveLimit           = 50
	DefaultUserSessionIssuanceLimit         = 100
	DefaultUserSessionIssuanceWindowSeconds = 24 * 60 * 60
	DefaultUserSessionRevokedRetentionDays  = 7
	DefaultUserSessionHourlyAlertThreshold  = 5000
)

// UserSessionIssuanceUnlimited 是「不限制会话签发次数」的哨兵值（spec 048）。
//
// 背景：老板反馈「近期创建的登录会话过多。请等待滚动时间窗口结束后再试」——
// 这是 USER_SESSION_ISSUANCE_LIMIT（默认 100 次 / 24 小时）触发后的提示。
// 对自用/小团队站点来说这个限制过于严格（一台设备反复登录、多浏览器调试、
// 前端重试都会快速吃满配额），因此需要能**整体关闭**。
//
// 语义约定：`UserSessionIssuanceLimit == 0` 表示**不限制**。
// 判定处统一用 `> 0` 守卫，0 时直接跳过限流逻辑。
//
// 注意：这里必须单独定义常量而不是复用 0 的零值 ——
// 让「关闭限制」成为一个**显式、可搜索**的意图表达，避免后续维护者
// 误以为是没配置而"顺手补上默认值"。
const UserSessionIssuanceUnlimited = 0

var (
	UserSessionActiveLimit           = DefaultUserSessionActiveLimit
	UserSessionIssuanceLimit         = DefaultUserSessionIssuanceLimit
	UserSessionIssuanceWindowSeconds = int64(DefaultUserSessionIssuanceWindowSeconds)
	UserSessionRevokedRetentionDays  = DefaultUserSessionRevokedRetentionDays
	UserSessionHourlyAlertThreshold  = DefaultUserSessionHourlyAlertThreshold
)

// IsUserSessionIssuanceLimited 判断当前是否启用「会话签发次数限制」。
//
// 所有限流判定点都应先调用它，避免每处各写一遍 `> 0` 而漏掉某处。
func IsUserSessionIssuanceLimited() bool {
	return UserSessionIssuanceLimit > UserSessionIssuanceUnlimited
}

var OptionMap map[string]string
var OptionMapRWMutex sync.RWMutex

var ItemsPerPage = 10
var MaxRecentItems = 1000

var PasswordLoginEnabled = true
var PasswordLoginEncryptionEnabled = false
var PasswordRegisterEnabled = true
var EmailVerificationEnabled = false
var GitHubOAuthEnabled = false
var LinuxDOOAuthEnabled = false
var WeChatAuthEnabled = false
var TelegramOAuthEnabled = false
var TurnstileCheckEnabled = false
var RegisterEnabled = true

var EmailDomainRestrictionEnabled = false // 是否启用邮箱域名限制
var EmailAliasRestrictionEnabled = false  // 是否启用邮箱别名限制
var EmailDomainWhitelist = []string{
	"gmail.com",
	"163.com",
	"126.com",
	"qq.com",
	"outlook.com",
	"hotmail.com",
	"icloud.com",
	"yahoo.com",
	"foxmail.com",
}
var EmailLoginAuthServerList = []string{
	"smtp.sendcloud.net",
	"smtp.azurecomm.net",
}

var DebugEnabled bool
var MemoryCacheEnabled bool

var LogConsumeEnabled = true

// IgnoreResponseModelMismatch 关闭日志列表里的「响应模型不一致」警示。
// 只影响展示，不影响上游声明本身的记录（其它排查入口仍可看到三个模型名）。
// 默认 false：保持「不一致就提示」的原行为。
var IgnoreResponseModelMismatch = false

var TLSInsecureSkipVerify bool
var InsecureTLSConfig = &tls.Config{InsecureSkipVerify: true}

var SMTPServer = ""
var SMTPPort = 587
var SMTPSSLEnabled = false
var SMTPStartTLSEnabled = false
var SMTPInsecureSkipVerify = false
var SMTPForceAuthLogin = false
var SMTPAccount = ""
var SMTPFrom = ""
var SMTPToken = ""

var GitHubClientId = ""
var GitHubClientSecret = ""
var LinuxDOClientId = ""
var LinuxDOClientSecret = ""
var LinuxDOMinimumTrustLevel = 0

var WeChatServerAddress = ""
var WeChatServerToken = ""
var WeChatAccountQRCodeImageURL = ""

var TurnstileSiteKey = ""
var TurnstileSecretKey = ""

var TelegramBotToken = ""
var TelegramBotName = ""

var QuotaForNewUser = 0
var QuotaForInviter = 0
var QuotaForInvitee = 0

// Krisphyn 注册三步改造：
// RegisterOAuthRequired 注册须至少绑定一个 OAuth（微信/GitHub/Telegram）。
var RegisterOAuthRequired = false

// RegisterOAuthRequiredSince 「强绑 OAuth」的启用时间戳（unix 秒）。
// 仅对在该时间点之后注册的用户强制；早于该时间注册的老用户豁免。0 = 未记录（视为全部强制）。
var RegisterOAuthRequiredSince int64 = 0

// RegisterEmailWhitelist 邮箱注册白名单（逗号分隔域名/完整地址；空 = 不限制）。
var RegisterEmailWhitelist = ""

// InviteeRewardTiers 受邀者梯度奖励（JSON，按完成 OAuth 数量 1/2/3 档）。
var InviteeRewardTiers = ""

// InviterRewardTiers 邀请者梯度奖励（JSON，按受邀者完成 OAuth 数量 1/2/3 档）。
var InviterRewardTiers = ""

// InviteRewardEnabled 邀请注册奖励总开关（邀请者/受邀者/梯度奖励）。
// 默认开启，保持「额度 > 0 即发放」的历史行为；关闭后只统计邀请人数，不发额度。
var InviteRewardEnabled = true

// ReferralRebateEnabled 推荐返佣总开关（受邀者充值成功后给邀请者返佣）。
var ReferralRebateEnabled = false

// ReferralRebatePercent 返佣比例（百分数，字符串保存以保留小数，如 "5" 表示 5%）。
var ReferralRebatePercent = "0"

// ReferralRebateMaxPerOrder 单笔返佣上限（订单币种），"0" = 不限。
var ReferralRebateMaxPerOrder = "0"

// ReferralRebateMonthlyCap 每个邀请者每月返佣上限（订单币种），"0" = 不限。
var ReferralRebateMonthlyCap = "0"
var ChannelDisableThreshold = 5.0
var AutomaticDisableChannelEnabled = false
var AutomaticEnableChannelEnabled = false
var QuotaRemindEnabled = true
var QuotaRemindThreshold = 1000

// PreConsumedQuota is retained for old option clients; token reservations now
// use quota_setting.pre_consume_multiplier and the estimated input cost.
var PreConsumedQuota = 500

var RetryTimes = 0

//var RootUserEmail = ""

var IsMasterNode bool

const (
	NodeNameSourceManual   = "manual"
	NodeNameSourceHostname = "hostname"
)

// NodeName 节点名称，优先从 NODE_NAME 环境变量读取，未配置时回退主机名。
// 用于审计日志和后台任务中标识节点身份；多实例部署时建议显式配置稳定 NODE_NAME。
var NodeName = ""

// NodeNameSource records how NodeName was chosen so future instance-management
// reporting can distinguish operator-configured names from automatic fallback.
var NodeNameSource = NodeNameSourceHostname

var NodeNameManuallyConfigured bool

var requestInterval int
var RequestInterval time.Duration

var SyncFrequency int // unit is second

var BatchUpdateEnabled = false
var BatchUpdateInterval int

var RelayTimeout int // unit is second

var RelayIdleConnTimeout int // unit is second

var RelayHTTP2PingIdleTimeout int // seconds without incoming frames before probing; 0 disables probes
var RelayHTTP2PingTimeout int     // seconds to wait for a PING acknowledgement

// RelayResponseHeaderTimeout limits how long the relay transport waits for the
// upstream response headers after the request has been fully written.
// 0 disables it (previous behaviour: wait forever).
//
// Note this is NOT the same as RelayTimeout (http.Client.Timeout), which covers
// the whole response read and therefore breaks legitimate long streaming calls.
// ResponseHeaderTimeout only bounds the wait for the response headers; once the
// headers arrive, streaming is unaffected.
var RelayResponseHeaderTimeout int // unit is second
var RelayMaxIdleConns int
var RelayMaxIdleConnsPerHost int

// RelayHTTP2ConnectionShards controls the default number of independent HTTP/2
// connection shards per upstream host when a channel does not set its own value.
// Zero means 1 shard (used by tests that do not call InitEnv).
var RelayHTTP2ConnectionShards int

// RelayTLSHandshakeTimeout bounds a single TLS handshake to an upstream.
// Some upstreams on non-standard ports occasionally take >10s on the first
// handshake from certain egress IPs; the previous hard-coded 10s made adding
// such a channel fail with "net/http: TLS handshake timeout".
var RelayTLSHandshakeTimeout int // unit is second

var GeminiSafetySetting string

// https://docs.cohere.com/docs/safety-modes Type; NONE/CONTEXTUAL/STRICT
var CohereSafetySetting string

const (
	RequestIdKey          = "X-Oneapi-Request-Id"
	UpstreamRequestIdKey  = "X-Upstream-Request-Id"
	ClientRequestIDHeader = "X-Client-Request-Id"
	ClientRequestIDKey    = "client_request_id"
)

const (
	RoleGuestUser  = 0
	RoleCommonUser = 1
	RoleAdminUser  = 10
	RoleRootUser   = 100
)

func IsValidateRole(role int) bool {
	return role == RoleGuestUser || role == RoleCommonUser || role == RoleAdminUser || role == RoleRootUser
}

var (
	FileUploadPermission    = RoleGuestUser
	FileDownloadPermission  = RoleGuestUser
	ImageUploadPermission   = RoleGuestUser
	ImageDownloadPermission = RoleGuestUser
)

// All duration's unit is seconds
// Shouldn't larger then RateLimitKeyExpirationDuration
var (
	GlobalApiRateLimitEnable   bool
	GlobalApiRateLimitNum      int
	GlobalApiRateLimitDuration int64

	GlobalWebRateLimitEnable   bool
	GlobalWebRateLimitNum      int
	GlobalWebRateLimitDuration int64

	GlobalStaticRateLimitEnable   bool
	GlobalStaticRateLimitNum      int
	GlobalStaticRateLimitDuration int64

	CriticalRateLimitEnable   bool
	CriticalRateLimitNum            = 120
	CriticalRateLimitDuration int64 = 20 * 60

	UploadRateLimitNum            = 10
	UploadRateLimitDuration int64 = 60

	DownloadRateLimitNum            = 10
	DownloadRateLimitDuration int64 = 60

	// Per-user search rate limit (applies after authentication, keyed by user ID)
	SearchRateLimitEnable         = true
	SearchRateLimitNum            = 10
	SearchRateLimitDuration int64 = 60
)

var RateLimitKeyExpirationDuration = 20 * time.Minute

const (
	UserStatusEnabled  = 1 // don't use 0, 0 is the default value!
	UserStatusDisabled = 2 // also don't use 0
)

const (
	TokenStatusEnabled   = 1 // don't use 0, 0 is the default value!
	TokenStatusDisabled  = 2 // also don't use 0
	TokenStatusExpired   = 3
	TokenStatusExhausted = 4
)

const (
	RedemptionCodeStatusEnabled  = 1 // don't use 0, 0 is the default value!
	RedemptionCodeStatusDisabled = 2 // also don't use 0
	RedemptionCodeStatusUsed     = 3 // also don't use 0
)

const (
	ChannelStatusUnknown          = 0
	ChannelStatusEnabled          = 1 // don't use 0, 0 is the default value!
	ChannelStatusManuallyDisabled = 2 // also don't use 0
	ChannelStatusAutoDisabled     = 3
)

const (
	TopUpStatusPending = "pending"
	TopUpStatusSuccess = "success"
	TopUpStatusFailed  = "failed"
	TopUpStatusExpired = "expired"
)
