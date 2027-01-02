package middleware

import (
	"fmt"
	"maps"
	"slices"
	"sync"

	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
)

type accessTokenRuleKind int

const (
	// accessTokenRuleScope requires the token to carry scope.
	accessTokenRuleScope accessTokenRuleKind = iota + 1
	// accessTokenRuleAny accepts every valid scoped token; the handler applies
	// its own checks.
	accessTokenRuleAny
	// accessTokenRuleSession rejects every access token, legacy ones included.
	accessTokenRuleSession
)

type accessTokenRouteRule struct {
	kind  accessTokenRuleKind
	scope string
}

var (
	accessTokenAnyRule     = accessTokenRouteRule{kind: accessTokenRuleAny}
	accessTokenSessionRule = accessTokenRouteRule{kind: accessTokenRuleSession}
)

func accessTokenScopeRule(scope string) accessTokenRouteRule {
	return accessTokenRouteRule{kind: accessTokenRuleScope, scope: scope}
}

// accessTokenRouteRules declares the token rule of every dashboard route that
// is not guarded by RequirePermission, keyed by method and gin full path.
// Casbin-guarded routes declare themselves through
// DeclareAccessTokenPermissionRoute when they are registered.
var accessTokenRouteRules = map[string]accessTokenRouteRule{
	// Wild Monkey 用户面板：站内登录态 + 个人令牌都可访问。
	"GET /api/wild-monkey/info":                      accessTokenScopeRule("profile:read"),
	"GET /api/wild-monkey/channels":                  accessTokenScopeRule("profile:read"),
	"GET /api/wild-monkey/usage":                     accessTokenScopeRule("profile:read"),
	"GET /api/wild-monkey/connection":                accessTokenSessionRule, // 返回解密密钥，仅浏览器会话
	"POST /api/wild-monkey/space":                    accessTokenScopeRule("profile:write"),
	"POST /api/wild-monkey/channels":                 accessTokenScopeRule("profile:write"),
	"PUT /api/wild-monkey/channels/:id":              accessTokenScopeRule("profile:write"),
	"DELETE /api/wild-monkey/channels/:id":           accessTokenScopeRule("profile:write"),
	"POST /api/wild-monkey/channels/:id/rotate-key":  accessTokenSessionRule, // 轮换并返回新密钥，仅浏览器会话
	"GET /api/wild-monkey/admin/ops":                 accessTokenScopeRule("wild_monkey:read"),
	"GET /api/wild-monkey/admin/channels":            accessTokenScopeRule("wild_monkey:read"),
	"POST /api/wild-monkey/admin/ops/block-upstream": accessTokenScopeRule("risk_ban:ban"),
	// 注入中心第二批：参数映射 / 调试抓包 / 内置提示词。
	"GET /api/wild-monkey/channels/:id/rules":            accessTokenScopeRule("profile:read"),
	"POST /api/wild-monkey/channels/:id/rules":           accessTokenScopeRule("profile:write"),
	"PUT /api/wild-monkey/channels/:id/rules/:ruleId":    accessTokenScopeRule("profile:write"),
	"DELETE /api/wild-monkey/channels/:id/rules/:ruleId": accessTokenScopeRule("profile:write"),
	"GET /api/wild-monkey/captures":                      accessTokenScopeRule("profile:read"),
	"GET /api/wild-monkey/captures/:captureId":           accessTokenScopeRule("profile:read"),
	"DELETE /api/wild-monkey/captures/:captureId":        accessTokenScopeRule("profile:write"),
	"DELETE /api/wild-monkey/captures":                   accessTokenScopeRule("profile:write"),
	"GET /api/wild-monkey/presets":                       accessTokenScopeRule("profile:read"),
	"GET /api/wild-monkey/admin/presets":                 accessTokenScopeRule("wild_monkey:read"),
	"POST /api/wild-monkey/admin/presets":                accessTokenScopeRule("wild_monkey:read"),
	"PUT /api/wild-monkey/admin/presets/:presetId":       accessTokenScopeRule("wild_monkey:read"),
	"DELETE /api/wild-monkey/admin/presets/:presetId":    accessTokenScopeRule("wild_monkey:read"),
	// 注入中心（原名 Wild Monkey）用户面板：上面 12 条是历史别名，这里是新主路径。
	// 两套规则**必须保持一一对应**，否则用户从新地址进去会被令牌权限挡掉。
	"GET /api/inject-center/info":                          accessTokenScopeRule("profile:read"),
	"GET /api/inject-center/channels":                      accessTokenScopeRule("profile:read"),
	"GET /api/inject-center/usage":                         accessTokenScopeRule("profile:read"),
	"GET /api/inject-center/connection":                    accessTokenSessionRule, // 返回解密密钥，仅浏览器会话
	"POST /api/inject-center/space":                        accessTokenScopeRule("profile:write"),
	"POST /api/inject-center/channels":                     accessTokenScopeRule("profile:write"),
	"PUT /api/inject-center/channels/:id":                  accessTokenScopeRule("profile:write"),
	"DELETE /api/inject-center/channels/:id":               accessTokenScopeRule("profile:write"),
	"POST /api/inject-center/channels/:id/rotate-key":      accessTokenSessionRule, // 轮换并返回新密钥，仅浏览器会话
	"GET /api/inject-center/admin/ops":                     accessTokenScopeRule("wild_monkey:read"),
	"GET /api/inject-center/admin/channels":                accessTokenScopeRule("wild_monkey:read"),
	"POST /api/inject-center/admin/ops/block-upstream":     accessTokenScopeRule("risk_ban:ban"),
	"GET /api/inject-center/channels/:id/rules":            accessTokenScopeRule("profile:read"),
	"POST /api/inject-center/channels/:id/rules":           accessTokenScopeRule("profile:write"),
	"PUT /api/inject-center/channels/:id/rules/:ruleId":    accessTokenScopeRule("profile:write"),
	"DELETE /api/inject-center/channels/:id/rules/:ruleId": accessTokenScopeRule("profile:write"),
	"GET /api/inject-center/captures":                      accessTokenScopeRule("profile:read"),
	"GET /api/inject-center/captures/:captureId":           accessTokenScopeRule("profile:read"),
	"DELETE /api/inject-center/captures/:captureId":        accessTokenScopeRule("profile:write"),
	"DELETE /api/inject-center/captures":                   accessTokenScopeRule("profile:write"),
	"GET /api/inject-center/presets":                       accessTokenScopeRule("profile:read"),
	"GET /api/inject-center/admin/presets":                 accessTokenScopeRule("wild_monkey:read"),
	"POST /api/inject-center/admin/presets":                accessTokenScopeRule("wild_monkey:read"),
	"PUT /api/inject-center/admin/presets/:presetId":       accessTokenScopeRule("wild_monkey:read"),
	"DELETE /api/inject-center/admin/presets/:presetId":    accessTokenScopeRule("wild_monkey:read"),
	// 签到激活码与用户自助端点。
	"GET /api/user/quota/composition": accessTokenScopeRule("wallet:read"),
	// router/api-router.go: top level
	"GET /api/models":                       accessTokenScopeRule("profile:read"),
	"GET /api/status/test":                  accessTokenScopeRule("log:read"),
	"GET /api/pricing":                      accessTokenAnyRule,
	"GET /api/perf-metrics/summary":         accessTokenAnyRule,
	"GET /api/perf-metrics/recent-updates":  accessTokenAnyRule,
	"GET /api/perf-metrics/cache-hit-rates": accessTokenAnyRule,
	"GET /api/perf-metrics":                 accessTokenAnyRule,
	"GET /api/rankings":                     accessTokenAnyRule,
	"POST /api/oauth/state":                 accessTokenSessionRule,
	"POST /api/oauth/email/bind/start":      accessTokenScopeRule("account_security:write"),
	"POST /api/oauth/email/bind/resend":     accessTokenScopeRule("account_security:write"),
	"POST /api/oauth/email/bind":            accessTokenScopeRule("account_security:write"),
	"POST /api/oauth/wechat/bind":           accessTokenScopeRule("account_security:write"),
	"POST /api/oauth/telegram/bind/start":   accessTokenSessionRule,
	"GET /api/oauth/:provider":              accessTokenSessionRule,
	"GET /api/verify/methods":               accessTokenAnyRule,
	"POST /api/verify":                      accessTokenAnyRule,

	// router/api-router.go: /api/user (self)
	"GET /api/user/sessions":                     accessTokenSessionRule,
	"DELETE /api/user/sessions/:sid":             accessTokenSessionRule,
	"POST /api/user/sessions/revoke-others":      accessTokenSessionRule,
	"GET /api/user/self/groups":                  accessTokenScopeRule("profile:read"),
	"GET /api/user/self":                         accessTokenScopeRule("profile:read"),
	"GET /api/user/rice/stats":                   accessTokenScopeRule("profile:read"),
	"GET /api/user/rice/global":                  accessTokenScopeRule("profile:read"),
	"GET /api/user/rice/models":                  accessTokenScopeRule("profile:read"),
	"GET /api/user/self/pass-time-saving":        accessTokenScopeRule("profile:read"),
	"GET /api/user/self/pass-time-saving/stream": accessTokenScopeRule("profile:read"),
	"GET /api/user/models":                       accessTokenScopeRule("profile:read"),
	// spec 251：问卷调查
	"GET /api/survey/active":                      accessTokenScopeRule("profile:read"),
	"GET /api/survey/:id":                         accessTokenScopeRule("profile:read"),
	"POST /api/survey/:id/submit":                 accessTokenScopeRule("profile:write"),
	"GET /api/survey/admin/surveys":               accessTokenScopeRule("survey:read"),
	"GET /api/survey/admin/surveys/:id":           accessTokenScopeRule("survey:read"),
	"GET /api/survey/admin/surveys/:id/responses": accessTokenScopeRule("survey:read"),
	"POST /api/survey/admin/surveys":              accessTokenScopeRule("survey:write"),
	"PUT /api/survey/admin/surveys/:id":           accessTokenScopeRule("survey:write"),
	"DELETE /api/survey/admin/surveys/:id":        accessTokenScopeRule("survey:write"),
	// access_v2：统一访问控制面板（旧 /api/risk/admin/* 已整体删除）。
	// PAT scope 必须与路由上的细粒度 RequirePermission 一致，否则按 spec 339
	// 细粒度授权的管理员签不出能调用同一端点的 PAT。
	// 读操作 risk:read；配置类写 risk_settings:configure（与 RiskSettingsWrite 同）；
	// 账号处置走 risk:write（handler 内再按 ban/unban 细判）。
	"GET /api/account-access/state":                  accessTokenScopeRule("risk:read"),
	"GET /api/account-access/rules":                  accessTokenScopeRule("risk:read"),
	"PUT /api/account-access/rules/:id":              accessTokenScopeRule("risk_settings:configure"),
	"GET /api/account-access/token-patterns":         accessTokenScopeRule("risk:read"),
	"GET /api/account-access/token-patterns/tokens":  accessTokenScopeRule(service.AccessTokenScopeOf(authz.RiskRead)),
	"POST /api/account-access/token-patterns/action": accessTokenScopeRule("risk:write"),
	"GET /api/account-access/gate":                   accessTokenScopeRule("risk:read"),
	"PUT /api/account-access/gate":                   accessTokenScopeRule("risk_settings:configure"),
	"GET /api/account-access/accounts":               accessTokenScopeRule("risk:read"),
	"POST /api/account-access/accounts":              accessTokenScopeRule("risk:write"),
	"GET /api/account-access/ips":                    accessTokenScopeRule("risk:read"),
	"GET /api/account-access/audit":                  accessTokenScopeRule("risk:read"),
	"PUT /api/user/self":                             accessTokenScopeRule("profile:write"),
	"DELETE /api/user/self":                          accessTokenScopeRule("account_security:write"),
	"GET /api/user/access_tokens":                    accessTokenSessionRule,
	"GET /api/user/access_tokens/catalog":            accessTokenSessionRule,
	"GET /api/user/access_tokens/scopes":             accessTokenSessionRule,
	"POST /api/user/access_tokens":                   accessTokenSessionRule,
	"PATCH /api/user/access_tokens/:id":              accessTokenSessionRule,
	// 明文揭示与轮换等价于创建令牌的权限，只允许浏览器会话 + 二次验证
	"POST /api/user/access_tokens/:id/token":  accessTokenSessionRule,
	"POST /api/user/access_tokens/:id/rotate": accessTokenSessionRule,
	"DELETE /api/user/access_tokens/:id":      accessTokenSessionRule,
	"DELETE /api/user/access_tokens/legacy":   accessTokenSessionRule,
	// 工单系统（spec 315）：用户侧仅限浏览器会话，令牌不能代持工单身份；
	// 管理侧按 ticket.read / ticket.write 授权。
	"GET /api/ticket":                          accessTokenSessionRule,
	"POST /api/ticket":                         accessTokenSessionRule,
	"GET /api/ticket/bot/ask":                  accessTokenSessionRule,
	"GET /api/ticket/:id":                      accessTokenSessionRule,
	"POST /api/ticket/:id/reply":               accessTokenSessionRule,
	"POST /api/ticket/:id/close":               accessTokenSessionRule,
	"GET /api/ticket/admin/tickets":            accessTokenScopeRule("ticket:read"),
	"GET /api/ticket/admin/tickets/:id":        accessTokenScopeRule("ticket:read"),
	"POST /api/ticket/admin/tickets/:id/reply": accessTokenScopeRule("ticket:write"),
	"PUT /api/ticket/admin/tickets/:id/status": accessTokenScopeRule("ticket:write"),
	"GET /api/ticket/admin/knowledge":          accessTokenScopeRule("ticket:read"),
	"POST /api/ticket/admin/knowledge":         accessTokenScopeRule("ticket:write"),
	"PUT /api/ticket/admin/knowledge/:id":      accessTokenScopeRule("ticket:write"),
	"DELETE /api/ticket/admin/knowledge/:id":   accessTokenScopeRule("ticket:write"),
	"GET /api/ticket/admin/knowledge/search":   accessTokenScopeRule("ticket:read"),
	"GET /api/user/passkey":                    accessTokenScopeRule("account_security:read"),
	"POST /api/user/passkey/register/begin":    accessTokenScopeRule("account_security:write"),
	"POST /api/user/passkey/register/finish":   accessTokenScopeRule("account_security:write"),
	"POST /api/user/passkey/verify/begin":      accessTokenAnyRule,
	"POST /api/user/passkey/verify/finish":     accessTokenAnyRule,
	"DELETE /api/user/passkey":                 accessTokenScopeRule("account_security:write"),
	"GET /api/user/aff":                        accessTokenScopeRule("wallet:read"),
	"GET /api/user/topup/info":                 accessTokenScopeRule("wallet:read"),
	"GET /api/user/topup/self":                 accessTokenScopeRule("wallet:read"),
	"POST /api/user/topup":                     accessTokenScopeRule("wallet:write"),
	"POST /api/user/pay":                       accessTokenScopeRule("wallet:write"),
	"POST /api/user/amount":                    accessTokenScopeRule("wallet:read"),
	"POST /api/user/stripe/pay":                accessTokenScopeRule("wallet:write"),
	"POST /api/user/stripe/amount":             accessTokenScopeRule("wallet:read"),
	"POST /api/user/creem/pay":                 accessTokenScopeRule("wallet:write"),
	"POST /api/user/waffo/amount":              accessTokenScopeRule("wallet:read"),
	"POST /api/user/waffo/pay":                 accessTokenScopeRule("wallet:write"),
	"POST /api/user/waffo-pancake/amount":      accessTokenScopeRule("wallet:read"),
	"POST /api/user/waffo-pancake/pay":         accessTokenScopeRule("wallet:write"),
	"POST /api/user/aff_transfer":              accessTokenScopeRule("wallet:write"),
	// 邀请统计与返佣转账（spec308 之后的返佣分账功能）
	"GET /api/user/referral_stats":    accessTokenScopeRule("wallet:read"),
	"POST /api/user/rebate_transfer":  accessTokenScopeRule("wallet:write"),
	"PUT /api/user/setting":           accessTokenScopeRule("profile:write"),
	"GET /api/user/2fa/status":        accessTokenScopeRule("account_security:read"),
	"POST /api/user/2fa/setup":        accessTokenScopeRule("account_security:write"),
	"POST /api/user/2fa/enable":       accessTokenScopeRule("account_security:write"),
	"POST /api/user/2fa/disable":      accessTokenScopeRule("account_security:write"),
	"POST /api/user/2fa/backup_codes": accessTokenScopeRule("account_security:write"),

	"GET /api/user/rice/tasks":             accessTokenSessionRule,
	"POST /api/user/rice/tasks/:key/claim": accessTokenSessionRule,

	"GET /api/user/checkin":                        accessTokenScopeRule("wallet:read"),
	"POST /api/user/checkin":                       accessTokenScopeRule("wallet:write"),
	"GET /api/user/oauth/bindings":                 accessTokenScopeRule("account_security:read"),
	"DELETE /api/user/oauth/bindings/:provider_id": accessTokenScopeRule("account_security:write"),

	// router/api-router.go: /api/user (admin)
	"GET /api/user/":                                   accessTokenScopeRule("user:read"),
	"GET /api/user/topup":                              accessTokenScopeRule("billing:read"),
	"POST /api/user/topup/complete":                    accessTokenScopeRule("billing:write"),
	"GET /api/user/search":                             accessTokenScopeRule("user:read"),
	"GET /api/user/:id/oauth/bindings":                 accessTokenScopeRule("user:read"),
	"DELETE /api/user/:id/oauth/bindings/:provider_id": accessTokenScopeRule("user:write"),
	"DELETE /api/user/:id/bindings/:binding_type":      accessTokenScopeRule("user:write"),
	"GET /api/user/:id":                                accessTokenScopeRule("user:read"),
	"POST /api/user/":                                  accessTokenScopeRule("user:write"),
	"POST /api/user/manage":                            accessTokenScopeRule("user:write"),
	"PUT /api/user/":                                   accessTokenScopeRule("user:write"),
	"DELETE /api/user/:id":                             accessTokenScopeRule("user:write"),
	"DELETE /api/user/:id/reset_passkey":               accessTokenScopeRule("user:write"),
	"GET /api/user/2fa/stats":                          accessTokenScopeRule("user:read"),
	"DELETE /api/user/:id/2fa":                         accessTokenScopeRule("user:write"),

	// router/api-router.go: /api/subscription
	"GET /api/subscription/plans":                                    accessTokenScopeRule("wallet:read"),
	"GET /api/subscription/plans/:id/eligibility":                    accessTokenScopeRule("wallet:read"),
	"GET /api/subscription/self":                                     accessTokenScopeRule("wallet:read"),
	"PUT /api/subscription/self/preference":                          accessTokenScopeRule("wallet:write"),
	"POST /api/subscription/balance/pay":                             accessTokenScopeRule("wallet:write"),
	"POST /api/subscription/epay/pay":                                accessTokenScopeRule("wallet:write"),
	"POST /api/subscription/stripe/pay":                              accessTokenScopeRule("wallet:write"),
	"POST /api/subscription/creem/pay":                               accessTokenScopeRule("wallet:write"),
	"POST /api/subscription/waffo-pancake/pay":                       accessTokenScopeRule("wallet:write"),
	"GET /api/concurrency-pass/overview":                             accessTokenScopeRule("wallet:read"),
	"GET /api/subscription/admin/concurrency-pass/pools":             accessTokenScopeRule("billing:read"),
	"PUT /api/subscription/admin/concurrency-pass/pools":             accessTokenScopeRule("billing:write"),
	"GET /api/subscription/admin/orders":                             accessTokenScopeRule("billing:read"),
	"GET /api/subscription/admin/plans":                              accessTokenScopeRule("billing:read"),
	"POST /api/subscription/admin/plans":                             accessTokenScopeRule("billing:write"),
	"PUT /api/subscription/admin/plans/:id":                          accessTokenScopeRule("billing:write"),
	"PATCH /api/subscription/admin/plans/:id":                        accessTokenScopeRule("billing:write"),
	"POST /api/subscription/admin/bind":                              accessTokenScopeRule("billing:write"),
	"POST /api/subscription/admin/plans/:id/subscriptions/reset":     accessTokenScopeRule("billing:write"),
	"GET /api/subscription/admin/users/:id/subscriptions":            accessTokenScopeRule("billing:read"),
	"POST /api/subscription/admin/users/:id/subscriptions":           accessTokenScopeRule("billing:write"),
	"POST /api/subscription/admin/users/:id/subscriptions/reset":     accessTokenScopeRule("billing:write"),
	"POST /api/subscription/admin/user_subscriptions/:id/invalidate": accessTokenScopeRule("billing:write"),
	"DELETE /api/subscription/admin/user_subscriptions/:id":          accessTokenScopeRule("billing:write"),
	// 统一订单视图 / 商业化统计 / 返佣明细与重试（root only，scope 之外仍由 RootAuth 把关）
	"GET /api/subscription/admin/orders/unified":              accessTokenScopeRule("billing:read"),
	"GET /api/subscription/admin/commerce-stats":              accessTokenScopeRule("billing:read"),
	"GET /api/subscription/admin/balance-summary":             accessTokenScopeRule(service.AccessTokenScopeOf(authz.BillingOrderRead)),
	"GET /api/subscription/admin/referral-rebates":            accessTokenScopeRule("billing:read"),
	"POST /api/subscription/admin/referral-rebates/:id/retry": accessTokenScopeRule("billing:write"),

	// Settings rules marked any are scoped in RequireSettingsRoute or by option key.
	// router/api-router.go: /api/option
	"GET /api/option/":                                           accessTokenAnyRule,
	"GET /api/option/rice":                                       accessTokenScopeRule("option:read"),
	"PUT /api/option/rice":                                       accessTokenScopeRule("option:write"),
	"GET /api/option/request_policy":                             accessTokenAnyRule,
	"PATCH /api/option/request_policy":                           accessTokenAnyRule,
	"PUT /api/option/":                                           accessTokenAnyRule,
	"PUT /api/option/groups":                                     accessTokenAnyRule,
	"PUT /api/option/passkey/domains":                            accessTokenAnyRule,
	"GET /api/option/model_pricing":                              accessTokenAnyRule,
	"GET /api/option/model_pricing/issues":                       accessTokenAnyRule,
	"PATCH /api/option/model_pricing":                            accessTokenAnyRule,
	"POST /api/option/model_pricing/convert":                     accessTokenAnyRule,
	"POST /api/option/model_pricing/preview":                     accessTokenAnyRule,
	"POST /api/option/payment_compliance":                        accessTokenSessionRule,
	"GET /api/option/channel_affinity_cache":                     accessTokenAnyRule,
	"DELETE /api/option/channel_affinity_cache":                  accessTokenAnyRule,
	"POST /api/option/rest_model_ratio":                          accessTokenAnyRule,
	"GET /api/option/waffo-pancake/catalog":                      accessTokenAnyRule,
	"POST /api/option/waffo-pancake/pair":                        accessTokenAnyRule,
	"POST /api/option/waffo-pancake/save":                        accessTokenAnyRule,
	"POST /api/option/waffo-pancake/subscription-product":        accessTokenAnyRule,
	"GET /api/option/waffo-pancake/subscription-product-options": accessTokenAnyRule,
	// 邮箱账号池 / 邀请声明文案
	"GET /api/option/email-pool":           accessTokenAnyRule,
	"PUT /api/option/email-pool":           accessTokenAnyRule,
	"GET /api/option/referral_declaration": accessTokenAnyRule,

	// router/api-router.go: /api/conversation-traces (root only; trace content is sensitive)
	"GET /api/conversation-traces/settings":                              accessTokenScopeRule("ops:read"),
	"GET /api/conversation-traces/filters":                               accessTokenScopeRule("ops:read"),
	"PUT /api/conversation-traces/settings":                              accessTokenScopeRule("ops:write"),
	"GET /api/conversation-traces/":                                      accessTokenScopeRule("ops:read"),
	"GET /api/conversation-traces/raw":                                   accessTokenScopeRule("ops:read"),
	"GET /api/conversation-traces/raw/filters":                           accessTokenScopeRule("ops:read"),
	"GET /api/conversation-traces/raw/upload":                            accessTokenScopeRule("ops:read"),
	"PUT /api/conversation-traces/raw/upload/settings":                   accessTokenScopeRule("ops:write"),
	"PUT /api/conversation-traces/raw/upload/archive/settings":           accessTokenScopeRule("ops:write"),
	"POST /api/conversation-traces/raw/upload/prepare":                   accessTokenScopeRule("ops:write"),
	"GET /api/conversation-traces/raw/upload/chunks/:id/download":        accessTokenScopeRule("ops:read"),
	"POST /api/conversation-traces/raw/upload/chunks/:id/download-token": accessTokenScopeRule("ops:read"),
	"POST /api/conversation-traces/raw/upload/chunks/:id/upload":         accessTokenScopeRule("ops:write"),
	"POST /api/conversation-traces/raw/upload/chunks/:id/delete":         accessTokenScopeRule("ops:write"),
	"POST /api/conversation-traces/raw/upload/delete-generated":          accessTokenScopeRule("ops:write"),
	"POST /api/conversation-traces/raw/upload/delete-uploaded":           accessTokenScopeRule("ops:write"),
	"GET /api/conversation-traces/raw/storage":                           accessTokenScopeRule("ops:read"),
	"GET /api/conversation-traces/raw/analytics":                         accessTokenScopeRule("ops:read"),
	"GET /api/conversation-traces/raw/s3/browse":                         accessTokenScopeRule("ops:read"),
	"POST /api/conversation-traces/raw/s3/reconcile":                     accessTokenScopeRule("ops:write"),
	"GET /api/conversation-traces/raw/archive/browse":                    accessTokenScopeRule("ops:read"),
	"GET /api/conversation-traces/raw/:id":                               accessTokenScopeRule("ops:read"),
	"GET /api/conversation-traces/raw/:id/export":                        accessTokenScopeRule("ops:read"),
	"POST /api/conversation-traces/raw/export":                           accessTokenScopeRule("ops:read"),
	"POST /api/conversation-traces/raw/delete":                           accessTokenScopeRule("ops:write"),
	"POST /api/conversation-traces/raw/reconcile":                        accessTokenScopeRule("ops:write"),
	"GET /api/conversation-traces/:id":                                   accessTokenScopeRule("ops:read"),
	"GET /api/conversation-traces/:id/export":                            accessTokenScopeRule("ops:read"),
	"POST /api/conversation-traces/export":                               accessTokenScopeRule("ops:read"),
	"POST /api/conversation-traces/delete":                               accessTokenScopeRule("ops:write"),
	"POST /api/conversation-traces/cleanup/preview":                      accessTokenScopeRule("ops:write"),
	"POST /api/conversation-traces/cleanup":                              accessTokenScopeRule("ops:write"),
	"POST /api/conversation-traces/reconcile":                            accessTokenScopeRule("ops:write"),

	// router/api-router.go: /api/custom-oauth-provider, /api/ratio_sync
	"POST /api/custom-oauth-provider/discovery": accessTokenAnyRule,
	"GET /api/custom-oauth-provider/":           accessTokenAnyRule,
	"GET /api/custom-oauth-provider/:id":        accessTokenAnyRule,
	"POST /api/custom-oauth-provider/":          accessTokenAnyRule,
	"PUT /api/custom-oauth-provider/:id":        accessTokenAnyRule,
	"DELETE /api/custom-oauth-provider/:id":     accessTokenAnyRule,
	"GET /api/ratio_sync/channels":              accessTokenAnyRule,
	"POST /api/ratio_sync/fetch":                accessTokenAnyRule,

	// router/api-router.go: /api/performance, /api/system-task, /api/system-info
	"GET /api/performance/stats":                   accessTokenScopeRule("ops:read"),
	"DELETE /api/performance/disk_cache":           accessTokenScopeRule("ops:write"),
	"POST /api/performance/reset_stats":            accessTokenScopeRule("ops:write"),
	"POST /api/performance/gc":                     accessTokenScopeRule("ops:write"),
	"GET /api/performance/logs":                    accessTokenScopeRule("ops:read"),
	"DELETE /api/performance/logs":                 accessTokenScopeRule("ops:write"),
	"POST /api/system-task/log-cleanup":            accessTokenScopeRule("ops:write"),
	"GET /api/system-task/list":                    accessTokenScopeRule("ops:read"),
	"DELETE /api/system-task/history":              accessTokenScopeRule("ops:write"),
	"GET /api/system-task/current":                 accessTokenScopeRule("ops:read"),
	"GET /api/system-task/:task_id":                accessTokenScopeRule("ops:read"),
	"GET /api/system-info/instances":               accessTokenScopeRule("ops:read"),
	"GET /api/system-info/sync":                    accessTokenScopeRule("ops:read"),
	"DELETE /api/system-info/stale-instances":      accessTokenScopeRule("ops:write"),
	"DELETE /api/system-info/instances/:node_name": accessTokenScopeRule("ops:write"),

	// router/api-router.go: /api/plugin/task
	"GET /api/plugin/task":                           accessTokenScopeRule("plugin:read"),
	"POST /api/plugin/task":                          accessTokenScopeRule("plugin:write"),
	"PUT /api/plugin/task":                           accessTokenScopeRule("plugin:write"),
	"GET /api/plugin/task/runtime/status":            accessTokenScopeRule("plugin:read"),
	"GET /api/plugin/task/marketplace/sources":       accessTokenScopeRule("plugin:read"),
	"PUT /api/plugin/task/marketplace/sources":       accessTokenScopeRule("plugin:write"),
	"GET /api/plugin/task/:key":                      accessTokenScopeRule("plugin:read"),
	"GET /api/plugin/task/:key/icon":                 accessTokenScopeRule("plugin:read"),
	"GET /api/plugin/task/:key/versions":             accessTokenScopeRule("plugin:read"),
	"POST /api/plugin/task/:key/activate":            accessTokenScopeRule("plugin:write"),
	"POST /api/plugin/task/:key/status":              accessTokenScopeRule("plugin:write"),
	"POST /api/plugin/task/:key/dryrun":              accessTokenScopeRule("plugin:write"),
	"DELETE /api/plugin/task/:key/versions/:version": accessTokenScopeRule("plugin:write"),
	// router/api-router.go: /api/request_plugin
	"PUT /api/request_plugin/instances": accessTokenScopeRule("plugin:write"),
	"POST /api/request_plugin/dry_run":  accessTokenScopeRule("plugin:write"),

	// router/channel-router.go: the key route is RootAuth, not Casbin-guarded.
	"POST /api/channel/:id/key": accessTokenScopeRule(service.AccessTokenScopeOf(authz.ChannelSecretView)),

	// spec 073：用户统计页（root-only，路由挂 RootAuth 不走 Casbin）——
	// 之前**没进这张表**，于是 scoped 令牌调它会 403 ACCESS_TOKEN_ROUTE_UNDECLARED，
	// 而权限目录里那个 `user_stats` 资源成了没人接线的孤儿。
	// 现在接上：令牌带 user_stats:read 即可调（root 创建的令牌才能在目录里勾到它）。
	"GET /api/user/stats": accessTokenScopeRule("user_stats:read"),

	// router/authz-router.go
	"GET /api/authz/catalog": accessTokenScopeRule("user:read"),

	// router/api-router.go: /api/token
	"GET /api/token/":            accessTokenScopeRule("api_key:read"),
	"GET /api/token/search":      accessTokenScopeRule("api_key:read"),
	"GET /api/token/auto-groups": accessTokenScopeRule("api_key:read"),
	"GET /api/token/:id":         accessTokenScopeRule("api_key:read"),
	"POST /api/token/:id/key":    accessTokenScopeRule("api_key:reveal"),
	"POST /api/token/":           accessTokenScopeRule("api_key:write"),
	"PUT /api/token/":            accessTokenScopeRule("api_key:write"),
	"DELETE /api/token/:id":      accessTokenScopeRule("api_key:write"),
	"POST /api/token/batch":      accessTokenScopeRule("api_key:write"),
	"POST /api/token/batch/keys": accessTokenScopeRule("api_key:reveal"),

	// router/api-router.go: /api/redemption
	"GET /api/redemption/":           accessTokenScopeRule("redemption:read"),
	"GET /api/redemption/search":     accessTokenScopeRule("redemption:read"),
	"GET /api/redemption/:id":        accessTokenScopeRule("redemption:read"),
	"POST /api/redemption/":          accessTokenScopeRule("redemption:write"),
	"POST /api/redemption/batch":     accessTokenScopeRule("redemption:write"),
	"PUT /api/redemption/":           accessTokenScopeRule("redemption:write"),
	"DELETE /api/redemption/invalid": accessTokenScopeRule("redemption:write"),
	"DELETE /api/redemption/:id":     accessTokenScopeRule("redemption:write"),

	// router/api-router.go: /api/audit, /api/log, /api/data
	"GET /api/audit/self":                       accessTokenScopeRule("usage:read"),
	"GET /api/log/":                             accessTokenScopeRule("log:read"),
	"GET /api/log/stat":                         accessTokenScopeRule("log:read"),
	"GET /api/log/self/stat":                    accessTokenScopeRule("usage:read"),
	"GET /api/log/channel_affinity_usage_cache": accessTokenScopeRule("log:read"),
	"GET /api/log/search":                       accessTokenScopeRule("log:read"),
	"GET /api/log/self":                         accessTokenScopeRule("usage:read"),
	"GET /api/log/self/search":                  accessTokenScopeRule("usage:read"),
	"GET /api/log/export":                       accessTokenScopeRule("log:read"),
	"GET /api/log/self/export":                  accessTokenScopeRule("usage:read"),
	"GET /api/data/":                            accessTokenScopeRule("log:read"),
	"GET /api/data/perf-metrics/summary":        accessTokenScopeRule("log:read"),
	"GET /api/data/users":                       accessTokenScopeRule("log:read"),
	"GET /api/data/self":                        accessTokenScopeRule("usage:read"),
	"GET /api/data/flow":                        accessTokenScopeRule("log:read"),
	"GET /api/data/flow/self":                   accessTokenScopeRule("usage:read"),

	// router/api-router.go: /api/group, /api/prefill_group
	"GET /api/group/":                            accessTokenScopeRule("group:read"),
	"GET /api/group/user-ratio-overrides":        accessTokenScopeRule("group:read"),
	"POST /api/group/user-ratio-overrides":       accessTokenScopeRule("group:write"),
	"DELETE /api/group/user-ratio-overrides/:id": accessTokenScopeRule("group:write"),
	"GET /api/prefill_group/":                    accessTokenScopeRule("group:read"),
	"POST /api/prefill_group/":                   accessTokenScopeRule("group:write"),
	"PUT /api/prefill_group/":                    accessTokenScopeRule("group:write"),
	"DELETE /api/prefill_group/:id":              accessTokenScopeRule("group:write"),

	// router/api-router.go: /api/mj, /api/task
	"GET /api/mj/self":                 accessTokenScopeRule("usage:read"),
	"GET /api/mj/":                     accessTokenScopeRule("log:read"),
	"GET /api/task/self":               accessTokenScopeRule("usage:read"),
	"GET /api/task":                    accessTokenScopeRule("log:read"),
	"GET /api/task/:task_id/artifacts": accessTokenScopeRule("usage:read"),

	// router/api-router.go: /api/vendors, /api/models (admin)
	"POST /api/vendors/operations/preview":  accessTokenScopeRule("model:read"),
	"POST /api/vendors/operations":          accessTokenScopeRule("model:write"),
	"GET /api/vendors/":                     accessTokenScopeRule("model:read"),
	"GET /api/vendors/search":               accessTokenScopeRule("model:read"),
	"GET /api/vendors/:id":                  accessTokenScopeRule("model:read"),
	"POST /api/vendors/":                    accessTokenScopeRule("model:write"),
	"PUT /api/vendors/":                     accessTokenScopeRule("model:write"),
	"DELETE /api/vendors/:id":               accessTokenScopeRule("model:write"),
	"GET /api/models/sync_upstream/preview": accessTokenScopeRule("model:read"),
	"POST /api/models/sync_upstream":        accessTokenScopeRule("model:write"),
	"POST /api/models/delete":               accessTokenScopeRule("model:write"),
	"GET /api/models/missing":               accessTokenScopeRule("model:read"),
	"GET /api/models/square_usage":          accessTokenScopeRule("log:read"),
	"GET /api/models/":                      accessTokenScopeRule("model:read"),
	"GET /api/models/search":                accessTokenScopeRule("model:read"),
	"GET /api/models/:id":                   accessTokenScopeRule("model:read"),
	"POST /api/models/":                     accessTokenScopeRule("model:write"),
	"PUT /api/models/":                      accessTokenScopeRule("model:write"),
	"DELETE /api/models/:id":                accessTokenScopeRule("model:write"),

	// router/api-router.go: /api/deployments
	"GET /api/deployments/settings":                     accessTokenScopeRule("deployment:read"),
	"POST /api/deployments/settings/test-connection":    accessTokenScopeRule("deployment:write"),
	"GET /api/deployments/":                             accessTokenScopeRule("deployment:read"),
	"GET /api/deployments/search":                       accessTokenScopeRule("deployment:read"),
	"POST /api/deployments/test-connection":             accessTokenScopeRule("deployment:write"),
	"GET /api/deployments/hardware-types":               accessTokenScopeRule("deployment:read"),
	"GET /api/deployments/locations":                    accessTokenScopeRule("deployment:read"),
	"GET /api/deployments/available-replicas":           accessTokenScopeRule("deployment:read"),
	"POST /api/deployments/price-estimation":            accessTokenScopeRule("deployment:read"),
	"GET /api/deployments/check-name":                   accessTokenScopeRule("deployment:read"),
	"POST /api/deployments/":                            accessTokenScopeRule("deployment:write"),
	"GET /api/deployments/:id":                          accessTokenScopeRule("deployment:read"),
	"GET /api/deployments/:id/logs":                     accessTokenScopeRule("deployment:read"),
	"GET /api/deployments/:id/containers":               accessTokenScopeRule("deployment:read"),
	"GET /api/deployments/:id/containers/:container_id": accessTokenScopeRule("deployment:read"),
	"PUT /api/deployments/:id":                          accessTokenScopeRule("deployment:write"),
	"PUT /api/deployments/:id/name":                     accessTokenScopeRule("deployment:write"),
	"POST /api/deployments/:id/extend":                  accessTokenScopeRule("deployment:write"),
	"DELETE /api/deployments/:id":                       accessTokenScopeRule("deployment:write"),

	// ---- spec 074：补齐历史遗漏（此前这些路由对 scoped 令牌一律 403 UNDECLARED）----
	// 公开页（本来就不需要登录）：任何有效 scoped 令牌都放行
	"GET /api/avatar/:user_id":           accessTokenAnyRule,
	"GET /api/announcement-image/:name":  accessTokenAnyRule,
	"GET /api/vendor/icon/:name":         accessTokenAnyRule,
	"GET /api/oauth/wechat/qrcode":       accessTokenAnyRule,
	"GET /api/oauth/wechat/status":       accessTokenAnyRule,
	"GET /api/rankings/sponsors":         accessTokenAnyRule,
	"GET /api/rankings/sponsor/overview": accessTokenAnyRule,

	// 赞助榜（调账 = 动钱 → 复用 user:quota_write）
	"GET /api/rankings/sponsor/adjustments":       accessTokenScopeRule("user:read"),
	"GET /api/rankings/sponsor/search_user":       accessTokenScopeRule("user:read"),
	"POST /api/rankings/sponsor/adjust":           accessTokenScopeRule("user:quota_write"),
	"DELETE /api/rankings/sponsor/adjustment/:id": accessTokenScopeRule("user:quota_write"),

	// 个人资料扩展
	"GET /api/user/self/declared-groups": accessTokenScopeRule("profile:read"),
	"POST /api/user/declaration":         accessTokenScopeRule("profile:write"),
	"POST /api/user/avatar":              accessTokenScopeRule("profile:write"),
	"DELETE /api/user/avatar":            accessTokenScopeRule("profile:write"),

	// 供应商图标（上传 = 改模型元数据）
	"POST /api/vendors/icon": accessTokenScopeRule("model:write"),

	// 系统设置：邮件测试
	"GET /api/option/email_test/scenarios": accessTokenAnyRule,
	"POST /api/option/email_test/send":     accessTokenAnyRule,

	// router/api-router.go: /api/image-tasks（用户自己的生图 / 音频 / 视频任务与提示词库）
	"POST /api/image-tasks/":                      accessTokenScopeRule("usage:write"),
	"POST /api/image-tasks/reference":             accessTokenScopeRule("usage:write"),
	"GET /api/image-tasks/":                       accessTokenScopeRule("usage:read"),
	"DELETE /api/image-tasks/":                    accessTokenScopeRule("usage:write"),
	"GET /api/image-tasks/quota":                  accessTokenScopeRule("usage:read"),
	"GET /api/image-tasks/models":                 accessTokenScopeRule("usage:read"),
	"GET /api/image-tasks/groups":                 accessTokenScopeRule("usage:read"),
	"GET /api/image-tasks/stats":                  accessTokenScopeRule("usage:read"),
	"GET /api/image-tasks/video-models":           accessTokenScopeRule("usage:read"),
	"GET /api/image-tasks/voices":                 accessTokenScopeRule("usage:read"),
	"GET /api/image-tasks/prompt-assets":          accessTokenScopeRule("usage:read"),
	"POST /api/image-tasks/prompt-assets":         accessTokenScopeRule("usage:write"),
	"PUT /api/image-tasks/prompt-assets/:id":      accessTokenScopeRule("usage:write"),
	"DELETE /api/image-tasks/prompt-assets/:id":   accessTokenScopeRule("usage:write"),
	"POST /api/image-tasks/prompt-assets/:id/use": accessTokenScopeRule("usage:write"),
	// 生图结果文件按文件名公开读取（无鉴权）。
	"GET /api/image-tasks/file/:name": accessTokenAnyRule,
	// 绘图日志预览图按内容哈希公开读取（无鉴权）。
	"GET /api/image-logs/file/:name": accessTokenAnyRule,

	// router/api-router.go: /api/model-monitor（测活，仅 root）
	"GET /api/model-monitor/models":     accessTokenScopeRule("model:read"),
	"GET /api/model-monitor/config":     accessTokenAnyRule, // Scoped by RequireSettingsRoute.
	"GET /api/model-monitor/ping/state": accessTokenScopeRule("model:read"),
	// 主动出站探测属运维动作
	"POST /api/model-monitor/ping": accessTokenScopeRule("ops:write"),

	// router/api-router.go: /api/priority-queue（并发与优先级系统配置，仅 root）
	"GET /api/priority-queue/config": accessTokenScopeRule("option:read"),
	"GET /api/priority-queue/status": accessTokenScopeRule("option:read"),
	"PUT /api/priority-queue/config": accessTokenScopeRule("option:write"),

	// router/api-router.go: /api/rice/admin（Rice 用户额度与统计）
	"GET /api/rice/admin/overview":          accessTokenScopeRule("rice:read"),
	"GET /api/rice/admin/users":             accessTokenScopeRule("rice:read"),
	"POST /api/rice/admin/users/:id/adjust": accessTokenScopeRule("rice:configure"),
	"GET /api/rice/admin/model-limits":      accessTokenScopeRule("rice:read"),
	"POST /api/rice/admin/model-limits":     accessTokenScopeRule("rice:configure"),

	// router/api-router.go: /api/models/group-models（分组可用模型，AdminAuth）
	"GET /api/models/group-models": accessTokenScopeRule("model:read"),

	// router/api-router.go: /api/user 预注销名单（管理员）
	"GET /api/user/pre-deleted":                  accessTokenScopeRule("user:read"),
	"POST /api/user/pre-deleted/scan":            accessTokenScopeRule("user:write"),
	"POST /api/user/pre-deleted/:id/restore":     accessTokenScopeRule("user:write"),
	"POST /api/user/pre-deleted/:id/hard-delete": accessTokenScopeRule("user:write"),

	// 管理员调整用户订阅额度 = 动钱
	"POST /api/subscription/admin/user_subscriptions/:id/quota": accessTokenScopeRule("billing:write"),

	// 个人邀请奖励合规声明（需要安全确认）
	"POST /api/user/referral-declaration": accessTokenScopeRule("account_security:write"),

	// OAuth 流程状态走浏览器会话语义
	"GET /api/oauth/state/intent": accessTokenSessionRule,

	// router/relay-router.go：playground 各端点与 API key 转发同语义
	"POST /pg/images/generations": accessTokenSessionRule,
	"POST /pg/images/edits":       accessTokenSessionRule,
	"POST /pg/audio/speech":       accessTokenSessionRule,
	"POST /pg/videos":             accessTokenSessionRule,
	"GET /pg/videos/:task_id":     accessTokenSessionRule,

	// router/relay-router.go
	"POST /pg/chat/completions": accessTokenSessionRule,

	// Fork public & session-only & user & Casbin admin routes
	"GET /api/ticket-attachment/:name": accessTokenAnyRule,

	"POST /api/channel/verify-upstream-credential": accessTokenSessionRule,
	"POST /api/channel/upstream/detect":            accessTokenSessionRule,
	"POST /api/channel/:id/upstream-credential":    accessTokenSessionRule,
	"DELETE /api/channel/:id/upstream-credential":  accessTokenSessionRule,
	"GET /api/channel/:id/upstream-credential":     accessTokenSessionRule,

	// Aggregated upstream account management (root session only)
	"GET /api/upstream/accounts":                          accessTokenSessionRule,
	"POST /api/upstream/accounts":                         accessTokenSessionRule,
	"GET /api/upstream/accounts/:id":                      accessTokenSessionRule,
	"PUT /api/upstream/accounts/:id":                      accessTokenSessionRule,
	"DELETE /api/upstream/accounts/:id":                   accessTokenSessionRule,
	"GET /api/upstream/accounts/:id/profile":              accessTokenSessionRule,
	"GET /api/upstream/accounts/:id/keys":                 accessTokenSessionRule,
	"POST /api/upstream/accounts/:id/keys":                accessTokenSessionRule,
	"PUT /api/upstream/accounts/:id/keys/:keyId":          accessTokenSessionRule,
	"DELETE /api/upstream/accounts/:id/keys/:keyId":       accessTokenSessionRule,
	"GET /api/upstream/accounts/:id/groups":               accessTokenSessionRule,
	"GET /api/upstream/accounts/:id/models":               accessTokenSessionRule,
	"GET /api/upstream/accounts/:id/usage":                accessTokenSessionRule,
	"GET /api/upstream/accounts/:id/logs":                 accessTokenSessionRule,
	"POST /api/upstream/accounts/:id/password":            accessTokenSessionRule,
	"GET /api/upstream/dashboard":                         accessTokenSessionRule,
	"POST /api/upstream/sync":                             accessTokenSessionRule,
	"POST /api/upstream/login-config":                     accessTokenSessionRule,
	"GET /api/upstream/accounts/:id/model-changes":        accessTokenSessionRule,
	"POST /api/upstream/accounts/:id/model-changes/check": accessTokenSessionRule,
	"POST /api/ticket/upload":                             accessTokenSessionRule,
	"GET /api/refund-qrcode/:name":                        accessTokenSessionRule,
	"GET /api/user/refund/qrcode/:name":                   accessTokenSessionRule,
	"POST /api/user/refund/qrcode":                        accessTokenSessionRule,
	"POST /api/user/refund/apply":                         accessTokenSessionRule,
	"POST /api/user/refund/:id/cancel":                    accessTokenSessionRule,

	"GET /api/lucky-wheel/config":               accessTokenScopeRule("wallet:read"),
	"GET /api/lucky-wheel/me":                   accessTokenScopeRule("wallet:read"),
	"GET /api/lucky-wheel/milestone":            accessTokenScopeRule("wallet:read"),
	"POST /api/lucky-wheel/draw":                accessTokenScopeRule("wallet:write"),
	"GET /api/user/qq/status":                   accessTokenScopeRule("profile:read"),
	"POST /api/user/qq/bind-code":               accessTokenScopeRule("account_security:write"),
	"GET /api/user/telegram/status":             accessTokenScopeRule("profile:read"),
	"POST /api/user/telegram/bind-code":         accessTokenScopeRule("account_security:write"),
	"GET /api/user/empty-output-refund/summary": accessTokenScopeRule("wallet:read"),
	"GET /api/user/refund/settings":             accessTokenScopeRule("wallet:read"),
	"GET /api/user/refund/eligible-orders":      accessTokenScopeRule("wallet:read"),
	"GET /api/user/refund/self":                 accessTokenScopeRule("wallet:read"),

	"GET /api/system-info/live":                  accessTokenScopeRule(service.AccessTokenScopeOf(authz.OpsRead)),
	"GET /api/system-info/live/history":          accessTokenScopeRule(service.AccessTokenScopeOf(authz.OpsRead)),
	"GET /api/account-access/tokens":             accessTokenScopeRule(service.AccessTokenScopeOf(authz.RiskRead)),
	"POST /api/account-access/tokens/:id/revoke": accessTokenScopeRule(service.AccessTokenScopeOf(authz.RiskWrite)),
	"POST /api/option/announcement-image":        accessTokenAnyRule,
	"GET /api/lucky-wheel/admin/config":          accessTokenScopeRule(service.AccessTokenScopeOf(authz.LuckyWheelRead)),
	"PUT /api/lucky-wheel/admin/config":          accessTokenScopeRule(service.AccessTokenScopeOf(authz.LuckyWheelConfigure)),
	"GET /api/lucky-wheel/admin/draws":           accessTokenScopeRule(service.AccessTokenScopeOf(authz.LuckyWheelRead)),
	"POST /api/lucky-wheel/admin/grant":          accessTokenScopeRule(service.AccessTokenScopeOf(authz.LuckyWheelGrant)),
	"GET /api/lucky-wheel/admin/stats":           accessTokenScopeRule(service.AccessTokenScopeOf(authz.LuckyWheelRead)),
	"GET /api/user/refund/list":                  accessTokenScopeRule(service.AccessTokenScopeOf(authz.RefundRead)),
	"POST /api/user/refund/:id/review":           accessTokenScopeRule(service.AccessTokenScopeOf(authz.RefundWrite)),
	"GET /api/user/qq/list":                      accessTokenScopeRule(service.AccessTokenScopeOf(authz.QQBindingRead)),
	"POST /api/user/qq/set":                      accessTokenScopeRule(service.AccessTokenScopeOf(authz.QQBindingBind)),
	"POST /api/user/qq/clear":                    accessTokenScopeRule(service.AccessTokenScopeOf(authz.QQBindingUnbind)),
	"GET /api/user/telegram/list":                accessTokenScopeRule(service.AccessTokenScopeOf(authz.TelegramBindingRead)),
	"POST /api/user/telegram/set":                accessTokenScopeRule(service.AccessTokenScopeOf(authz.TelegramBindingBind)),
	"POST /api/user/telegram/clear":              accessTokenScopeRule(service.AccessTokenScopeOf(authz.TelegramBindingUnbind)),

	// Ticket unread & commerce profit
	"GET /api/ticket/unread":                                 accessTokenSessionRule,
	"GET /api/resource-match/mine":                           accessTokenSessionRule,
	"GET /api/resource-match/unread":                         accessTokenSessionRule,
	"GET /api/resource-match/submissions/:id/messages":       accessTokenSessionRule,
	"POST /api/resource-match/submissions":                   accessTokenSessionRule,
	"POST /api/resource-match/submissions/:id/messages":      accessTokenSessionRule,
	"GET /api/resource-match/admin/submissions":              accessTokenSessionRule,
	"PATCH /api/resource-match/admin/submissions/:id/status": accessTokenSessionRule,
	"GET /api/ticket/admin/unread":                           accessTokenScopeRule("ticket:read"),
	"GET /api/subscription/admin/commerce-profit":            accessTokenScopeRule(service.AccessTokenScopeOf(authz.BillingOrderRead)),
	"GET /api/subscription/admin/receipts":                   accessTokenSessionRule,
	"GET /api/subscription/admin/receipts/:id/image":         accessTokenSessionRule,

	"GET /api/subscription/admin/ledger":             accessTokenSessionRule,
	"GET /api/subscription/admin/ledger/:id/image":   accessTokenSessionRule,
	"GET /api/subscription/admin/ledger/:id/history": accessTokenSessionRule,
	"POST /api/subscription/admin/ledger":            accessTokenSessionRule,
	"POST /api/subscription/admin/ledger/close":      accessTokenSessionRule,

	// 指纹测试仅管理员可用；展示区与目录只读，均仅接受浏览器会话。
	"GET /api/fingerprint/catalog":        accessTokenSessionRule,
	"GET /api/fingerprint/showcase":       accessTokenSessionRule,
	"GET /api/fingerprint/records":        accessTokenSessionRule,
	"GET /api/fingerprint/jobs":           accessTokenSessionRule,
	"POST /api/fingerprint/jobs":          accessTokenSessionRule,
	"POST /api/fingerprint/records":       accessTokenSessionRule,
	"POST /api/fingerprint/sample":        accessTokenSessionRule,
	"POST /api/fingerprint/jobs/:id/vote": accessTokenSessionRule,
	"DELETE /api/fingerprint/jobs/:id":    accessTokenSessionRule,
	"POST /api/fingerprint/jobs/delete":   accessTokenSessionRule,
	// 智商测试 · 自行车测试：画廊浏览与管理员维护都仅接受浏览器会话。
	"GET /api/pelican/groups":                     accessTokenSessionRule,
	"GET /api/pelican/drawings":                   accessTokenSessionRule,
	"GET /api/pelican/drawings/:id":               accessTokenSessionRule,
	"GET /api/pelican/admin/prompts":              accessTokenSessionRule,
	"POST /api/pelican/admin/prompts":             accessTokenSessionRule,
	"PUT /api/pelican/admin/prompts/:id":          accessTokenSessionRule,
	"DELETE /api/pelican/admin/prompts/:id":       accessTokenSessionRule,
	"GET /api/pelican/admin/pool":                 accessTokenSessionRule,
	"POST /api/pelican/admin/pool":                accessTokenSessionRule,
	"PUT /api/pelican/admin/pool/:id":             accessTokenSessionRule,
	"DELETE /api/pelican/admin/pool/:id":          accessTokenSessionRule,
	"GET /api/pelican/admin/settings":             accessTokenSessionRule,
	"PUT /api/pelican/admin/settings":             accessTokenSessionRule,
	"POST /api/pelican/admin/pool/random":         accessTokenSessionRule,
	"POST /api/pelican/admin/run":                 accessTokenSessionRule,
	"POST /api/pelican/admin/upload-drawing":      accessTokenSessionRule,
	"GET /api/pelican/admin/drawings":             accessTokenSessionRule,
	"GET /api/pelican/admin/drawings/:id":         accessTokenSessionRule,
	"POST /api/pelican/admin/drawings/:id/review": accessTokenSessionRule,
	"POST /api/pelican/admin/drawings/:id/retry":  accessTokenSessionRule,
	"DELETE /api/pelican/admin/drawings/:id":      accessTokenSessionRule,

	// 补货、售后和卖家上传。保持用户端只接受浏览器会话。
	"GET /api/market/admin/restock-requests":              accessTokenSessionRule,
	"GET /api/market/after-sales/:id":                     accessTokenSessionRule,
	"GET /api/market/inbox-summary":                       accessTokenSessionRule,
	"GET /api/market/restock-requests":                    accessTokenSessionRule,
	"GET /api/market/seller/after-sales":                  accessTokenSessionRule,
	"GET /api/market/seller/restock-requests":             accessTokenSessionRule,
	"POST /api/market/admin/after-sales/:id/close":        accessTokenSessionRule,
	"POST /api/market/admin/restock-requests/:id/handle":  accessTokenSessionRule,
	"POST /api/market/after-sales/:id/messages":           accessTokenSessionRule,
	"POST /api/market/products/:id/restock-requests":      accessTokenSessionRule,
	"POST /api/market/seller/file":                        accessTokenSessionRule,
	"POST /api/market/seller/image":                       accessTokenSessionRule,
	"POST /api/market/seller/restock-requests/:id/handle": accessTokenSessionRule,

	// Market（卡密市场）：公开图片走任意 token，用户/卖家购密与售后仅限浏览器会话，管理端按 Casbin 权限映射
	"GET /api/market-image/:name":                        accessTokenAnyRule,
	"GET /api/market/products":                           accessTokenSessionRule,
	"GET /api/market/products/:id":                       accessTokenSessionRule,
	"POST /api/market/orders":                            accessTokenSessionRule,
	"GET /api/market/orders":                             accessTokenSessionRule,
	"GET /api/market/orders/:id":                         accessTokenSessionRule,
	"GET /api/market/download":                           accessTokenSessionRule,
	"POST /api/market/after-sales":                       accessTokenSessionRule,
	"GET /api/market/after-sales":                        accessTokenSessionRule,
	"GET /api/market/seller/deposit":                     accessTokenSessionRule,
	"POST /api/market/seller/deposit":                    accessTokenSessionRule,
	"GET /api/market/seller/products":                    accessTokenSessionRule,
	"POST /api/market/seller/products":                   accessTokenSessionRule,
	"GET /api/market/seller/products/:id":                accessTokenSessionRule,
	"GET /api/market/seller/products/:id/preview":        accessTokenSessionRule,
	"PUT /api/market/seller/products/:id":                accessTokenSessionRule,
	"PATCH /api/market/seller/products/:id/status":       accessTokenSessionRule,
	"DELETE /api/market/seller/products/:id":             accessTokenSessionRule,
	"POST /api/market/seller/products/:id/stock":         accessTokenSessionRule,
	"GET /api/market/seller/products/:id/test-content":   accessTokenSessionRule,
	"GET /api/market/seller/stats":                       accessTokenSessionRule,
	"GET /api/market/admin/audits":                       accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"GET /api/market/admin/deposit":                      accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"PATCH /api/market/admin/deposit":                    accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"POST /api/market/admin/products/:id/audit":          accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"GET /api/market/admin/products/:id/test-content":    accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketContentRead)),
	"GET /api/market/admin/products":                     accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"GET /api/market/admin/products/:id":                 accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"GET /api/market/admin/products/:id/preview":         accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"POST /api/market/admin/products":                    accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"PUT /api/market/admin/products/:id":                 accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"PATCH /api/market/admin/products/:id/status":        accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"DELETE /api/market/admin/products/:id":              accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"POST /api/market/admin/products/:id/stock":          accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"POST /api/market/admin/products/:id/stock-quantity": accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"GET /api/market/admin/products/:id/stock":           accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"DELETE /api/market/admin/stock/:id":                 accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"GET /api/market/admin/orders":                       accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"POST /api/market/admin/orders/:id/resend":           accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"POST /api/market/admin/orders/:id/refund":           accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"GET /api/market/admin/orders/:id/content":           accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketContentRead)),
	"GET /api/market/admin/stats":                        accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"GET /api/market/admin/logs":                         accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"GET /api/market/admin/after-sales":                  accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketRead)),
	"POST /api/market/admin/after-sales/:id/reply":       accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"POST /api/market/admin/image":                       accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
	"POST /api/market/admin/file":                        accessTokenScopeRule(service.AccessTokenScopeOf(authz.MarketWrite)),
}

