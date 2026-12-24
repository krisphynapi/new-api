package router

import (
	"strings"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/relay"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/gin-gonic/gin"
)

func SetRelayRouter(router *gin.Engine) {
	router.Use(middleware.CORS())
	router.Use(middleware.DecompressRequestMiddleware())
	router.Use(middleware.BodyStorageCleanup()) // 清理请求体存储
	router.Use(middleware.StatsMiddleware())
	// https://platform.openai.com/docs/api-reference/introduction
	// 模型端点兼容层：不同客户端会带/不带尾斜杠、带不同查询参数或 key 头，
	// 这里统一注册 ""、"/" 以及 /models 别名，响应格式仍按 key 头自动切换。
	listModels := func(c *gin.Context) {
		switch {
		case c.GetHeader("x-api-key") != "" && c.GetHeader("anthropic-version") != "":
			controller.ListModels(c, constant.ChannelTypeAnthropic)
		case c.GetHeader("x-goog-api-key") != "" || c.Query("key") != "":
			controller.ListModels(c, constant.ChannelTypeGemini)
		default:
			controller.ListModels(c, constant.ChannelTypeOpenAI)
		}
	}
	retrieveModel := func(c *gin.Context) {
		switch {
		case c.GetHeader("x-api-key") != "" && c.GetHeader("anthropic-version") != "":
			controller.RetrieveModel(c, constant.ChannelTypeAnthropic)
		case c.GetHeader("x-goog-api-key") != "":
			controller.RetrieveModel(c, constant.ChannelTypeGemini)
		default:
			controller.RetrieveModel(c, constant.ChannelTypeOpenAI)
		}
	}

	modelsRouter := router.Group("/v1/models")
	modelsRouter.Use(middleware.RouteTag("relay"))
	// spec 343：野生猴子分流（wm- 前缀密钥走野生猴子，其余走主站令牌）。
	modelsRouter.Use(middleware.WildMonkeyProxy())
	modelsRouter.Use(middleware.TokenAuth())
	{
		modelsRouter.GET("", listModels)
		modelsRouter.GET("/", listModels)
		modelsRouter.GET("/:model", retrieveModel)
	}

	// 兼容把 base_url 配成站点根（不带 /v1）的客户端。
	modelsAliasRouter := router.Group("/models")
	modelsAliasRouter.Use(middleware.RouteTag("relay"))
	modelsAliasRouter.Use(middleware.WildMonkeyProxy())
	modelsAliasRouter.Use(middleware.TokenAuth())
	{
		modelsAliasRouter.GET("", listModels)
		modelsAliasRouter.GET("/", listModels)
		modelsAliasRouter.GET("/:model", retrieveModel)
	}

	geminiRouter := router.Group("/v1beta/models")
	geminiRouter.Use(middleware.RouteTag("relay"))
	geminiRouter.Use(middleware.WildMonkeyProxy())
	geminiRouter.Use(middleware.TokenAuth())
	{
		geminiRouter.GET("", func(c *gin.Context) {
			controller.ListModels(c, constant.ChannelTypeGemini)
		})
		geminiRouter.GET("/", func(c *gin.Context) {
			controller.ListModels(c, constant.ChannelTypeGemini)
		})
		geminiRouter.GET("/:model", func(c *gin.Context) {
			controller.RetrieveModel(c, constant.ChannelTypeGemini)
		})
	}

	geminiCompatibleRouter := router.Group("/v1beta/openai/models")
	geminiCompatibleRouter.Use(middleware.RouteTag("relay"))
	geminiCompatibleRouter.Use(middleware.WildMonkeyProxy())
	geminiCompatibleRouter.Use(middleware.TokenAuth())
	{
		geminiCompatibleRouter.GET("", func(c *gin.Context) {
			controller.ListModels(c, constant.ChannelTypeOpenAI)
		})
		geminiCompatibleRouter.GET("/", func(c *gin.Context) {
			controller.ListModels(c, constant.ChannelTypeOpenAI)
		})
		geminiCompatibleRouter.GET("/:model", func(c *gin.Context) {
			controller.RetrieveModel(c, constant.ChannelTypeOpenAI)
		})
	}

	playgroundRouter := router.Group("/pg")
	playgroundRouter.Use(middleware.RouteTag("relay"))
	playgroundRouter.Use(middleware.SystemPerformanceCheck())
	playgroundRouter.Use(middleware.UserAuth(), middleware.Distribute())
	// spec 224：游乐场请求同样经过并发闸，通行证用户按预留容量优先入内。
	playgroundRouter.Use(middleware.PriorityQueue())
	{
		playgroundRouter.POST("/chat/completions", controller.Playground)
		playgroundRouter.POST("/images/generations", controller.PlaygroundImage)
		playgroundRouter.POST("/images/edits", controller.PlaygroundImage)
		playgroundRouter.POST("/audio/speech", controller.PlaygroundAudio)
	}

	playgroundUtilityRouter := router.Group("/pg")
	playgroundUtilityRouter.Use(middleware.RouteTag("relay"))
	playgroundUtilityRouter.Use(middleware.SystemPerformanceCheck())
	playgroundUtilityRouter.Use(middleware.UserAuth())
	{
		playgroundUtilityRouter.POST("/web-search", controller.PlaygroundWebSearch)
	}

	// 游乐场视频：与会话鉴权共用 openai_video 协议链（提交 + 进度查询）。
	playgroundVideoRouter := router.Group("/pg/videos")
	playgroundVideoRouter.Use(middleware.RouteTag("relay"))
	playgroundVideoRouter.Use(middleware.SystemPerformanceCheck())
	playgroundVideoRouter.Use(middleware.UserAuth())
	{
		playgroundVideoRouter.POST("", middleware.PinTaskPluginEndpoint(),
			middleware.TaskPluginEndpointOnly(middleware.ModelRequestRateLimit()),
			middleware.PrepareTaskPluginEndpoint(), middleware.Distribute(),
			middleware.PriorityQueue(),
			func(c *gin.Context) { controller.RelayTaskPluginEndpoint(c, controller.RelayTask) })
		playgroundVideoRouter.GET("/:task_id", middleware.Distribute(), controller.RelayTaskFetch)
	}
	relayV1Router := router.Group("/v1")
	relayV1Router.Use(middleware.RouteTag("relay"))
	relayV1Router.Use(middleware.SystemPerformanceCheck())
	// spec 343：野生猴子分流。
	//
	// 野生猴子（Wild Monkey）与主站共用 /v1 路径 —— 用户的 base_url 就是
	// 站点地址 + /v1，标准 OpenAI 客户端的所有相对路径请求（/models、
	// /chat/completions、/usage…）自然都落在正确位置。
	//
	// 分流只看一条：请求带的 key 是不是 wm- 前缀。是 → 野生猴子代理，
	// 不是 → 继续走下面的主站 TokenAuth。两条链路鉴权彻底隔离。
	relayV1Router.Use(middleware.WildMonkeyProxy())
	relayV1Router.Use(middleware.TokenAuth())
	{
		// Responses WebSocket route. Channel selection happens after the first
		// response.create event; each event runs the ordinary request limiter.
		relayV1Router.GET("/responses", controller.ResponsesWebSocket)
	}
	relayV1Router.Use(middleware.ModelRequestRateLimit())
	{
		// WebSocket 路由（统一到 Relay）
		wsRouter := relayV1Router.Group("")
		wsRouter.Use(middleware.Distribute())
		wsRouter.GET("/realtime", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIRealtime)
		})
	}
	{
		//http router
		httpRouter := relayV1Router.Group("")
		// spec 191：在途并发闸 + 优先级排队。高优先级分组（付费）额度更大、
		// 优先拿到空出的槽位；开关默认关闭，关闭时完全放行。
		httpRouter.Use(middleware.PriorityQueue())
		httpRouter.Use(middleware.Distribute())

		// claude related routes
		// Claude Code / Cline 等客户端会先调 count_tokens 估算上下文用量；
		// 缺失时它们会拿 404 并反复重试或直接放弃模型列表。
		// controller.CountClaudeTokens 已有实现与回归测试，这里正式启用。
		httpRouter.POST("/messages/count_tokens", controller.CountClaudeTokens)
		httpRouter.POST("/messages", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatClaude)
		})

		// chat related routes
		httpRouter.POST("/completions", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAI)
		})
		httpRouter.POST("/chat/completions", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAI)
		})

		// response related routes
		httpRouter.POST("/responses/compact", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIResponsesCompaction)
		})

		// alpha search related routes (Codex standalone web search)
		httpRouter.POST("/alpha/search", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIAlphaSearch)
		})

		// DeepSeek Search and Fetch API routes
		httpRouter.POST("/tools/search", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatDeepSeekTools)
		})
		httpRouter.POST("/tools/fetch", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatDeepSeekTools)
		})

		// image related routes. /images/generations and /images/edits are
		// host protocol endpoints (openai_image) registered by
		// SetTaskPluginProtocolRouter; unclaimed models fall back to Relay.
		httpRouter.POST("/edits", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIImage)
		})

		// embedding related routes
		httpRouter.POST("/embeddings", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatEmbedding)
		})

		// TTS 原生异步协议：直接复用上游号池的 /v1/tts/、轮询、流式与音色接口，
		// 同时走 New API 的 Token 鉴权、渠道选择、计费与统计。
		nativeTTSRouter := relayV1Router.Group("")
		nativeTTSRouter.POST("/tts", controller.TTSSpeechSubmit)
		nativeTTSRouter.POST("/tts/", controller.TTSSpeechSubmit)
		nativeTTSRouter.POST("/tts/stream", controller.TTSSpeechStream)
		nativeTTSRouter.POST("/tts/stream/", controller.TTSSpeechStream)
		nativeTTSRouter.GET("/speech/results", controller.TTSPoll)
		nativeTTSRouter.GET("/speech/results/", controller.TTSPoll)
		nativeTTSRouter.GET("/voices", controller.TTSVoices)
		nativeTTSRouter.GET("/voices/", controller.TTSVoices)

		// spec 296：TTS Relay 全套扩展（STT/克隆/转换/翻译/字幕/模型清单），独立于 tts 主流程。
		nativeTTSRouter.POST("/tts/stt", controller.TTSAINativeStt)
		nativeTTSRouter.POST("/tts/stt/", controller.TTSAINativeStt)
		nativeTTSRouter.POST("/tts/voice-clone", controller.TTSAINativeVoiceClone)
		nativeTTSRouter.POST("/tts/voice-clone/", controller.TTSAINativeVoiceClone)
		nativeTTSRouter.POST("/tts/voice-convert", controller.TTSAINativeVoiceConvert)
		nativeTTSRouter.POST("/tts/voice-convert/", controller.TTSAINativeVoiceConvert)
		nativeTTSRouter.POST("/tts/translate", controller.TTSAINativeTranslate)
		nativeTTSRouter.POST("/tts/translate/", controller.TTSAINativeTranslate)
		nativeTTSRouter.GET("/tts/subtitles", controller.TTSAINativeSubtitles)
		nativeTTSRouter.GET("/tts/subtitles/", controller.TTSAINativeSubtitles)
		nativeTTSRouter.GET("/tts/models", controller.TTSAINativeModels)
		nativeTTSRouter.GET("/tts/models/", controller.TTSAINativeModels)

		// audio related routes
		httpRouter.POST("/audio/transcriptions", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIAudio)
		})
		httpRouter.POST("/audio/translations", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIAudio)
		})
		httpRouter.POST("/audio/speech", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAIAudio)
		})

		// rerank related routes
		httpRouter.POST("/rerank", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatRerank)
		})

		// gemini relay routes
		httpRouter.POST("/engines/:model/embeddings", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatGemini)
		})
		httpRouter.POST("/models/*path", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatGemini)
		})

		// other relay routes
		httpRouter.POST("/moderations", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatOpenAI)
		})

		// not implemented
		httpRouter.POST("/images/variations", controller.RelayNotImplemented)
		httpRouter.GET("/files", controller.RelayNotImplemented)
		httpRouter.POST("/files", controller.RelayNotImplemented)
		httpRouter.DELETE("/files/:id", controller.RelayNotImplemented)
		httpRouter.GET("/files/:id/content", controller.RelayNotImplemented)
		httpRouter.POST("/fine-tunes", controller.RelayNotImplemented)
		httpRouter.GET("/fine-tunes", controller.RelayNotImplemented)
		httpRouter.GET("/fine-tunes/:id", controller.RelayNotImplemented)
		httpRouter.POST("/fine-tunes/:id/cancel", controller.RelayNotImplemented)
		httpRouter.GET("/fine-tunes/:id/events", controller.RelayNotImplemented)
		httpRouter.DELETE("/models/:model", controller.RelayNotImplemented)
	}

	relayMjRouter := router.Group("/mj")
	relayMjRouter.Use(middleware.RouteTag("relay"))
	relayMjRouter.Use(middleware.SystemPerformanceCheck())
	registerMjRouterGroup(relayMjRouter)

	relayMjModeRouter := router.Group("/:mode/mj")
	relayMjModeRouter.Use(middleware.RouteTag("relay"))
	relayMjModeRouter.Use(middleware.SystemPerformanceCheck())
	registerMjRouterGroup(relayMjModeRouter)
	//relayMjRouter.Use()

	relayGeminiRouter := router.Group("/v1beta")
	// :countTokens is not implemented. Answer it like an unregistered route
	// before auth/channel selection instead of silently relaying it as
	// generateContent (#7283).
	relayGeminiRouter.Use(func(c *gin.Context) {
		if strings.HasSuffix(c.Request.URL.Path, ":countTokens") {
			controller.RelayNotFound(c)
			c.Abort()
		}
	})
	// Veo's :predictLongRunning goes to the plugin route that declares it (the
	// google plugin's POST /v1beta/models/:model) before this group's auth,
	// rate limit and channel selection; without one it stays with the relay.
	relayGeminiRouter.Use(func(c *gin.Context) {
		if strings.HasSuffix(c.Request.URL.Path, ":predictLongRunning") {
			defaultPluginDispatcher.dispatch(c)
		}
	})
	relayGeminiRouter.Use(middleware.RouteTag("relay"))
	relayGeminiRouter.Use(middleware.SystemPerformanceCheck())
	relayGeminiRouter.Use(middleware.TokenAuth())
	relayGeminiRouter.Use(middleware.ModelRequestRateLimit())
	relayGeminiRouter.Use(middleware.Distribute())
	{
		// Gemini API 路径格式: /v1beta/models/{model_name}:{action}
		relayGeminiRouter.POST("/models/*path", func(c *gin.Context) {
			controller.Relay(c, types.RelayFormatGemini)
		})
	}
}

func registerMjRouterGroup(relayMjRouter *gin.RouterGroup) {
	// spec 067 批次 E（#15）：原实现漏挂 TokenAuth → 任何人凭 mj id 即可读图。
	relayMjRouter.GET("/image/:id", middleware.TokenOrUserAuth(), relay.RelayMidjourneyImage)
	relayMjRouter.Use(middleware.TokenAuth(), middleware.Distribute())
	{
		relayMjRouter.POST("/submit/action", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/shorten", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/modal", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/imagine", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/change", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/simple-change", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/describe", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/blend", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/edits", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/video", controller.RelayMidjourney)
		//relayMjRouter.POST("/notify", controller.RelayMidjourney)
		relayMjRouter.GET("/task/:id/fetch", controller.RelayMidjourney)
		relayMjRouter.GET("/task/:id/image-seed", controller.RelayMidjourney)
		relayMjRouter.POST("/task/list-by-condition", controller.RelayMidjourney)
		relayMjRouter.POST("/insight-face/swap", controller.RelayMidjourney)
		relayMjRouter.POST("/submit/upload-discord-images", controller.RelayMidjourney)
	}
}
