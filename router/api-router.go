package router

import (
	"net/http"

	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/service/authz"

	// Import oauth package to register providers via init()
	_ "github.com/QuantumNous/new-api/oauth"

	"github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"
)

func SetApiRouter(router *gin.Engine) {
	apiRouter := router.Group("/api")
	apiRouter.Use(middleware.RouteTag("api"))
	compress := gzip.Gzip(gzip.DefaultCompression, gzip.WithExcludedPaths([]string{"/api/conversation-traces/export"}))
	apiRouter.Use(func(c *gin.Context) {
		// The streaming handler flushes its own gzip writer at each chunk boundary.
		if c.FullPath() == "/api/conversation-traces/:id" && c.Query("view") == "stream" {
			c.Next()
			return
		}
		compress(c)
	})
	apiRouter.Use(middleware.AccessTokenAudit())
	apiRouter.Use(middleware.BodyStorageCleanup()) // 清理请求体存储
	apiRouter.Use(middleware.GlobalAPIRateLimit())
	anonymousRequestBodyLimit := middleware.AnonymousRequestBodyLimit()
	{
		apiRouter.GET("/setup", controller.GetSetup)
		apiRouter.POST("/setup", anonymousRequestBodyLimit, controller.PostSetup)
		apiRouter.GET("/status", controller.GetStatus)
		apiRouter.GET("/uptime/status", controller.GetUptimeKumaStatus)
		apiRouter.GET("/models", middleware.UserAuth(), controller.DashboardListModels)
		apiRouter.GET("/status/test", middleware.AdminAuth(), controller.TestStatus)
		apiRouter.GET("/notice", controller.GetNotice)
		apiRouter.GET("/user-agreement", controller.GetUserAgreement)
		apiRouter.GET("/privacy-policy", controller.GetPrivacyPolicy)
		apiRouter.GET("/about", controller.GetAbout)
		// 用户头像公开读取（spec 036）：无鉴权，前端 <img> 直连；无头像 404 时前端回退 GitHub / 字母头像。
		apiRouter.GET("/avatar/:user_id", controller.GetUserAvatar)

		// 公告配图公开读取：运营在系统设置里插图，登录页/未登录用户也要能看到。
		apiRouter.GET("/announcement-image/:name", controller.GetAnnouncementImage)

		// 工单附件图片公开读取（spec ticket-enhance）。
		apiRouter.GET("/ticket-attachment/:name", controller.GetTicketImage)
		apiRouter.GET("/refund-qrcode/:name", middleware.DisableCache(), controller.GetRefundQRCode)

		// spec 068：供应商自定义图标（公开读，供排行榜/模型榜渲染）
		apiRouter.GET("/vendor/icon/:name", controller.GetVendorIcon)
		//apiRouter.GET("/midjourney", controller.GetMidjourney)
		apiRouter.GET("/home_page_content", controller.GetHomePageContent)
		apiRouter.GET("/pricing", middleware.DisableCache(), middleware.HeaderNavModuleAuth("pricing"), controller.GetPricing)
		perfMetricsRoute := apiRouter.Group("/perf-metrics")
		// 分组/模型监控数据必须实时：删改分组后立即生效，禁止浏览器/中间层缓存。
		perfMetricsRoute.Use(middleware.DisableCache(), middleware.HeaderNavModulePublicOrUserAuth("pricing"))
		{
			perfMetricsRoute.GET("/summary", controller.GetPerfMetricsSummary)
			perfMetricsRoute.GET("/recent-updates", controller.GetPerfMetricsRecentUpdates)
			perfMetricsRoute.GET("/cache-hit-rates", controller.GetCacheHitRates)
			perfMetricsRoute.GET("", controller.GetPerfMetrics)
		}
		// 模型监控「测活」（spec 096）：仅 root，通过自己域名验证中转链，防扒。
		modelMonitorPingRoute := apiRouter.Group("/model-monitor")
		modelMonitorPingRoute.Use(middleware.UserAuth())
		// spec 253：改由 model.read / ops.write 控制。
		{
			modelMonitorPingRoute.POST("/ping", middleware.RequirePermission(authz.OpsWrite), controller.ModelMonitorPing)
			modelMonitorPingRoute.GET("/ping/state", middleware.RequirePermission(authz.ModelRead), controller.ModelMonitorPingState)
			modelMonitorPingRoute.GET("/models", middleware.RequirePermission(authz.ModelRead), controller.ModelMonitorModels)
			modelMonitorPingRoute.GET("/config", middleware.RequireSettingsRoute(), controller.ModelMonitorConfig)
		}
		// 并发与优先级（spec 191）：付费分组高优先。仅 root 可读写。
		// Rice 管理面板：用户额度与统计（页面在 /rice/admin）。
		riceAdminRoute := apiRouter.Group("/rice/admin")
		riceAdminRoute.Use(middleware.AdminAuth())
		{
			riceAdminRoute.GET("/overview", middleware.RequirePermission(authz.RiceRead), controller.RiceAdminOverview)
			riceAdminRoute.GET("/users", middleware.RequirePermission(authz.RiceRead), controller.RiceAdminListUsers)
			riceAdminRoute.POST("/users/:id/adjust", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.RiceConfigure), controller.RiceAdminAdjustUser)
			riceAdminRoute.GET("/model-limits", middleware.RequirePermission(authz.RiceRead), controller.RiceAdminListModelLimits)
			riceAdminRoute.POST("/model-limits", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.RiceConfigure), controller.RiceAdminSetModelLimit)
		}
		// 充值抽奖大转盘（spec recharge-lucky-wheel）
		luckyWheelRoute := apiRouter.Group("/lucky-wheel")
		luckyWheelRoute.Use(middleware.UserAuth())
		{
			luckyWheelRoute.GET("/config", controller.GetLuckyWheelConfig)
			luckyWheelRoute.GET("/me", controller.GetMyLuckyWheel)
			luckyWheelRoute.GET("/milestone", controller.GetMilestone)
			luckyWheelRoute.POST("/draw", controller.DrawLuckyWheel)
			luckyWheelRoute.GET("/admin/config", middleware.RequirePermission(authz.LuckyWheelRead), controller.AdminGetLuckyWheelConfig)
			luckyWheelRoute.PUT("/admin/config", middleware.RequirePermission(authz.LuckyWheelConfigure), controller.AdminSaveLuckyWheelConfig)
			luckyWheelRoute.GET("/admin/draws", middleware.RequirePermission(authz.LuckyWheelRead), controller.AdminListDraws)
			luckyWheelRoute.POST("/admin/grant", middleware.RequirePermission(authz.LuckyWheelGrant), controller.AdminGrantChances)
			luckyWheelRoute.GET("/admin/stats", middleware.RequirePermission(authz.LuckyWheelRead), controller.AdminStats)
		}
		priorityQueueRoute := apiRouter.Group("/priority-queue")
		priorityQueueRoute.Use(middleware.UserAuth())
		// spec 253：改由 option.read / option.write 控制。
		{
			priorityQueueRoute.GET("/config", middleware.RequirePermission(authz.PriorityQueueRead), controller.GetPriorityQueueConfig)
			priorityQueueRoute.PUT("/config", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.PriorityQueueConfig), controller.UpdatePriorityQueueConfig)
			priorityQueueRoute.GET("/status", middleware.RequirePermission(authz.PriorityQueueRead), controller.GetPriorityQueueStatus)
		}
		// 问卷调查（spec 251）：用户填写；管理员可创建/编辑/查看回答。
		surveyRoute := apiRouter.Group("/survey")
		surveyRoute.Use(middleware.UserAuth())
		{
			surveyRoute.GET("/active", controller.GetActiveSurveys)
			surveyRoute.GET("/:id", controller.GetSurveyDetail)
			surveyRoute.POST("/:id/submit", middleware.CriticalRateLimit(), controller.SubmitSurvey)
		}
		surveyAdminRoute := apiRouter.Group("/survey/admin")
		surveyAdminRoute.Use(middleware.AdminAuth())
		{
			surveyAdminRoute.GET("/surveys", middleware.RequirePermission(authz.SurveyRead), controller.AdminListSurveys)
			surveyAdminRoute.GET("/surveys/:id", middleware.RequirePermission(authz.SurveyRead), controller.AdminGetSurvey)
			surveyAdminRoute.POST("/surveys", middleware.RequirePermission(authz.SurveyWrite), controller.AdminSaveSurvey)
			surveyAdminRoute.PUT("/surveys/:id", middleware.RequirePermission(authz.SurveyWrite), controller.AdminSaveSurvey)
			surveyAdminRoute.DELETE("/surveys/:id", middleware.RequirePermission(authz.SurveyWrite), controller.AdminDeleteSurvey)
			surveyAdminRoute.GET("/surveys/:id/responses", middleware.RequirePermission(authz.SurveyRead), controller.AdminListSurveyResponses)
		}
		// 资源对接：登录用户提交/查看自己的记录；管理员查看全部并更新处理状态。
		resourceMatchRoute := apiRouter.Group("/resource-match")
		resourceMatchRoute.Use(middleware.UserAuth())
		{
			resourceMatchRoute.POST("/submissions", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("resource-match"), middleware.DisableCache(), controller.CreateResourceMatch)
			resourceMatchRoute.GET("/mine", controller.GetMyResourceMatches)
			resourceMatchRoute.GET("/unread", controller.GetResourceMatchUnread)
			resourceMatchRoute.GET("/submissions/:id/messages", controller.GetResourceMatchMessages)
			resourceMatchRoute.POST("/submissions/:id/messages", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("resource-match"), middleware.DisableCache(), controller.PostResourceMatchMessage)
		}
		resourceMatchAdminRoute := apiRouter.Group("/resource-match/admin")
		resourceMatchAdminRoute.Use(middleware.AdminAuth())
		{
			resourceMatchAdminRoute.GET("/submissions", controller.AdminListResourceMatches)
			resourceMatchAdminRoute.PATCH("/submissions/:id/status", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.AdminUpdateResourceMatchStatus)
		}
		// 工单系统（spec 315）：用户建单/追问/关闭；管理员回复与改状态。
		ticketRoute := apiRouter.Group("/ticket")
		ticketRoute.Use(middleware.UserAuth())
		{
			ticketRoute.GET("", controller.GetUserTickets)
			ticketRoute.GET("/unread", controller.GetTicketUnread)
			ticketRoute.POST("/upload", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.UploadTicketImage)
			ticketRoute.POST("", middleware.CriticalRateLimit(), controller.CreateUserTicket)
			ticketRoute.GET("/bot/ask", middleware.CriticalRateLimit(), controller.AskTicketBot)
			ticketRoute.GET("/:id", controller.GetUserTicket)
			ticketRoute.POST("/:id/reply", middleware.CriticalRateLimit(), controller.ReplyUserTicket)
			ticketRoute.POST("/:id/close", middleware.CriticalRateLimit(), controller.CloseUserTicket)
		}
		ticketAdminRoute := apiRouter.Group("/ticket/admin")
		ticketAdminRoute.Use(middleware.AdminAuth())
		{
			ticketAdminRoute.GET("/tickets", middleware.RequirePermission(authz.TicketRead), controller.AdminListTickets)
			ticketAdminRoute.GET("/unread", middleware.RequirePermission(authz.TicketRead), controller.AdminGetTicketUnread)
			ticketAdminRoute.GET("/tickets/:id", middleware.RequirePermission(authz.TicketRead), controller.AdminGetTicket)
			ticketAdminRoute.POST("/tickets/:id/reply", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.TicketWrite), controller.AdminReplyTicket)
			ticketAdminRoute.PUT("/tickets/:id/status", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.TicketWrite), controller.AdminUpdateTicketStatus)
			ticketAdminRoute.GET("/knowledge", middleware.RequirePermission(authz.TicketRead), controller.AdminListTicketKnowledge)
			ticketAdminRoute.POST("/knowledge", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.TicketWrite), controller.AdminCreateTicketKnowledge)
			ticketAdminRoute.PUT("/knowledge/:id", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.TicketWrite), controller.AdminUpdateTicketKnowledge)
			ticketAdminRoute.DELETE("/knowledge/:id", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.TicketWrite), controller.AdminDeleteTicketKnowledge)
			ticketAdminRoute.GET("/knowledge/search", middleware.RequirePermission(authz.TicketRead), controller.AdminSearchTicketKnowledge)
		}
		// 风控重构（access_v2）：统一状态/规则/面板端点。旧 /risk/admin/* 与匿名申诉
		// 路由已整体移除；新的准入统一走 AccountAccess 唯一状态源。
		// 与基线一致：读操作需 risk:read，写操作按后果细分权限并加关键限流。
		accessV2 := apiRouter.Group("/account-access")
		accessV2.Use(middleware.AdminAuth())
		{
			accessV2.GET("/state", middleware.RequirePermission(authz.RiskRead), controller.GetAccessStateV2)
			accessV2.GET("/rules", middleware.RequirePermission(authz.RiskRead), controller.GetRiskV2Rules)
			accessV2.PUT("/rules/:id", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.RiskSettingsWrite), controller.SetRiskV2RuleMode)
			accessV2.GET("/token-patterns", middleware.RequirePermission(authz.RiskRead), controller.GetTokenNameClusters)
			accessV2.GET("/token-patterns/tokens", middleware.DisableCache(), middleware.RequirePermission(authz.RiskRead), controller.ListAccessV2TokenPatternMatches)
			// 按模板批量处置（全部吊销 / 全部封禁）：高危写操作，handler 内再判 risk_ban。
			accessV2.POST("/token-patterns/action", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.RiskWrite), controller.BatchTokenPatternAction)
			accessV2.GET("/gate", middleware.RequirePermission(authz.RiskRead), controller.GetAccessV2Gate)
			accessV2.PUT("/gate", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.RiskSettingsWrite), controller.SetAccessV2Gate)
			accessV2.GET("/accounts", middleware.RequirePermission(authz.RiskRead), controller.ListAccessV2Accounts)
			accessV2.GET("/ips", middleware.RequirePermission(authz.RiskRead), controller.ListAccessV2IPs)
			accessV2.GET("/audit", middleware.RequirePermission(authz.RiskRead), controller.GetAccessV2Audit)
			// 「令牌名刷」Tab 的检索与吊销：检索只读 risk:read，吊销在 handler 内再判 risk_ban。
			accessV2.GET("/tokens", middleware.RequirePermission(authz.RiskRead), controller.ListAccessV2Tokens)
			accessV2.POST("/tokens/:id/revoke", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.RiskWrite), controller.RevokeAccessV2Token)
			// 封/解封是最高危操作，权限在 handler 内按 enable/disable 再细判一次。
			accessV2.POST("/accounts", middleware.CriticalRateLimit(), middleware.RequirePermission(authz.RiskWrite), controller.SetAccessV2Account)
		}
		// ────────────────────────────────────────────────────────────
		// 野生猴子（Wild Monkey，spec 340）
		//
		// 与主站其它业务**完全隔离**的自定义上游托管服务：用户自配上游与上游 Key，
		// 本站只做透明转发 + 按上下行字节计费。
		//
		// 关于请求体/响应体：默认**不落库**。只有用户在渠道上主动打开「调试模式」时，
		// 才会把这次调用的原始请求体、改写后发往上游的请求体、上游响应体存进
		// wild_monkey_captures（7 天过期，单条 256KB 截断），供用户自己排查。
		// 这是用户显式开启的行为，不是默认采集。
		//
		// 两类路由：
		//   /api/wild-monkey/v1/*  —— 代理转发，用 wm- 调用密钥鉴权（API 客户端用）
		//   /api/wild-monkey/*     —— 用户面板 API，用站内登录态鉴权
		// ────────────────────────────────────────────────────────────
		wildMonkeyRoute := apiRouter.Group("/wild-monkey")
		{
			// 代理转发：拿 wm- 密钥鉴权，不走站内登录态。
			// 注意：这组路由挂在 apiRouter 下（无 UserAuth），因此必须自己校验密钥。
			wildMonkeyRoute.Any("/v1/*path", controller.WildMonkeyProxy)
			wildMonkeyRoute.Any("/v1", controller.WildMonkeyProxy)
			wildMonkeyRoute.Any("/raw/*path", controller.WildMonkeyProxy)
		}
		wildMonkeyUserRoute := apiRouter.Group("/wild-monkey")
		wildMonkeyUserRoute.Use(middleware.UserAuth())
		{
			wildMonkeyUserRoute.GET("/info", controller.GetWildMonkeyInfo)
			wildMonkeyUserRoute.POST("/space", controller.PostWildMonkeySpace)
			wildMonkeyUserRoute.GET("/channels", controller.GetWildMonkeyInfo)
			wildMonkeyUserRoute.POST("/channels", controller.PostWildMonkeyChannel)
			wildMonkeyUserRoute.PUT("/channels/:id", controller.PutWildMonkeyChannel)
			wildMonkeyUserRoute.DELETE("/channels/:id", controller.DeleteWildMonkeyChannel)
			wildMonkeyUserRoute.POST("/channels/:id/rotate-key", controller.PostWildMonkeyChannelKey)
			wildMonkeyUserRoute.GET("/usage", controller.GetWildMonkeyUsage)
			// 连接信息：base_url + 完整调用密钥 + cURL 示例，供用户直接复制。
			wildMonkeyUserRoute.GET("/connection", controller.GetWildMonkeyConnection)
			wildMonkeyUserRoute.GET("/channels/:id/rules", controller.GetWildMonkeyRules)
			wildMonkeyUserRoute.POST("/channels/:id/rules", controller.PostWildMonkeyRule)
			wildMonkeyUserRoute.PUT("/channels/:id/rules/:ruleId", controller.PutWildMonkeyRule)
			wildMonkeyUserRoute.DELETE("/channels/:id/rules/:ruleId", controller.DeleteWildMonkeyRule)
			wildMonkeyUserRoute.GET("/captures", controller.GetWildMonkeyCaptures)
			wildMonkeyUserRoute.GET("/captures/:captureId", controller.GetWildMonkeyCapture)
			wildMonkeyUserRoute.DELETE("/captures/:captureId", controller.DeleteWildMonkeyCapture)
			wildMonkeyUserRoute.DELETE("/captures", controller.ClearWildMonkeyCaptures)
			wildMonkeyUserRoute.GET("/presets", controller.GetWildMonkeyPresets)
		}
		// 运营看板（root / 管理员）：这个业务线整体跑了多少、谁在用、钱从哪来。
		// 受 wild_monkey.read 权限约束。
		wildMonkeyAdminRoute := apiRouter.Group("/wild-monkey/admin")
		wildMonkeyAdminRoute.Use(middleware.AdminAuth())
		{
			wildMonkeyAdminRoute.GET("/ops", middleware.RequirePermission(authz.InjectionRead), controller.AdminWildMonkeyOps)
			wildMonkeyAdminRoute.GET("/channels", middleware.RequirePermission(authz.InjectionRead), controller.AdminListWildMonkeyChannels)
			// 一键止血：停用某个上游上的全部渠道并转掉它们的调用密钥。
			wildMonkeyAdminRoute.POST("/ops/block-upstream", middleware.RequirePermission(authz.InjectionOperate), middleware.RequirePermission(authz.RiskBanAccounts), controller.AdminWildMonkeyOpsBlockUpstream)
			wildMonkeyAdminRoute.GET("/presets", middleware.RequirePermission(authz.InjectionRead), controller.AdminListWildMonkeyPresets)
			wildMonkeyAdminRoute.POST("/presets", middleware.RequirePermission(authz.InjectionConfigure), controller.AdminPostWildMonkeyPreset)
			wildMonkeyAdminRoute.PUT("/presets/:presetId", middleware.RequirePermission(authz.InjectionConfigure), controller.AdminPutWildMonkeyPreset)
			wildMonkeyAdminRoute.DELETE("/presets/:presetId", middleware.RequirePermission(authz.InjectionConfigure), controller.AdminDeleteWildMonkeyPreset)
		}

		// ────────────────────────────────────────────────────────────
		// 注入中心（Injection Center）—— 原「野生猴子（Wild Monkey）」对外改名
		//
		// 对外主路径改为 /inject-center，上面 /wild-monkey 那一组**保留为历史别名**，
		// 指向完全同一批 handler：已签发的「调用密钥 + base_url」和用户书签都不会失效。
		// 用户密钥前缀仍是 wm-，代码里的 WildMonkey 标识符也保持不变（见
		// model/wild_monkey.go 的说明），只换对外名字。
		// ────────────────────────────────────────────────────────────
		injectCenterRoute := apiRouter.Group("/inject-center")
		{
			// 代理转发：拿 wm- 密钥鉴权，不走站内登录态。
			injectCenterRoute.Any("/v1/*path", controller.WildMonkeyProxy)
			injectCenterRoute.Any("/v1", controller.WildMonkeyProxy)
			injectCenterRoute.Any("/raw/*path", controller.WildMonkeyProxy)
		}
		injectCenterUserRoute := apiRouter.Group("/inject-center")
		injectCenterUserRoute.Use(middleware.UserAuth())
		{
			injectCenterUserRoute.GET("/info", controller.GetWildMonkeyInfo)
			injectCenterUserRoute.POST("/space", controller.PostWildMonkeySpace)
			injectCenterUserRoute.GET("/channels", controller.GetWildMonkeyInfo)
			injectCenterUserRoute.POST("/channels", controller.PostWildMonkeyChannel)
			injectCenterUserRoute.PUT("/channels/:id", controller.PutWildMonkeyChannel)
			injectCenterUserRoute.DELETE("/channels/:id", controller.DeleteWildMonkeyChannel)
			injectCenterUserRoute.POST("/channels/:id/rotate-key", controller.PostWildMonkeyChannelKey)
			// 用量明细：支持 page / page_size / status 分页与筛选。
			injectCenterUserRoute.GET("/usage", controller.GetWildMonkeyUsage)
			injectCenterUserRoute.GET("/connection", controller.GetWildMonkeyConnection)
			// 请求级参数映射（按渠道绑定，多条串成执行链）
			injectCenterUserRoute.GET("/channels/:id/rules", controller.GetWildMonkeyRules)
			injectCenterUserRoute.POST("/channels/:id/rules", controller.PostWildMonkeyRule)
			injectCenterUserRoute.PUT("/channels/:id/rules/:ruleId", controller.PutWildMonkeyRule)
			injectCenterUserRoute.DELETE("/channels/:id/rules/:ruleId", controller.DeleteWildMonkeyRule)
			// 调试抓包（只有开了调试模式的渠道才会产生记录）
			injectCenterUserRoute.GET("/captures", controller.GetWildMonkeyCaptures)
			injectCenterUserRoute.GET("/captures/:captureId", controller.GetWildMonkeyCapture)
			injectCenterUserRoute.DELETE("/captures/:captureId", controller.DeleteWildMonkeyCapture)
			injectCenterUserRoute.DELETE("/captures", controller.ClearWildMonkeyCaptures)
			// 运营配置的内置提示词（用户端只读，单选使用）
			injectCenterUserRoute.GET("/presets", controller.GetWildMonkeyPresets)
		}
		injectCenterAdminRoute := apiRouter.Group("/inject-center/admin")
		injectCenterAdminRoute.Use(middleware.AdminAuth())
		{
			injectCenterAdminRoute.GET("/ops", middleware.RequirePermission(authz.InjectionRead), controller.AdminWildMonkeyOps)
			injectCenterAdminRoute.GET("/channels", middleware.RequirePermission(authz.InjectionRead), controller.AdminListWildMonkeyChannels)
			injectCenterAdminRoute.POST("/ops/block-upstream", middleware.RequirePermission(authz.InjectionOperate), middleware.RequirePermission(authz.RiskBanAccounts), controller.AdminWildMonkeyOpsBlockUpstream)
			// 内置提示词维护（所有用户都能选，所以由运营统一配置）
			injectCenterAdminRoute.GET("/presets", middleware.RequirePermission(authz.InjectionRead), controller.AdminListWildMonkeyPresets)
			injectCenterAdminRoute.POST("/presets", middleware.RequirePermission(authz.InjectionConfigure), controller.AdminPostWildMonkeyPreset)
			injectCenterAdminRoute.PUT("/presets/:presetId", middleware.RequirePermission(authz.InjectionConfigure), controller.AdminPutWildMonkeyPreset)
			injectCenterAdminRoute.DELETE("/presets/:presetId", middleware.RequirePermission(authz.InjectionConfigure), controller.AdminDeleteWildMonkeyPreset)
		}
		apiRouter.GET("/rankings", middleware.HeaderNavModuleAuth("rankings"), controller.GetRankings)
		// 赞助榜（spec 039）：支持按时间段筛选统计（与主排行榜同权限口径）。
		apiRouter.GET("/rankings/sponsors", middleware.HeaderNavModuleAuth("rankings"), controller.GetSponsorRankings)
		// 赞助榜手动调账（spec 039）—— 仅 root。
		sponsorAdminRoute := apiRouter.Group("/rankings/sponsor")
		sponsorAdminRoute.Use(middleware.UserAuth(), middleware.RootAuth())
		{
			sponsorAdminRoute.GET("/search_user", controller.SearchSponsorUsers)
			sponsorAdminRoute.POST("/adjust", middleware.CriticalRateLimit(), controller.AdjustSponsor)
			sponsorAdminRoute.GET("/adjustments", controller.ListSponsorAdjustments)
			// 全量赞助总览（spec 045）：充值 + 调账合并，含次数
			sponsorAdminRoute.GET("/overview", controller.GetSponsorOverview)
			sponsorAdminRoute.DELETE("/adjustment/:id", controller.DeleteSponsorAdjustment)
		}
		apiRouter.GET("/verification", middleware.EmailVerificationRateLimit(), middleware.TurnstileCheck(), controller.SendEmailVerification)
		apiRouter.GET("/reset_password", middleware.CriticalRateLimit(), middleware.TurnstileCheck(), controller.SendPasswordResetEmail)
		apiRouter.POST("/user/reset", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, controller.ResetPassword)
		// OAuth routes - specific routes must come before :provider wildcard
		apiRouter.POST("/oauth/state", middleware.OAuthRateLimit(), middleware.DisableCache(), middleware.TryUserAuth(), anonymousRequestBodyLimit, controller.GenerateOAuthCode)
		apiRouter.GET("/oauth/state/intent", middleware.OAuthRateLimit(), middleware.DisableCache(), middleware.TryUserAuth(), controller.GetOAuthFlowIntent)
		apiRouter.POST("/oauth/email/bind/start", middleware.UserAuth(), middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("account-security"), middleware.EmailVerificationRateLimit(), middleware.DisableCache(), controller.EmailBindStart)
		apiRouter.POST("/oauth/email/bind/resend", middleware.UserAuth(), middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("account-security"), middleware.EmailVerificationRateLimit(), middleware.DisableCache(), controller.EmailBindResend)
		apiRouter.POST("/oauth/email/bind", middleware.UserAuth(), middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("account-security"), middleware.DisableCache(), controller.EmailBind)
		// WeChat uses its existing authorization-code service.
		apiRouter.GET("/oauth/wechat", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.WeChatAuth)
		// spec 051：扫码登录（Simpass 适配服务代理）
		//   /qrcode —— 生成扫码会话（拿二维码内容）
		//   /status —— 前端轮询扫码结果
		// 注意必须放在 /oauth/:provider 之前，否则会被通配路由吃掉。
		apiRouter.GET("/oauth/wechat/qrcode", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.WeChatQRCode)
		apiRouter.GET("/oauth/wechat/status", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.WeChatScanStatus)
		// spec 243：注册前微信预绑定（扫码后签发 register_ticket）
		apiRouter.GET("/oauth/wechat/register-prebind", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.WeChatRegisterPrebind)
		apiRouter.POST("/oauth/wechat/bind", middleware.UserAuth(), middleware.CriticalRateLimit(), controller.WeChatBind)
		apiRouter.GET("/oauth/telegram/login", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.TelegramLegacyAuth)
		apiRouter.POST("/oauth/telegram/bind/start", middleware.UserAuth(), middleware.CriticalRateLimit(), middleware.DisableCache(), controller.TelegramLegacyAuth)
		apiRouter.GET("/oauth/telegram/bind/:flow_token", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.TelegramLegacyAuth)
		// Standard OAuth providers (GitHub, Discord, OIDC, LinuxDO, Telegram) - unified route
		apiRouter.GET("/oauth/:provider", middleware.OAuthRateLimit(), middleware.DisableCache(), middleware.TryUserAuth(), controller.HandleOAuth)
		apiRouter.GET("/ratio_config", middleware.CriticalRateLimit(), controller.GetRatioConfig)

		// QQ 机器人回调（匿名入口，内部 X-Bot-Token 强校验 + 机器人专用限流）。
		qqBotRoute := apiRouter.Group("/qqbot")
		qqBotRoute.Use(middleware.BotRateLimit())
		{
			qqBotRoute.POST("/bind", controller.QQBotBind)
			qqBotRoute.POST("/unbind", controller.QQBotUnbind)
			qqBotRoute.GET("/lookup", controller.QQBotLookup)
			qqBotRoute.POST("/checkin", controller.QQBotCheckin)
			qqBotRoute.GET("/checkin/status", controller.QQBotCheckinStatus)
		}
		// Telegram 机器人回调（匿名入口，内部 X-Bot-Token 强校验 + 机器人专用限流）。
		telegramBotRoute := apiRouter.Group("/telegrambot")
		telegramBotRoute.Use(middleware.BotRateLimit())
		{
			telegramBotRoute.POST("/bind", controller.TelegramBotBind)
			telegramBotRoute.POST("/unbind", controller.TelegramBotUnbind)
			telegramBotRoute.GET("/lookup", controller.TelegramBotLookup)
			telegramBotRoute.POST("/checkin", controller.TelegramBotCheckin)
			telegramBotRoute.GET("/checkin/status", controller.TelegramBotCheckinStatus)
		}
		// 兼容旧机器人的 /bind/api/bot/* 契约（X-Bind-Token），内部走 users.qq_id。
		bindCompat := router.Group("/bind/api/bot")
		bindCompat.Use(middleware.BotRateLimit())
		{
			bindCompat.POST("/bind", controller.QQBotCompatBind)
			bindCompat.POST("/unbind", controller.QQBotCompatUnbind)
			bindCompat.GET("/lookup", controller.QQBotCompatLookup)
			bindCompat.GET("/stats", controller.QQBotCompatStats)
		}
		apiRouter.POST("/stripe/webhook", anonymousRequestBodyLimit, controller.StripeWebhook)
		apiRouter.POST("/creem/webhook", anonymousRequestBodyLimit, controller.CreemWebhook)
		apiRouter.POST("/waffo/webhook", anonymousRequestBodyLimit, controller.WaffoWebhook)
		// :env separates test vs prod URLs so the operator can register each
		// in Pancake's matching webhook slot; handler enforces env match.
		apiRouter.POST("/waffo-pancake/webhook/:env", anonymousRequestBodyLimit, controller.WaffoPancakeWebhook)

		// Universal secure verification routes
		apiRouter.GET("/verify/methods", middleware.UserAuth(), middleware.DisableCache(), controller.GetVerificationMethods)
		apiRouter.POST("/verify", middleware.UserAuth(), middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("security-verification"), middleware.DisableCache(), controller.UniversalVerify)

		// 生图结果本地落盘（公开读取，图片经 <img> 直接展示）
		apiRouter.GET("/image-tasks/file/:name", controller.GetImageTaskFile)
		apiRouter.GET("/image-logs/file/:name", controller.GetImageLogFile)

		userRoute := apiRouter.Group("/user")
		{
			userRoute.POST("/auth/refresh", middleware.SessionCookieOriginGuard(), middleware.CriticalRateLimit(), middleware.DisableCache(), controller.RefreshAuth)
			userRoute.POST("/auth/logout", middleware.SessionCookieOriginGuard(), middleware.CriticalRateLimit(), middleware.DisableCache(), controller.AuthLogout)
			// 商城 SSO：浏览器跳转入口读取 refresh cookie 签发一次性 code；商城服务端用 code 换用户资料。
			userRoute.GET("/auth/shop-sso/start", middleware.OAuthRateLimit(), middleware.DisableCache(), controller.ShopSSOStart)
			userRoute.POST("/auth/shop-sso/exchange", middleware.OAuthRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.ShopSSOExchange)
			userRoute.POST("/auth/shop-sso/password-login", middleware.OAuthRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.ShopSSOPasswordLogin)
			userRoute.POST("/auth/shop-sso/wallet", middleware.DisableCache(), anonymousRequestBodyLimit, controller.ShopSSOWalletAdjust)
			userRoute.POST("/register", middleware.CriticalRateLimit(), anonymousRequestBodyLimit, middleware.TurnstileCheck(), controller.Register)
			userRoute.GET("/login/encryption-key", middleware.DisableCache(), controller.GetPasswordEncryptionKey)
			userRoute.POST("/login", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, middleware.TurnstileCheck(), controller.Login)
			userRoute.POST("/login/2fa", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.Verify2FALogin)
			userRoute.POST("/login/verify", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.VerifyLogin)
			userRoute.POST("/login/passkey/begin", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.LoginPasskeyBegin)
			userRoute.POST("/login/passkey/finish", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.LoginPasskeyFinish)
			userRoute.POST("/passkey/login/begin", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.PasskeyLoginBegin)
			userRoute.POST("/passkey/login/finish", middleware.CriticalRateLimit(), middleware.DisableCache(), anonymousRequestBodyLimit, controller.PasskeyLoginFinish)
			//userRoute.POST("/tokenlog", middleware.CriticalRateLimit(), controller.TokenLog)
			userRoute.POST("/epay/notify", anonymousRequestBodyLimit, controller.EpayNotify)
			userRoute.GET("/epay/notify", controller.EpayNotify)
			userRoute.GET("/groups", controller.GetUserGroups)

			selfRoute := userRoute.Group("/")
			selfRoute.Use(middleware.DisableCache(), middleware.UserAuth())
			{
				selfRoute.GET("/sessions", middleware.DisableCache(), controller.GetLoginSessions)
				selfRoute.DELETE("/sessions/:sid", middleware.DisableCache(), controller.DeleteLoginSession)
				// Rice「大白饭」：当前用户额度统计与全站汇总。
				selfRoute.GET("/rice/stats", middleware.DisableCache(), controller.GetRiceMyStats)
				selfRoute.GET("/rice/models", middleware.DisableCache(), controller.GetRiceModelUsage)
				selfRoute.GET("/rice/global", middleware.DisableCache(), controller.GetRiceGlobalStats)
				// Rice 任务中心：发布并售出 / 购买商品后可领取永久额度。
				selfRoute.GET("/rice/tasks", middleware.DisableCache(), controller.GetRiceTasks)
				selfRoute.POST("/rice/tasks/:key/claim", middleware.CriticalRateLimit(), controller.ClaimRiceTask)
				selfRoute.POST("/sessions/revoke-others", middleware.DisableCache(), controller.RevokeOtherLoginSessions)
				selfRoute.GET("/self/groups", controller.GetUserGroups)
				// spec 239：优先通行证「省时」统计（数据看板金色卡片）。
				selfRoute.GET("/self/pass-time-saving", controller.GetUserPassTimeSaving)
				// spec 241：SSE 实时推送省时变化（页面不用刷新也会跳秒）。
				selfRoute.GET("/self/pass-time-saving/stream", controller.StreamUserPassTimeSaving)
				// spec 047：需身份声明的分组列表（声明卡专用，只返回 overseas_groups 配置项）
				selfRoute.GET("/self/declared-groups", controller.GetDeclaredOverseasGroups)
				selfRoute.GET("/self", controller.GetSelf)
				// QQ 绑定：网页生成绑定码 / 查询绑定状态。
				selfRoute.GET("/qq/status", controller.GetQQBindStatus)
				selfRoute.POST("/qq/bind-code", middleware.CriticalRateLimit(), controller.CreateQQBindCode)
				// Telegram 绑定：网页生成绑定码 / 查询绑定状态（OAuth 绑定也复用 users.telegram_id）。
				selfRoute.GET("/telegram/status", controller.GetTelegramBindStatus)
				selfRoute.POST("/telegram/bind-code", middleware.CriticalRateLimit(), controller.CreateTelegramBindCode)
				selfRoute.GET("/models", controller.GetUserModels)
				selfRoute.PUT("/self", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.UpdateSelf)
				selfRoute.DELETE("/self", middleware.DisableCache(), controller.DeleteSelf)
				// 用户头像（spec 036）：本地上传 / 恢复默认；链接式走 PUT /self 的 avatar 字段。
				selfRoute.POST("/avatar", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.UploadUserAvatar)
				selfRoute.DELETE("/avatar", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.DeleteUserAvatar)
				// 身份声明（spec 039）：确认「非中国大陆用户」后解锁需声明分组。
				selfRoute.POST("/declaration", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.PostIdentityDeclaration)
				// 推荐计划声明（Krisphyn）：确认合规承诺后才能转出推荐奖励。
				selfRoute.POST("/referral-declaration", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.PostReferralDeclaration)
				accessTokenRoute := selfRoute.Group("/access_tokens")
				accessTokenRoute.Use(middleware.DisableCache())
				{
					accessTokenRoute.GET("", controller.ListAccessTokens)
					accessTokenRoute.GET("/catalog", controller.GetAccessTokenCatalog)
					accessTokenRoute.GET("/scopes", controller.GetAccessTokenScopes)
					accessTokenRoute.POST("", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("access-token"), controller.CreateAccessToken)
					accessTokenRoute.PATCH("/:id", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("access-token"), controller.UpdateAccessToken)
					// 随时复制令牌明文 / 为旧令牌换新值（都需二次验证，见 RevealAccessToken）
					accessTokenRoute.POST("/:id/token", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("access-token"), controller.RevealAccessToken)
					accessTokenRoute.POST("/:id/rotate", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("access-token"), controller.RotateAccessToken)
					accessTokenRoute.DELETE("/:id", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("access-token"), controller.DeleteAccessToken)
					accessTokenRoute.DELETE("/legacy", middleware.CriticalRateLimit(), middleware.UserCriticalRateLimit("access-token"), controller.RevokeLegacyAccessToken)
				}
				selfRoute.GET("/passkey", controller.PasskeyStatus)
				selfRoute.POST("/passkey/register/begin", middleware.UserCriticalRateLimit("security-verification"), middleware.DisableCache(), controller.PasskeyRegisterBegin)
				selfRoute.POST("/passkey/register/finish", middleware.UserCriticalRateLimit("security-verification"), middleware.DisableCache(), controller.PasskeyRegisterFinish)
				selfRoute.POST("/passkey/verify/begin", middleware.UserCriticalRateLimit("security-verification"), middleware.DisableCache(), controller.PasskeyVerifyBegin)
				selfRoute.POST("/passkey/verify/finish", middleware.UserCriticalRateLimit("security-verification"), middleware.DisableCache(), controller.PasskeyVerifyFinish)
				selfRoute.DELETE("/passkey", middleware.DisableCache(), controller.PasskeyDelete)
				selfRoute.GET("/aff", controller.GetAffCode)
				selfRoute.GET("/referral_stats", controller.GetReferralStats)
				selfRoute.GET("/topup/info", controller.GetTopUpInfo)
				selfRoute.GET("/topup/self", controller.GetUserTopUps)
				selfRoute.GET("/refund/settings", controller.GetRefundSettings)
				selfRoute.GET("/empty-output-refund/summary", controller.GetEmptyOutputRefundSummary)
				selfRoute.GET("/refund/eligible-orders", controller.GetRefundEligibleOrders)
				selfRoute.GET("/refund/self", controller.GetSelfRefundRequests)
				selfRoute.POST("/refund/qrcode", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.UploadRefundQRCode)
				selfRoute.GET("/refund/qrcode/:name", middleware.DisableCache(), controller.GetRefundQRCode)
				selfRoute.POST("/refund/apply", middleware.CriticalRateLimit(), controller.ApplyRefund)
				selfRoute.POST("/refund/:id/cancel", controller.CancelRefundRequest)
				selfRoute.POST("/topup", middleware.CriticalRateLimit(), controller.TopUp)
				selfRoute.POST("/pay", middleware.CriticalRateLimit(), controller.RequestEpay)
				selfRoute.POST("/amount", controller.RequestAmount)
				selfRoute.POST("/stripe/pay", middleware.CriticalRateLimit(), controller.RequestStripePay)
				selfRoute.POST("/stripe/amount", controller.RequestStripeAmount)
				selfRoute.POST("/creem/pay", middleware.CriticalRateLimit(), controller.RequestCreemPay)
				selfRoute.POST("/waffo/amount", controller.RequestWaffoAmount)
				selfRoute.POST("/waffo/pay", middleware.CriticalRateLimit(), controller.RequestWaffoPay)
				selfRoute.POST("/waffo-pancake/amount", controller.RequestWaffoPancakeAmount)
				selfRoute.POST("/waffo-pancake/pay", middleware.CriticalRateLimit(), controller.RequestWaffoPancakePay)
				selfRoute.POST("/aff_transfer", middleware.UserCriticalRateLimit("aff-transfer"), controller.TransferAffQuota)
				selfRoute.POST("/rebate_transfer", middleware.UserCriticalRateLimit("aff-transfer"), controller.TransferRebateQuota)
				selfRoute.PUT("/setting", controller.UpdateUserSetting)

				// 2FA routes
				selfRoute.GET("/2fa/status", controller.Get2FAStatus)
				selfRoute.POST("/2fa/setup", middleware.UserCriticalRateLimit("security-verification"), middleware.DisableCache(), controller.Setup2FA)
				selfRoute.POST("/2fa/enable", middleware.UserCriticalRateLimit("security-verification"), middleware.DisableCache(), controller.Enable2FA)
				selfRoute.POST("/2fa/disable", middleware.DisableCache(), controller.Disable2FA)
				selfRoute.POST("/2fa/backup_codes", middleware.DisableCache(), controller.RegenerateBackupCodes)

				// Check-in routes
				// spec 329：余额构成（永久 / 限时额度 + 最早到期时间）
				selfRoute.GET("/quota/composition", controller.GetUserQuotaComposition)
				selfRoute.GET("/checkin", controller.GetCheckinStatus)
				selfRoute.POST("/checkin", middleware.RejectWebCheckinWhenQQOnly(), middleware.TurnstileCheck(), controller.DoCheckin)
				// spec 339：签到激活码（一次性码，用完即废）

				// Custom OAuth bindings
				selfRoute.GET("/oauth/bindings", controller.GetUserOAuthBindings)
				selfRoute.DELETE("/oauth/bindings/:provider_id", controller.UnbindCustomOAuth)
			}

			adminRoute := userRoute.Group("/")
			adminRoute.Use(middleware.AdminAuth())
			{
				adminRoute.GET("/", middleware.RequirePermission(authz.UserRead), controller.GetAllUsers)
				// spec 054：用户统计（只读、实时聚合、零新增存储）。
				// 该组已有 UserAuth+AdminAuth，这里再叠加 RootAuth 收紧到仅 root。
				adminRoute.GET("/stats", middleware.RequirePermission(authz.UserStatsRead), controller.GetUserStats)
				adminRoute.GET("/topup", middleware.RequirePermission(authz.BillingRechargeRead), controller.GetAllTopUps)
				adminRoute.POST("/topup/complete", middleware.RequirePermission(authz.BillingOrderWrite), controller.AdminCompleteTopUp)
				adminRoute.GET("/refund/list", middleware.RequirePermission(authz.RefundRead), controller.AdminListRefundRequests)
				adminRoute.POST("/refund/:id/review", middleware.RequirePermission(authz.RefundWrite), controller.AdminReviewRefundRequest)
				adminRoute.GET("/search", middleware.RequirePermission(authz.UserRead), controller.SearchUsers)
				// QQ 绑定管理（管理员）
				adminRoute.GET("/qq/list", middleware.RequirePermission(authz.QQBindingRead), controller.QQAdminList)
				adminRoute.POST("/qq/set", middleware.RequirePermission(authz.QQBindingBind), controller.QQAdminSet)
				adminRoute.POST("/qq/clear", middleware.RequirePermission(authz.QQBindingUnbind), controller.QQAdminClear)
				// Telegram 绑定管理（管理员）
				adminRoute.GET("/telegram/list", middleware.RequirePermission(authz.TelegramBindingRead), controller.TelegramAdminList)
				adminRoute.POST("/telegram/set", middleware.RequirePermission(authz.TelegramBindingBind), controller.TelegramAdminSet)
				adminRoute.POST("/telegram/clear", middleware.RequirePermission(authz.TelegramBindingUnbind), controller.TelegramAdminClear)
				adminRoute.GET("/:id/oauth/bindings", middleware.RequirePermission(authz.UserRead), controller.GetUserOAuthBindingsByAdmin)
				adminRoute.DELETE("/:id/oauth/bindings/:provider_id", middleware.RequirePermission(authz.UserWrite), controller.UnbindCustomOAuthByAdmin)
				adminRoute.DELETE("/:id/bindings/:binding_type", middleware.RequirePermission(authz.UserWrite), controller.AdminClearUserBinding)
				adminRoute.GET("/:id", middleware.RequirePermission(authz.UserRead), controller.GetUser)
				adminRoute.POST("/", middleware.RequirePermission(authz.UserCreate), controller.CreateUser)
				adminRoute.POST("/manage", controller.ManageUser)
				adminRoute.PUT("/", middleware.RequirePermission(authz.UserWrite), controller.UpdateUser)
				adminRoute.DELETE("/:id", middleware.RequirePermission(authz.UserDelete), controller.DeleteUser)
				adminRoute.DELETE("/:id/reset_passkey", middleware.RequirePermission(authz.UserTwoFAReset), controller.AdminResetPasskey)

				// Admin 2FA routes
				adminRoute.GET("/2fa/stats", middleware.RequirePermission(authz.UserRead), controller.Admin2FAStats)
				adminRoute.DELETE("/:id/2fa", middleware.RequirePermission(authz.UserTwoFAReset), controller.AdminDisable2FA)

				// 预注销名单管理（Krisphyn，管理员）
				adminRoute.GET("/pre-deleted", middleware.RequirePermission(authz.UserRead), controller.ListPreDeletedUsers)
				adminRoute.POST("/pre-deleted/scan", middleware.RequirePermission(authz.OpsWrite), controller.ScanPreDeletedUsers)
				adminRoute.POST("/pre-deleted/:id/restore", middleware.RequirePermission(authz.UserPreDeleteOps), controller.RestorePreDeletedUser)
				adminRoute.POST("/pre-deleted/:id/hard-delete", middleware.RequirePermission(authz.UserPreDeleteOps), controller.HardDeletePreDeletedUser)
			}
		}

		// Subscription billing (plans, purchase, admin management)
		subscriptionRoute := apiRouter.Group("/subscription")
		subscriptionRoute.Use(middleware.UserAuth())
		{
			subscriptionRoute.GET("/plans", controller.GetSubscriptionPlans)
			subscriptionRoute.GET("/plans/:id/eligibility", controller.GetSubscriptionPlanEligibility)
			subscriptionRoute.GET("/self", controller.GetSubscriptionSelf)
			subscriptionRoute.PUT("/self/preference", controller.UpdateSubscriptionPreference)
			subscriptionRoute.POST("/balance/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestBalancePay)
			subscriptionRoute.POST("/epay/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestEpay)
			subscriptionRoute.POST("/stripe/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestStripePay)
			subscriptionRoute.POST("/creem/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestCreemPay)
			subscriptionRoute.POST("/waffo-pancake/pay", middleware.CriticalRateLimit(), controller.SubscriptionRequestWaffoPancakePay)
		}

		// Concurrency day pass overview (dedicated page API)
		concurrencyPassRoute := apiRouter.Group("/concurrency-pass")
		concurrencyPassRoute.Use(middleware.UserAuth())
		{
			concurrencyPassRoute.GET("/overview", middleware.DisableCache(), controller.GetConcurrencyPassOverview)
		}
		subscriptionAdminRoute := apiRouter.Group("/subscription/admin")
		subscriptionAdminRoute.Use(middleware.AdminAuth())
		{
			// spec 339：计费域按「资产流向」逐项授权，去掉粗粒度 billing.write
			// 与订单接口的 RootAuth（改为可授予的 billing_order.read）。
			subscriptionAdminRoute.GET("/orders", middleware.RequirePermission(authz.BillingOrderRead), controller.AdminListSubscriptionOrders)
			subscriptionAdminRoute.GET("/orders/unified", middleware.RequirePermission(authz.BillingOrderRead), controller.AdminListUnifiedOrders)
			subscriptionAdminRoute.GET("/referral-rebates", middleware.RequirePermission(authz.BillingOrderRead), controller.AdminListReferralRebates)
			subscriptionAdminRoute.POST("/referral-rebates/:id/retry", middleware.RequirePermission(authz.BillingRebateRetry), controller.AdminRetryReferralRebate)
			subscriptionAdminRoute.GET("/commerce-stats", middleware.RequirePermission(authz.BillingOrderRead), controller.AdminGetCommerceStats)
			subscriptionAdminRoute.GET("/balance-summary", middleware.RequirePermission(authz.BillingOrderRead), controller.AdminGetCommerceBalanceSummary)
			subscriptionAdminRoute.GET("/receipts", middleware.RequirePermission(authz.BillingOrderRead), middleware.DisableCache(), controller.AdminListReceipts)
			subscriptionAdminRoute.GET("/receipts/:id/image", middleware.RequirePermission(authz.BillingOrderRead), middleware.DisableCache(), controller.AdminReceiptImage)

			subscriptionAdminRoute.GET("/ledger", middleware.RequirePermission(authz.BillingOrderRead), middleware.DisableCache(), controller.AdminLedger)
			subscriptionAdminRoute.GET("/ledger/:id/image", middleware.RequirePermission(authz.BillingOrderRead), middleware.DisableCache(), controller.AdminLedgerImage)
			subscriptionAdminRoute.GET("/ledger/:id/history", middleware.RequirePermission(authz.BillingOrderRead), middleware.DisableCache(), controller.AdminLedgerHistory)
			subscriptionAdminRoute.POST("/ledger", middleware.RequirePermission(authz.BillingOrderRead), middleware.RequirePermission(authz.BillingOrderWrite), middleware.DisableCache(), controller.AdminSaveLedger)
			subscriptionAdminRoute.POST("/ledger/close", middleware.RequirePermission(authz.BillingOrderRead), middleware.RequirePermission(authz.BillingOrderWrite), middleware.DisableCache(), controller.AdminCloseLedger)
			subscriptionAdminRoute.GET("/commerce-profit", middleware.RequirePermission(authz.BillingOrderRead), controller.AdminGetCommerceProfit)
			subscriptionAdminRoute.GET("/concurrency-pass/pools", middleware.RequirePermission(authz.BillingPlanRead), middleware.DisableCache(), controller.GetAdminConcurrencyPassPools)
			subscriptionAdminRoute.PUT("/concurrency-pass/pools", middleware.RequirePermission(authz.BillingPlanWrite), middleware.DisableCache(), controller.SetAdminConcurrencyPassPool)
			subscriptionAdminRoute.GET("/plans", middleware.RequirePermission(authz.BillingPlanRead), controller.AdminListSubscriptionPlans)
			subscriptionAdminRoute.POST("/plans", middleware.RequirePermission(authz.BillingPlanWrite), controller.AdminCreateSubscriptionPlan)
			subscriptionAdminRoute.PUT("/plans/:id", middleware.RequirePermission(authz.BillingPlanWrite), controller.AdminUpdateSubscriptionPlan)
			subscriptionAdminRoute.PATCH("/plans/:id", middleware.RequirePermission(authz.BillingPlanWrite), controller.AdminUpdateSubscriptionPlanStatus)
			subscriptionAdminRoute.POST("/bind", middleware.RequirePermission(authz.BillingSubscriptionBind), controller.AdminBindSubscription)
			subscriptionAdminRoute.POST("/plans/:id/subscriptions/reset", middleware.RequirePermission(authz.BillingSubscriptionBind), controller.AdminResetPlanSubscriptions)

			// User subscription management (admin)
			subscriptionAdminRoute.GET("/users/:id/subscriptions", middleware.RequirePermission(authz.BillingSubscriptionRead), controller.AdminListUserSubscriptions)
			subscriptionAdminRoute.POST("/users/:id/subscriptions", middleware.RequirePermission(authz.BillingSubscriptionBind), controller.AdminCreateUserSubscription)
			subscriptionAdminRoute.POST("/users/:id/subscriptions/reset", middleware.RequirePermission(authz.BillingSubscriptionBind), controller.AdminResetUserSubscriptionsByPlan)
			subscriptionAdminRoute.POST("/user_subscriptions/:id/invalidate", middleware.RequirePermission(authz.BillingSubscriptionInvalidate), controller.AdminInvalidateUserSubscription)
			subscriptionAdminRoute.POST("/user_subscriptions/:id/quota", middleware.RequirePermission(authz.BillingSubscriptionQuota), controller.AdminAdjustUserSubscriptionQuota)
			subscriptionAdminRoute.DELETE("/user_subscriptions/:id", middleware.RequirePermission(authz.BillingSubscriptionInvalidate), controller.AdminDeleteUserSubscription)
		}

		// 模型指纹检测（页面在 /fingerprint）：用户端只读（检测器数据、详情和展示区），
		// 测试、采样、写入、投票与删除全部仅管理员可用。
		fingerprintRoute := apiRouter.Group("/fingerprint")
		{
			fingerprintRoute.GET("/detector", controller.FingerprintDetector)
			fingerprintRoute.GET("/bundle", controller.FingerprintBundle)
			fingerprintRoute.GET("/jobs/:id", controller.GetFingerprintJob)
			fingerprintAuthRoute := fingerprintRoute.Group("")
			fingerprintAuthRoute.Use(middleware.UserAuth())
			{
				fingerprintAuthRoute.GET("/catalog", controller.FingerprintCatalog)
				fingerprintAuthRoute.GET("/showcase", controller.ListFingerprintShowcaseJobs)
			}
			fingerprintAdminRoute := fingerprintRoute.Group("")
			fingerprintAdminRoute.Use(middleware.AdminAuth())
			{
				fingerprintAdminRoute.GET("/records", controller.ListFingerprintRecords)
				fingerprintAdminRoute.GET("/jobs", controller.ListFingerprintJobs)
				fingerprintAdminRoute.POST("/sample", middleware.CriticalRateLimit(), controller.FingerprintSample)
				fingerprintAdminRoute.POST("/records", middleware.CriticalRateLimit(), controller.CreateFingerprintRecord)
				fingerprintAdminRoute.POST("/jobs", middleware.CriticalRateLimit(), controller.CreateFingerprintJob)
				fingerprintAdminRoute.POST("/jobs/:id/vote", controller.VoteFingerprintJob)
				fingerprintAdminRoute.DELETE("/jobs/:id", controller.DeleteFingerprintJob)
				fingerprintAdminRoute.POST("/jobs/delete", controller.DeleteFingerprintJobs)
			}
		}

		// 智商测试 · 自行车测试：登录可看模型画作分组；管理接口走 AdminAuth。
		pelicanRoute := apiRouter.Group("/pelican")
		pelicanRoute.Use(middleware.UserAuth())
		{
			pelicanRoute.GET("/groups", controller.PelicanGroups)
			pelicanRoute.GET("/drawings", controller.PelicanDrawings)
			pelicanRoute.GET("/drawings/:id", controller.PelicanDrawingDetail)
		}
		pelicanAdminRoute := apiRouter.Group("/pelican/admin")
		pelicanAdminRoute.Use(middleware.AdminAuth())
		{
			pelicanAdminRoute.GET("/prompts", controller.PelicanAdminPrompts)
			pelicanAdminRoute.POST("/prompts", controller.PelicanAdminCreatePrompt)
			pelicanAdminRoute.PUT("/prompts/:id", controller.PelicanAdminUpdatePrompt)
			pelicanAdminRoute.DELETE("/prompts/:id", controller.PelicanAdminDeletePrompt)
			pelicanAdminRoute.GET("/pool", controller.PelicanAdminPool)
			pelicanAdminRoute.POST("/pool", controller.PelicanAdminCreatePoolItem)
			pelicanAdminRoute.PUT("/pool/:id", controller.PelicanAdminUpdatePoolItem)
			pelicanAdminRoute.DELETE("/pool/:id", controller.PelicanAdminDeletePoolItem)
			pelicanAdminRoute.GET("/settings", controller.PelicanAdminSettings)
			pelicanAdminRoute.PUT("/settings", controller.PelicanAdminSaveSettings)
			pelicanAdminRoute.POST("/pool/random", controller.PelicanAdminRandomPrompt)
			pelicanAdminRoute.POST("/run", controller.PelicanAdminRun)
			pelicanAdminRoute.POST("/upload-drawing", controller.PelicanAdminUploadDrawing)
			pelicanAdminRoute.GET("/drawings", controller.PelicanAdminDrawings)
			pelicanAdminRoute.GET("/drawings/:id", controller.PelicanAdminDrawingDetail)
			pelicanAdminRoute.POST("/drawings/:id/review", controller.PelicanAdminReviewDrawing)
			pelicanAdminRoute.POST("/drawings/:id/retry", controller.PelicanAdminRetryDrawing)
			pelicanAdminRoute.DELETE("/drawings/:id", controller.PelicanAdminDeleteDrawing)
		}
		// Market（卡密市场）：用户拿站内额度买内容，付款即发货。
		// 用户端只读自己的数据；管理端三档权限分开（read / write / content_read）。
		marketRoute := apiRouter.Group("/market")
		marketRoute.Use(middleware.UserAuth())
		{
			marketRoute.GET("/products", controller.ListMarketProducts)
			marketRoute.GET("/products/:id", controller.GetMarketProduct)
			marketRoute.POST("/orders", middleware.UserCriticalRateLimit("market_buy"), controller.CreateMarketOrder)
			marketRoute.GET("/orders", controller.ListMyMarketOrders)
			marketRoute.GET("/orders/:id", controller.GetMyMarketOrder)
			marketRoute.GET("/download", middleware.DownloadRateLimit(), controller.DownloadMarketFile)
			marketRoute.POST("/products/:id/restock-requests", middleware.UserCriticalRateLimit("market_restock"), controller.CreateMarketRestockRequest)
			marketRoute.GET("/restock-requests", controller.ListMyMarketRestockRequests)
			marketRoute.GET("/inbox-summary", controller.MarketInboxSummary)
			marketRoute.POST("/after-sales", middleware.UserCriticalRateLimit("market_after_sale"), controller.CreateMarketAfterSale)
			marketRoute.GET("/after-sales", controller.ListMyMarketAfterSales)
			marketRoute.GET("/after-sales/:id", controller.GetMarketAfterSale)
			marketRoute.POST("/after-sales/:id/messages", middleware.UserCriticalRateLimit("market_after_sale"), controller.PostMarketAfterSaleMessage)
			// 卖家侧：自己的售后会话与补货请求。
			marketRoute.GET("/seller/after-sales", controller.ListSellerMarketAfterSales)
			marketRoute.GET("/seller/restock-requests", controller.SellerListMarketRestockRequests)
			marketRoute.POST("/seller/restock-requests/:id/handle", controller.SellerHandleMarketRestockRequest)
			// 自售：用户提交商品 → 管理员审核 → 通过后才上架；编辑会重新回到待审。
			marketRoute.GET("/seller/deposit", controller.SellerDepositInfo)
			marketRoute.POST("/seller/deposit", middleware.UserCriticalRateLimit("market_sell"), controller.SellerPayDeposit)
			marketRoute.GET("/seller/products", controller.SellerListMarketProducts)
			marketRoute.POST("/seller/products", middleware.UserCriticalRateLimit("market_sell"), controller.SellerCreateMarketProduct)
			marketRoute.GET("/seller/products/:id", controller.SellerGetMarketProduct)
			marketRoute.GET("/seller/products/:id/preview", controller.SellerPreviewMarketProduct)
			marketRoute.PUT("/seller/products/:id", middleware.UserCriticalRateLimit("market_sell"), controller.SellerUpdateMarketProduct)
			marketRoute.PATCH("/seller/products/:id/status", controller.SellerSetStatus)
			marketRoute.DELETE("/seller/products/:id", controller.SellerDeleteMarketProduct)
			marketRoute.POST("/seller/products/:id/stock", middleware.UserCriticalRateLimit("market_sell"), controller.SellerImportStock)
			marketRoute.GET("/seller/products/:id/test-content", controller.SellerTestContent)
			marketRoute.GET("/seller/stats", controller.SellerStats)
			marketRoute.POST("/seller/image", middleware.UserCriticalRateLimit("market_sell"), middleware.UploadRateLimit(), controller.UploadMarketImage)
			marketRoute.POST("/seller/file", middleware.UserCriticalRateLimit("market_sell"), middleware.UploadRateLimit(), controller.UploadMarketFile)
		}
		marketAdminRoute := apiRouter.Group("/market/admin")
		marketAdminRoute.Use(middleware.AdminAuth())
		{
			marketAdminRoute.GET("/audits", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminListMarketAudits)
			marketAdminRoute.GET("/deposit", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminMarketDepositInfo)
			marketAdminRoute.PATCH("/deposit", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminMarketDeposit)
			marketAdminRoute.POST("/products/:id/audit", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminAuditMarketProduct)
			marketAdminRoute.GET("/products/:id/test-content", middleware.RequirePermission(authz.MarketContentRead), controller.AdminMarketTestContent)
			marketAdminRoute.GET("/products", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminListMarketProducts)
			marketAdminRoute.GET("/products/:id", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminGetMarketProduct)
			marketAdminRoute.GET("/products/:id/preview", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminPreviewMarketProduct)
			marketAdminRoute.POST("/products", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminCreateMarketProduct)
			marketAdminRoute.PUT("/products/:id", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminUpdateMarketProduct)
			marketAdminRoute.PATCH("/products/:id/status", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminMarketProductStatus)
			marketAdminRoute.DELETE("/products/:id", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminDeleteMarketProduct)
			marketAdminRoute.POST("/products/:id/stock", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminImportMarketStock)
			marketAdminRoute.POST("/products/:id/stock-quantity", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminSetMarketCopyableStock)
			marketAdminRoute.GET("/products/:id/stock", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminListMarketStock)
			marketAdminRoute.DELETE("/stock/:id", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminVoidMarketStock)
			marketAdminRoute.GET("/orders", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminListMarketOrders)
			marketAdminRoute.POST("/orders/:id/resend", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminResendMarketOrder)
			marketAdminRoute.POST("/orders/:id/refund", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminRefundMarketOrder)
			marketAdminRoute.GET("/orders/:id/content", middleware.RequirePermission(authz.MarketContentRead), controller.AdminRevealMarketOrderContent)
			marketAdminRoute.GET("/stats", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminMarketStats)
			marketAdminRoute.GET("/logs", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminListMarketLogs)
			marketAdminRoute.GET("/after-sales", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminListMarketAfterSales)
			marketAdminRoute.POST("/after-sales/:id/reply", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminReplyMarketAfterSale)
			marketAdminRoute.POST("/after-sales/:id/close", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminCloseMarketAfterSale)
			marketAdminRoute.GET("/restock-requests", middleware.RequireMarketPermission(authz.MarketRead), controller.AdminListMarketRestockRequests)
			marketAdminRoute.POST("/restock-requests/:id/handle", middleware.RequireMarketPermission(authz.MarketWrite), controller.AdminHandleMarketRestockRequest)
			handlePermissionRoute(marketAdminRoute, http.MethodGet, "/ledger", authz.MarketRead, controller.AdminListMarketLedger)
			handlePermissionRoute(marketAdminRoute, http.MethodPost, "/ledger", authz.MarketWrite, controller.AdminCreateMarketLedger)
			handlePermissionRoute(marketAdminRoute, http.MethodDelete, "/ledger/:id", authz.MarketWrite, controller.AdminDeleteMarketLedger)
			marketAdminRoute.POST("/image", middleware.UploadRateLimit(), middleware.RequireMarketPermission(authz.MarketWrite), controller.UploadMarketImage)
			marketAdminRoute.POST("/file", middleware.UploadRateLimit(), middleware.RequireMarketPermission(authz.MarketWrite), controller.UploadMarketFile)
		}
		// 商品图公开读，文件名是 32 位随机 hex，无穿越面。
		apiRouter.GET("/market-image/:name", controller.GetMarketImage)

		// Subscription payment callbacks (no auth)
		apiRouter.POST("/subscription/epay/notify", anonymousRequestBodyLimit, controller.SubscriptionEpayNotify)
		apiRouter.GET("/subscription/epay/notify", controller.SubscriptionEpayNotify)
		apiRouter.GET("/subscription/epay/return", controller.SubscriptionEpayReturn)
		apiRouter.POST("/subscription/epay/return", anonymousRequestBodyLimit, controller.SubscriptionEpayReturn)
		optionRoute := apiRouter.Group("/option")
		// Settings are authorized by section and by option key; sensitive settings remain root-only.
		// 注意必须保留 UserAuth：RequirePermission 依赖其设置的 id/role，否则 root 也会被拒。
		optionRoute.Use(middleware.UserAuth())
		{
			optionRoute.GET("/", middleware.RequireSettingsOptions(authz.ActionRead), controller.GetOptions)
			// Rice 配置：仅管理员（option.read / option.write）可见、可改。
			optionRoute.GET("/rice", middleware.DisableCache(), middleware.RequirePermission(authz.RiceRead), controller.GetRiceAdminConfig)
			optionRoute.PUT("/rice", middleware.DisableCache(), middleware.RequirePermission(authz.RiceConfigure), controller.UpdateRiceAdminConfig)
			optionRoute.GET("/referral_declaration", middleware.RequireSettingsRoute(), controller.GetReferralDeclaration)
			optionRoute.GET("/request_policy", middleware.RequireSettingsRoute(), controller.GetRequestPolicy)
			optionRoute.PATCH("/request_policy", middleware.RequireSettingsRoute(), controller.UpdateRequestPolicy)
			optionRoute.PUT("/", middleware.RequireSettingsOptions(authz.ActionWrite), controller.UpdateOption)
			// 公告配图上传（公告正文支持 Markdown/HTML，图片走本接口拿 URL）。
			optionRoute.POST("/announcement-image", middleware.CriticalRateLimit(), middleware.DisableCache(), middleware.RequireSettingsRoute(), controller.UploadAnnouncementImage)
			optionRoute.PUT("/groups", middleware.RequireSettingsRoute(), controller.SaveGroupSettings)
			optionRoute.PUT("/passkey/domains", middleware.RequireSettingsRoute(), controller.UpdatePasskeyDomains)
			optionRoute.GET("/model_pricing", middleware.RequireSettingsRoute(), controller.GetModelPricingConfig)
			optionRoute.GET("/model_pricing/issues", middleware.RequireSettingsRoute(), controller.GetModelPricingIssues)
			optionRoute.PATCH("/model_pricing", middleware.RequireSettingsRoute(), controller.UpdateModelPricingConfig)
			optionRoute.POST("/model_pricing/convert", middleware.RequireSettingsRoute(), controller.PreviewModelPricingConversion)
			optionRoute.POST("/model_pricing/preview", middleware.RequireSettingsRoute(), controller.PreviewModelPricing)
			optionRoute.POST("/payment_compliance", middleware.RequireSettingsRoute(), controller.ConfirmPaymentCompliance)
			optionRoute.GET("/channel_affinity_cache", middleware.RequireSettingsRoute(), controller.GetChannelAffinityCacheStats)
			optionRoute.DELETE("/channel_affinity_cache", middleware.RequireSettingsRoute(), controller.ClearChannelAffinityCache)
			optionRoute.POST("/rest_model_ratio", middleware.RequireSettingsRoute(), controller.ResetModelRatio)
			optionRoute.GET("/waffo-pancake/catalog", middleware.RequireSettingsRoute(), controller.ListWaffoPancakeCatalog)
			optionRoute.POST("/waffo-pancake/pair", middleware.RequireSettingsRoute(), controller.CreateWaffoPancakePair)
			optionRoute.POST("/waffo-pancake/save", middleware.RequireSettingsRoute(), controller.SaveWaffoPancake)
			optionRoute.POST("/waffo-pancake/subscription-product", middleware.RequireSettingsRoute(), controller.CreateWaffoPancakeSubscriptionProduct)
			optionRoute.GET("/waffo-pancake/subscription-product-options", middleware.RequireSettingsRoute(), controller.ListWaffoPancakeSubscriptionProductOptions)
			// spec 047：邮件模板测试发送（仅 root）——
			//   scenarios：可测试的场景清单
			//   test_email：按场景渲染（可选真实发送）一封测试邮件
			optionRoute.GET("/email-pool", middleware.RequireSettingsRoute(), controller.GetEmailAccountPool)
			optionRoute.PUT("/email-pool", middleware.RequireSettingsRoute(), controller.UpdateEmailAccountPool)
			optionRoute.GET("/email_test/scenarios", middleware.RequireSettingsRoute(), controller.GetEmailTestScenarios)
			optionRoute.POST("/email_test/send", middleware.CriticalRateLimit(), middleware.RequireSettingsRoute(), controller.SendTestEmail)
		}

		// Custom OAuth provider management (root only)
		customOAuthRoute := apiRouter.Group("/custom-oauth-provider")
		// Authentication provider configuration remains root-only.
		customOAuthRoute.Use(middleware.UserAuth())
		{
			customOAuthRoute.POST("/discovery", middleware.RequireSettingsRoute(), controller.FetchCustomOAuthDiscovery)
			customOAuthRoute.GET("/", middleware.RequireSettingsRoute(), controller.GetCustomOAuthProviders)
			customOAuthRoute.GET("/:id", middleware.RequireSettingsRoute(), controller.GetCustomOAuthProvider)
			customOAuthRoute.POST("/", middleware.RequireSettingsRoute(), controller.CreateCustomOAuthProvider)
			customOAuthRoute.PUT("/:id", middleware.RequireSettingsRoute(), controller.UpdateCustomOAuthProvider)
			customOAuthRoute.DELETE("/:id", middleware.RequireSettingsRoute(), controller.DeleteCustomOAuthProvider)
		}
		performanceRoute := apiRouter.Group("/performance")
		// spec 253：改由 ops.read / ops.write 控制。
		performanceRoute.Use(middleware.UserAuth())
		{
			performanceRoute.GET("/stats", middleware.RequirePermission(authz.OpsRead), controller.GetPerformanceStats)
			performanceRoute.DELETE("/disk_cache", middleware.RequirePermission(authz.OpsWrite), controller.ClearDiskCache)
			performanceRoute.POST("/reset_stats", middleware.RequirePermission(authz.OpsWrite), controller.ResetPerformanceStats)
			performanceRoute.POST("/gc", middleware.RequirePermission(authz.OpsWrite), controller.ForceGC)
			performanceRoute.GET("/logs", middleware.RequirePermission(authz.OpsRead), controller.GetLogFiles)
			performanceRoute.DELETE("/logs", middleware.RequirePermission(authz.OpsWrite), controller.CleanupLogFiles)
		}
		ratioSyncRoute := apiRouter.Group("/ratio_sync")
		// Upstream pricing synchronization belongs to billing settings.
		ratioSyncRoute.Use(middleware.UserAuth())
		{
			ratioSyncRoute.GET("/channels", middleware.RequireSettingsRoute(), controller.GetSyncableChannels)
			ratioSyncRoute.POST("/fetch", middleware.RequireSettingsRoute(), controller.FetchUpstreamRatios)
		}
		taskPluginRoute := apiRouter.Group("/plugin/task")
		// spec 253：改由 ops.read / ops.write 控制。
		taskPluginRoute.Use(middleware.UserAuth())
		{
			taskPluginRoute.GET("", middleware.RequirePermission(authz.OpsRead), controller.ListTaskPlugins)
			taskPluginRoute.POST("", middleware.RequirePermission(authz.OpsWrite), controller.UploadTaskPlugin)
			taskPluginRoute.PUT("", middleware.RequirePermission(authz.OpsWrite), controller.UploadTaskPlugin)
			taskPluginRoute.GET("/runtime/status", middleware.RequirePermission(authz.OpsRead), controller.GetTaskPluginRuntime)
			taskPluginRoute.GET("/marketplace/sources", middleware.RequirePermission(authz.OpsRead), controller.GetTaskPluginMarketplaceSources)
			taskPluginRoute.PUT("/marketplace/sources", middleware.RequirePermission(authz.OpsWrite), controller.UpdateTaskPluginMarketplaceSources)
			taskPluginRoute.GET("/:key", middleware.RequirePermission(authz.OpsRead), controller.GetTaskPlugin)
			taskPluginRoute.GET("/:key/icon", middleware.RequirePermission(authz.OpsRead), controller.GetTaskPluginIcon)
			taskPluginRoute.GET("/:key/versions", middleware.RequirePermission(authz.OpsRead), controller.GetTaskPluginVersions)
			taskPluginRoute.POST("/:key/activate", middleware.RequirePermission(authz.OpsWrite), controller.ActivateTaskPlugin)
			taskPluginRoute.POST("/:key/status", middleware.RequirePermission(authz.OpsWrite), controller.SetTaskPluginStatus)
			taskPluginRoute.POST("/:key/dryrun", middleware.RequirePermission(authz.OpsWrite), controller.DryRunTaskPlugin)
			taskPluginRoute.DELETE("/:key/versions/:version", middleware.RequirePermission(authz.OpsWrite), controller.DeleteTaskPluginVersion)
		}
		handlePermissionRoute(apiRouter.Group("", middleware.AdminAuth()), http.MethodGet, "/task_plugin_options", authz.TaskPluginBind, controller.GetTaskPluginOptions)
		// Channel editors read the instances to bind them; changing them is
		// plugin management, as installing a plugin is.
		handlePermissionRoute(apiRouter.Group("", middleware.AdminAuth()), http.MethodGet, "/request_plugin/instances", authz.TaskPluginBind, controller.GetRequestPluginInstances)
		requestPluginRoute := apiRouter.Group("/request_plugin")
		requestPluginRoute.Use(middleware.RootAuth())
		{
			requestPluginRoute.PUT("/instances", controller.UpdateRequestPluginInstances)
			requestPluginRoute.POST("/dry_run", controller.DryRunRequestPlugins)
		}
		registerChannelRoutes(apiRouter)
		registerUpstreamRoutes(apiRouter)
		registerAuthzRoutes(apiRouter)
		tokenRoute := apiRouter.Group("/token")
		tokenRoute.Use(middleware.UserAuth())
		tokenRoute.Use(middleware.TokenOperationAudit())
		{
			tokenRoute.GET("/", controller.GetAllTokens)
			tokenRoute.GET("/search", middleware.SearchRateLimit(), controller.SearchTokens)
			tokenRoute.GET("/auto-groups", controller.GetTokenAutoGroups)
			tokenRoute.GET("/:id", controller.GetToken)
			tokenRoute.POST("/:id/key", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.GetTokenKey)
			tokenRoute.POST("/", controller.AddToken)
			tokenRoute.PUT("/", controller.UpdateToken)
			tokenRoute.DELETE("/:id", controller.DeleteToken)
			tokenRoute.POST("/batch", controller.DeleteTokenBatch)
			tokenRoute.POST("/batch/keys", middleware.CriticalRateLimit(), middleware.DisableCache(), controller.GetTokenKeysBatch)
		}

		usageRoute := apiRouter.Group("/usage")
		usageRoute.Use(middleware.CORS(), middleware.CriticalRateLimit())
		{
			tokenUsageRoute := usageRoute.Group("/token")
			tokenUsageRoute.Use(middleware.TokenAuthReadOnly())
			{
				tokenUsageRoute.GET("/", controller.GetTokenUsage)
			}
		}

		redemptionRoute := apiRouter.Group("/redemption")
		redemptionRoute.Use(middleware.AdminAuth())
		{
			redemptionRoute.GET("/", middleware.RequirePermission(authz.RedemptionRead), controller.GetAllRedemptions)
			redemptionRoute.GET("/search", middleware.RequirePermission(authz.RedemptionRead), controller.SearchRedemptions)
			redemptionRoute.GET("/:id", middleware.RequirePermission(authz.RedemptionRead), controller.GetRedemption)
			redemptionRoute.POST("/", middleware.RequirePermission(authz.RedemptionWrite), controller.AddRedemption)
			redemptionRoute.POST("/batch", middleware.RequirePermission(authz.RedemptionWrite), controller.DeleteRedemptionBatch)
			redemptionRoute.PUT("/", middleware.RequirePermission(authz.RedemptionWrite), controller.UpdateRedemption)
			redemptionRoute.DELETE("/invalid", middleware.RequirePermission(authz.RedemptionWrite), controller.DeleteInvalidRedemption)
			redemptionRoute.DELETE("/:id", middleware.RequirePermission(authz.RedemptionWrite), controller.DeleteRedemption)
		}
		handlePermissionRoute(apiRouter.Group("", middleware.DisableCache(), middleware.AdminAuth()), http.MethodGet, "/audit", authz.AuditRead, controller.GetAuditLogs)
		apiRouter.GET("/audit/self", middleware.DisableCache(), middleware.UserAuth(), controller.GetAuditLogs)
		apiRouter.GET("/conversation-traces/raw/upload/download", middleware.DisableCache(), controller.DownloadRawUploadChunkByToken)
		conversationTraceRoute := apiRouter.Group("/conversation-traces")
		conversationTraceRoute.Use(middleware.DisableCache(), middleware.RootAuthOrNotFound())
		{
			conversationTraceRoute.GET("/settings", controller.GetConversationTraceSettings)
			conversationTraceRoute.GET("/filters", controller.GetConversationTraceFilters)
			conversationTraceRoute.PUT("/settings", controller.UpdateConversationTraceSettings)
			conversationTraceRoute.GET("/", controller.ListConversationTraces)
			rawRoute := conversationTraceRoute.Group("/raw")
			rawRoute.GET("", controller.ListRawTraces)
			rawRoute.GET("/filters", controller.GetRawTraceFilters)
			rawRoute.GET("/upload", controller.GetRawUploadStatus)
			rawRoute.PUT("/upload/settings", controller.UpdateRawUploadSettings)
			rawRoute.PUT("/upload/archive/settings", controller.UpdateRawUploadArchiveSettings)
			rawRoute.POST("/upload/prepare", controller.PrepareRawUpload)
			rawRoute.POST("/upload/chunks/:id/upload", controller.UploadRawUploadChunk)
			rawRoute.GET("/upload/chunks/:id/download", controller.DownloadRawUploadChunk)
			rawRoute.POST("/upload/chunks/:id/download-token", controller.CreateRawUploadDownloadToken)
			rawRoute.POST("/upload/chunks/:id/delete", controller.DeleteRawUploadChunk)
			rawRoute.POST("/upload/delete-generated", controller.DeleteGeneratedRawUpload)
			rawRoute.POST("/upload/delete-uploaded", controller.DeleteUploadedRawData)
			rawRoute.GET("/storage", controller.GetRawStorageStatus)
			rawRoute.GET("/analytics", controller.GetRawAnalytics)
			rawRoute.GET("/s3/browse", controller.GetRawS3Browser)
			rawRoute.POST("/s3/reconcile", controller.ReconcileRawS3)
			rawRoute.GET("/archive/browse", controller.GetRawArchiveBrowser)
			rawRoute.GET("/:id", controller.GetRawTrace)
			rawRoute.GET("/:id/export", controller.DownloadRawTrace)
			rawRoute.POST("/export", controller.DownloadRawTraces)
			rawRoute.POST("/delete", controller.DeleteRawTraces)
			rawRoute.POST("/reconcile", controller.ReconcileRawTraces)
			conversationTraceRoute.GET("/:id", controller.GetConversationTrace)
			conversationTraceRoute.GET("/:id/export", controller.DownloadConversationTrace)
			conversationTraceRoute.POST("/export", controller.DownloadConversationTraces)
			conversationTraceRoute.POST("/delete", controller.DeleteConversationTraces)
			conversationTraceRoute.POST("/cleanup/preview", controller.PreviewConversationTraceCleanup)
			conversationTraceRoute.POST("/cleanup", controller.CleanupConversationTraces)
			conversationTraceRoute.POST("/reconcile", controller.ReconcileConversationTraces)
		}
		logRoute := apiRouter.Group("/log")
		logRoute.GET("/", middleware.AdminAuth(), middleware.RequirePermission(authz.LogRead), controller.GetAllLogs)
		logRoute.GET("/export", middleware.AdminAuth(), middleware.RequirePermission(authz.LogRead), middleware.DisableCache(), controller.ExportAllLogs)
		logRoute.GET("/stat", middleware.AdminAuth(), middleware.RequirePermission(authz.LogRead), controller.GetLogsStat)
		logRoute.GET("/self/stat", middleware.UserAuth(), controller.GetLogsSelfStat)
		logRoute.GET("/channel_affinity_usage_cache", middleware.AdminAuth(), middleware.RequirePermission(authz.LogRead), controller.GetChannelAffinityUsageCacheStats)
		logRoute.GET("/search", middleware.AdminAuth(), middleware.RequirePermission(authz.LogRead), controller.SearchAllLogs)
		logRoute.GET("/self", middleware.UserAuth(), controller.GetUserLogs)
		logRoute.GET("/self/export", middleware.UserAuth(), controller.ExportUserLogs)
		logRoute.GET("/self/search", middleware.UserAuth(), middleware.SearchRateLimit(), controller.SearchUserLogs)

		systemTaskRoute := apiRouter.Group("/system-task")
		// spec 253：改由 ops.read / ops.write 控制。
		systemTaskRoute.Use(middleware.UserAuth())
		{
			systemTaskRoute.POST("/log-cleanup", middleware.RequirePermission(authz.OpsWrite), controller.CreateLogCleanupSystemTask)
			systemTaskRoute.GET("/list", middleware.RequirePermission(authz.OpsRead), controller.ListSystemTasks)
			systemTaskRoute.DELETE("/history", middleware.RequirePermission(authz.OpsWrite), controller.DeleteSystemTaskHistory)
			systemTaskRoute.GET("/current", middleware.RequirePermission(authz.OpsRead), controller.GetCurrentSystemTask)
			systemTaskRoute.GET("/:task_id", middleware.RequirePermission(authz.OpsRead), controller.GetSystemTask)
		}
		systemInfoRoute := apiRouter.Group("/system-info")
		// spec 253：改由 ops.read / ops.write 控制。
		systemInfoRoute.Use(middleware.UserAuth())
		{
			systemInfoRoute.GET("/live", middleware.RequirePermission(authz.OpsRead), controller.GetSystemLiveMetrics)
			systemInfoRoute.GET("/live/history", middleware.RequirePermission(authz.OpsRead), controller.GetSystemLiveMetricHistory)
			systemInfoRoute.GET("/instances", middleware.RequirePermission(authz.OpsRead), controller.ListSystemInstances)
			systemInfoRoute.GET("/sync", middleware.RequirePermission(authz.OpsRead), controller.GetNodeSync)
			systemInfoRoute.DELETE("/stale-instances", middleware.RequirePermission(authz.OpsWrite), controller.DeleteStaleSystemInstances)
			systemInfoRoute.DELETE("/instances/:node_name", middleware.RequirePermission(authz.OpsWrite), controller.DeleteStaleSystemInstance)
		}

		dataRoute := apiRouter.Group("/data")
		dataRoute.GET("/perf-metrics/summary", middleware.DisableCache(), middleware.AdminAuth(), middleware.RequirePermission(authz.LogRead), controller.GetDashboardPerfMetricsSummary)
		dataRoute.GET("/", middleware.AdminAuth(), middleware.RequirePermission(authz.LogRead), controller.GetAllQuotaDates)
		dataRoute.GET("/users", middleware.AdminAuth(), middleware.RequirePermission(authz.LogRead), controller.GetQuotaDatesByUser)
		dataRoute.GET("/self", middleware.UserAuth(), controller.GetUserQuotaDates)
		dataRoute.GET("/flow", middleware.AdminAuth(), middleware.RequirePermission(authz.LogRead), controller.GetAllFlowQuotaDates)
		dataRoute.GET("/flow/self", middleware.UserAuth(), middleware.RequirePermission(authz.LogRead), controller.GetUserFlowQuotaDates)

		logRoute.Use(middleware.CORS(), middleware.CriticalRateLimit())
		{
			logRoute.GET("/token", middleware.TokenAuthReadOnly(), controller.GetLogByKey)
		}
		groupRoute := apiRouter.Group("/group")
		groupRoute.Use(middleware.AdminAuth())
		{
			groupRoute.GET("/", middleware.RequirePermission(authz.GroupRead), controller.GetGroups)
			groupRoute.GET("/user-ratio-overrides", middleware.RequirePermission(authz.GroupRead), controller.AdminListUserGroupRatioOverrides)
			groupRoute.POST("/user-ratio-overrides", middleware.RequirePermission(authz.GroupWrite), controller.AdminSaveUserGroupRatioOverride)
			groupRoute.DELETE("/user-ratio-overrides/:id", middleware.RequirePermission(authz.GroupWrite), controller.AdminDeleteUserGroupRatioOverride)
		}

		prefillGroupRoute := apiRouter.Group("/prefill_group")
		prefillGroupRoute.Use(middleware.AdminAuth())
		{
			prefillGroupRoute.GET("/", middleware.RequirePermission(authz.GroupRead), controller.GetPrefillGroups)
			prefillGroupRoute.POST("/", middleware.RequirePermission(authz.GroupWrite), controller.CreatePrefillGroup)
			prefillGroupRoute.PUT("/", middleware.RequirePermission(authz.GroupWrite), controller.UpdatePrefillGroup)
			prefillGroupRoute.DELETE("/:id", middleware.RequirePermission(authz.GroupWrite), controller.DeletePrefillGroup)
		}

		mjRoute := apiRouter.Group("/mj")
		mjRoute.GET("/self", middleware.UserAuth(), controller.GetUserMidjourney)
		mjRoute.GET("/", middleware.AdminAuth(), controller.GetAllMidjourney)

		imageTaskRoute := apiRouter.Group("/image-tasks")
		imageTaskRoute.Use(middleware.UserAuth())
		{
			imageTaskRoute.POST("/", controller.CreateImageTask)
			// spec 258：参考图/蒙版上传（返回自托管 URL，可直接传给上游）
			imageTaskRoute.POST("/reference", controller.UploadImageTaskReference)
			imageTaskRoute.GET("/", controller.GetUserImageTasks)
			imageTaskRoute.DELETE("/", controller.DeleteImageTask)
			imageTaskRoute.GET("/quota", controller.GetUserImageQuota)
			imageTaskRoute.GET("/models", controller.GetGroupMediaModels)
			// spec 174：媒体处理页只用打了对应媒体标签的分组
			imageTaskRoute.GET("/groups", controller.GetMediaGroups)
			// spec 244：提示词库
			imageTaskRoute.GET("/stats", controller.GetImageTaskStats)
			imageTaskRoute.GET("/prompt-assets", controller.GetPromptAssets)
			imageTaskRoute.POST("/prompt-assets", controller.SavePromptAsset)
			imageTaskRoute.PUT("/prompt-assets/:id", controller.SavePromptAsset)
			imageTaskRoute.DELETE("/prompt-assets/:id", controller.DeletePromptAsset)
			imageTaskRoute.POST("/prompt-assets/:id/use", controller.UsePromptAsset)
			// 视频处理页模型列表（按分组媒体标签过滤）
			imageTaskRoute.GET("/video-models", controller.GetGroupMediaModels)
			imageTaskRoute.GET("/voices", controller.GetGroupMediaVoices)
		}

		taskRoute := apiRouter.Group("/task")
		{
			taskRoute.GET("/self", middleware.UserAuth(), controller.GetUserTask)
			taskRoute.GET("", middleware.AdminAuth(), controller.GetAllTask)
			taskRoute.GET("/:task_id/artifacts", middleware.UserAuth(), controller.GetDashboardTaskArtifacts)
		}

		vendorRoute := apiRouter.Group("/vendors")
		vendorRoute.Use(middleware.AdminAuth())
		{
			vendorRoute.POST("/operations/preview", middleware.RequirePermission(authz.ModelWrite), controller.PreviewVendorOperation)
			vendorRoute.POST("/operations", middleware.RequirePermission(authz.ModelWrite), controller.ApplyVendorOperation)
			vendorRoute.GET("/", middleware.RequirePermission(authz.ModelRead), controller.GetAllVendors)
			vendorRoute.GET("/search", middleware.RequirePermission(authz.ModelRead), controller.SearchVendors)
			vendorRoute.GET("/:id", middleware.RequirePermission(authz.ModelRead), controller.GetVendorMeta)
			vendorRoute.POST("/", middleware.RequirePermission(authz.ModelWrite), controller.CreateVendorMeta)
			vendorRoute.PUT("/", middleware.RequirePermission(authz.ModelWrite), controller.UpdateVendorMeta)
			vendorRoute.DELETE("/:id", middleware.RequirePermission(authz.ModelWrite), controller.DeleteVendorMeta)

			// spec 068：上传供应商自定义图标（root only，controller 内再判角色）
			vendorRoute.POST("/icon", middleware.CriticalRateLimit(), middleware.DisableCache(), middleware.RequirePermission(authz.ModelWrite), controller.UploadVendorIcon)
		}

		modelsRoute := apiRouter.Group("/models")
		modelsRoute.Use(middleware.AdminAuth())
		{
			modelsRoute.GET("/sync_upstream/preview", middleware.RequirePermission(authz.ModelRead), controller.SyncUpstreamPreview)
			modelsRoute.POST("/sync_upstream", middleware.RequirePermission(authz.ModelWrite), controller.SyncUpstreamModels)
			modelsRoute.POST("/delete", middleware.RequirePermission(authz.ModelWrite), controller.BatchDeleteModelMeta)
			modelsRoute.GET("/missing", middleware.RequirePermission(authz.ModelRead), controller.GetMissingModels)
			modelsRoute.GET("/square_usage", middleware.RequirePermission(authz.ModelRead), controller.GetModelSquareUsage)
			modelsRoute.GET("/group-models", middleware.RequirePermission(authz.ModelRead), controller.ListGroupModels)
			modelsRoute.GET("/", middleware.RequirePermission(authz.ModelRead), controller.GetAllModelsMeta)
			modelsRoute.GET("/search", middleware.RequirePermission(authz.ModelRead), controller.SearchModelsMeta)
			modelsRoute.GET("/:id", middleware.RequirePermission(authz.ModelRead), controller.GetModelMeta)
			modelsRoute.POST("/", middleware.RequirePermission(authz.ModelWrite), controller.CreateModelMeta)
			modelsRoute.PUT("/", middleware.RequirePermission(authz.ModelWrite), controller.UpdateModelMeta)
			modelsRoute.DELETE("/:id", middleware.RequirePermission(authz.ModelWrite), controller.DeleteModelMeta)
		}

		// Deployments (model deployment management)
		deploymentsRoute := apiRouter.Group("/deployments")
		deploymentsRoute.Use(middleware.AdminAuth())
		{
			deploymentsRoute.GET("/settings", middleware.RequirePermission(authz.DeploymentRead), controller.GetModelDeploymentSettings)
			deploymentsRoute.POST("/settings/test-connection", middleware.RequirePermission(authz.DeploymentWrite), controller.TestIoNetConnection)
			deploymentsRoute.GET("/", middleware.RequirePermission(authz.DeploymentRead), controller.GetAllDeployments)
			deploymentsRoute.GET("/search", middleware.RequirePermission(authz.DeploymentRead), controller.SearchDeployments)
			deploymentsRoute.POST("/test-connection", middleware.RequirePermission(authz.DeploymentWrite), controller.TestIoNetConnection)
			deploymentsRoute.GET("/hardware-types", middleware.RequirePermission(authz.DeploymentRead), controller.GetHardwareTypes)
			deploymentsRoute.GET("/locations", middleware.RequirePermission(authz.DeploymentRead), controller.GetLocations)
			deploymentsRoute.GET("/available-replicas", middleware.RequirePermission(authz.DeploymentRead), controller.GetAvailableReplicas)
			deploymentsRoute.POST("/price-estimation", middleware.RequirePermission(authz.DeploymentWrite), controller.GetPriceEstimation)
			deploymentsRoute.GET("/check-name", middleware.RequirePermission(authz.DeploymentRead), controller.CheckClusterNameAvailability)
			deploymentsRoute.POST("/", middleware.RequirePermission(authz.DeploymentWrite), controller.CreateDeployment)

			deploymentsRoute.GET("/:id", middleware.RequirePermission(authz.DeploymentRead), controller.GetDeployment)
			deploymentsRoute.GET("/:id/logs", middleware.RequirePermission(authz.DeploymentRead), controller.GetDeploymentLogs)
			deploymentsRoute.GET("/:id/containers", middleware.RequirePermission(authz.DeploymentRead), controller.ListDeploymentContainers)
			deploymentsRoute.GET("/:id/containers/:container_id", middleware.RequirePermission(authz.DeploymentRead), controller.GetContainerDetails)
			deploymentsRoute.PUT("/:id", middleware.RequirePermission(authz.DeploymentWrite), controller.UpdateDeployment)
			deploymentsRoute.PUT("/:id/name", middleware.RequirePermission(authz.DeploymentWrite), controller.UpdateDeploymentName)
			deploymentsRoute.POST("/:id/extend", middleware.RequirePermission(authz.DeploymentWrite), controller.ExtendDeployment)
			deploymentsRoute.DELETE("/:id", middleware.RequirePermission(authz.DeploymentWrite), controller.DeleteDeployment)
		}
	}
}