var (
	permissionRouteRulesMu sync.RWMutex
	permissionRouteRules   = map[string]accessTokenRouteRule{}
)

// DeclareAccessTokenPermissionRoute records that the Casbin permission guarding
// a route is also the token scope it requires. It runs while routes are
// registered and panics on conflicting declarations.
func DeclareAccessTokenPermissionRoute(method, fullPath string, permission authz.Permission) {
	key := method + " " + fullPath
	rule := accessTokenScopeRule(service.AccessTokenScopeOf(permission))
	if _, ok := accessTokenRouteRules[key]; ok {
		panic(fmt.Sprintf("access token route %s is declared twice", key))
	}
	permissionRouteRulesMu.Lock()
	defer permissionRouteRulesMu.Unlock()
	if existing, ok := permissionRouteRules[key]; ok && existing != rule {
		panic(fmt.Sprintf("access token route %s is declared with %s and %s", key, existing.scope, rule.scope))
	}
	permissionRouteRules[key] = rule
}

// AccessTokenRouteRule returns the rule for "METHOD /full/path".
func AccessTokenRouteRule(key string) (accessTokenRouteRule, bool) {
	if rule, ok := accessTokenRouteRules[key]; ok {
		return rule, true
	}
	permissionRouteRulesMu.RLock()
	defer permissionRouteRulesMu.RUnlock()
	rule, ok := permissionRouteRules[key]
	return rule, ok
}

// AccessTokenRouteRuleKeys lists every declared route key, sorted.
func AccessTokenRouteRuleKeys() []string {
	permissionRouteRulesMu.RLock()
	keys := slices.Collect(maps.Keys(permissionRouteRules))
	permissionRouteRulesMu.RUnlock()
	keys = slices.AppendSeq(keys, maps.Keys(accessTokenRouteRules))
	slices.Sort(keys)
	return keys
}

// Scope returns the token scope the rule requires, or "" for any/session rules.
func (rule accessTokenRouteRule) Scope() string {
	return rule.scope
}

// Kind names the rule category: "scope", "any" or "session".
func (rule accessTokenRouteRule) Kind() string {
	switch rule.kind {
	case accessTokenRuleScope:
		return "scope"
	case accessTokenRuleAny:
		return "any"
	case accessTokenRuleSession:
		return "session"
	}
	return ""
}
