package controller

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/gin-gonic/gin"
)

func TestStatus(c *gin.Context) {
	err := model.PingDB()
	if err != nil {
		writeAccountStatusError(c, http.StatusServiceUnavailable, "Database connection failed")
		return
	}
	// 获取HTTP统计信息
	httpStats := middleware.GetStats()
	c.JSON(http.StatusOK, gin.H{
		"success":    true,
		"message":    "Server is running",
		"http_stats": httpStats,
	})
	return
}

// maskEmailWhitelistForPublic 把注册白名单里的「完整邮箱地址」降级成域名形式。
//
// 前端注册页确实要把白名单展示给用户（告诉对方哪些域名可以注册），所以这个字段
// 不能直接砍掉；但白名单里如果写了具体邮箱（如 admin@example.com），匿名访客就
// 能拿到完整地址，属于不必要的账号信息暴露。这里保留域名、去掉前缀，既维持注册
// 提示作用，又不把具体邮箱吐给任何人。
func maskEmailWhitelistForPublic(raw string) string {
	items := strings.Split(raw, ",")
	out := make([]string, 0, len(items))
	for _, item := range items {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		if at := strings.LastIndex(item, "@"); at >= 0 {
			// 完整地址 -> 只保留 @域名；纯域名（不含 @）走下面的分支原样输出。
			if domain := item[at:]; domain != "@" {
				out = append(out, domain)
			}
			continue
		}
		out = append(out, item)
	}
	return strings.Join(out, ",")
}

func GetStatus(c *gin.Context) {

	cs := console_setting.GetConsoleSetting()
	passkeySetting := system_setting.PasskeySettingsSnapshot()

	data := func() gin.H {
		// Snapshot every option needed for the response under the read lock, then
		// release it before JSON encoding so admin writes and periodic option sync
		// never wait on response serialization.
		common.OptionMapRWMutex.RLock()
		defer common.OptionMapRWMutex.RUnlock()

		legalSetting := system_setting.GetLegalSettings()

		data := gin.H{
			"version":                     common.Version,
			"start_time":                  common.StartTime,
			"email_verification":          common.EmailVerificationEnabled,
			"github_oauth":                common.GitHubOAuthEnabled,
			"github_client_id":            common.GitHubClientId,
			"discord_oauth":               system_setting.GetDiscordSettings().Enabled,
			"discord_client_id":           system_setting.GetDiscordSettings().ClientId,
			"linuxdo_oauth":               common.LinuxDOOAuthEnabled,
			"linuxdo_client_id":           common.LinuxDOClientId,
			"linuxdo_minimum_trust_level": common.LinuxDOMinimumTrustLevel,
			"telegram_oauth":              common.TelegramOAuthEnabled,
			"telegram_oauth_configured":   oauth.TelegramConfigurationError() == nil,
			"telegram_bot_name":           common.TelegramBotName,
			"theme":                       "default",
			"system_name":                 common.SystemName,
			"logo":                        common.Logo,
			"footer_html":                 common.Footer,
			"wechat_qrcode":               common.WeChatAccountQRCodeImageURL,
			"wechat_login":                common.WeChatAuthEnabled,
			"server_address":              system_setting.ServerAddress,
			"turnstile_check":             common.TurnstileCheckEnabled,
			"turnstile_site_key":          common.TurnstileSiteKey,
			"docs_link":                   operation_setting.GetGeneralSetting().DocsLink,
			"quota_per_unit":              common.QuotaPerUnit,
			// 兼容旧前端：保留 display_in_currency，同时提供新的 quota_display_type
			"display_in_currency":           operation_setting.IsCurrencyDisplay(),
			"quota_display_type":            operation_setting.GetQuotaDisplayType(),
			"custom_currency_symbol":        operation_setting.GetGeneralSetting().CustomCurrencySymbol,
			"custom_currency_exchange_rate": operation_setting.GetGeneralSetting().CustomCurrencyExchangeRate,
			// spec288：是否在日志里展示「响应模型不一致」警示（全局开关）
			"response_model_mismatch_warning": !common.IgnoreResponseModelMismatch,
			"enable_batch_update":             common.BatchUpdateEnabled,
			"enable_drawing":                  common.DrawingEnabled,
			"enable_task":                     common.TaskEnabled,
			"enable_data_export":              common.DataExportEnabled,
			"data_export_default_time":        common.DataExportDefaultTime,
			"default_collapse_sidebar":        common.DefaultCollapseSidebar,
			"mj_notify_enabled":               setting.MjNotifyEnabled,
			"chats":                           setting.Chats,
			"demo_site_enabled":               operation_setting.DemoSiteEnabled,
			"self_use_mode_enabled":           operation_setting.SelfUseModeEnabled,
			"register_enabled":                common.RegisterEnabled,
			"password_login_enabled":          common.PasswordLoginEnabled,
			"password_register_enabled":       common.PasswordRegisterEnabled,
			"default_use_auto_group":          setting.DefaultUseAutoGroup,
			// Krisphyn 注册三步：是否须绑 OAuth、邮箱白名单（供前端提醒跟随）
			"register_oauth_required":  common.RegisterOAuthRequired,
			"register_email_whitelist": maskEmailWhitelistForPublic(common.RegisterEmailWhitelist),
			"invitee_reward_tiers":     common.InviteeRewardTiers,
			"inviter_reward_tiers":     common.InviterRewardTiers,

			"password_login_encryption_enabled": common.PasswordLoginEncryptionEnabled,

			"usd_exchange_rate": operation_setting.USDExchangeRate,
			"price":             operation_setting.Price,
			"stripe_unit_price": setting.StripeUnitPrice,

			// 面板启用开关
			"api_info_enabled":      cs.ApiInfoEnabled,
			"uptime_kuma_enabled":   cs.UptimeKumaEnabled,
			"announcements_enabled": cs.AnnouncementsEnabled,
			"faq_enabled":           cs.FAQEnabled,

			// spec 069：钱包充值弹窗提醒（内容仅在启用时注入，避免空占位）
			"recharge_notice_enabled":    cs.RechargeNoticeEnabled,
			"recharge_countdown_seconds": cs.RechargeCountdownSeconds,

			// 模块管理配置
			"HeaderNavModules":    common.OptionMap["HeaderNavModules"],
			"SidebarModulesAdmin": common.OptionMap["SidebarModulesAdmin"],
			// spec 184：需「非中国大陆用户身份声明」的分组清单。
			// 前端据此在未声明时展示提醒（未声明用户调用这些分组会被后端硬拦截）。
			"declaration_groups": operation_setting.GetOverseasGroups(),
			// spec 182：侧边栏自定义结构（母项/子项/图标/顺序），公共可读，
			// 因为侧边栏对所有登录用户可见。
			"SidebarStructure": common.OptionMap[setting.SidebarStructureOptionKey],
			// spec 192：「系统设置」内层侧边栏结构，同样公共可读。
			"SidebarStructureSystem": common.OptionMap[setting.SidebarStructureSystemOptionKey],
			// spec 192：推荐声明按语言下发（普通用户也要读，不能走 root-only 的 option 接口）。
			// 这里已经在 OptionMap 读锁内，直接解析原文，避免递归加读锁。
			"ReferralDeclaration": setting.ParseReferralDeclaration(
				common.OptionMap[setting.ReferralDeclarationOptionKey],
			),

			"oidc_enabled":                 system_setting.GetOIDCSettings().Enabled,
			"oidc_client_id":               system_setting.GetOIDCSettings().ClientId,
			"oidc_authorization_endpoint":  system_setting.GetOIDCSettings().AuthorizationEndpoint,
			"oidc_display_name":            system_setting.GetOIDCSettings().GetEffectiveDisplayName(),
			"passkey_login":                passkeySetting.Enabled,
			"passkey_display_name":         passkeySetting.RPDisplayName,
			"passkey_rp_id":                passkeySetting.EffectiveRPID(),
			"passkey_rp_ids":               passkeySetting.RelyingPartyIDs(),
			"passkey_allow_insecure":       passkeySetting.AllowInsecureOrigin,
			"passkey_user_verification":    passkeySetting.UserVerification,
			"passkey_attachment":           passkeySetting.AttachmentPreference,
			"setup":                        constant.Setup,
			"user_agreement_enabled":       legalSetting.UserAgreement != "",
			"privacy_policy_enabled":       legalSetting.PrivacyPolicy != "",
			"checkin_enabled":              operation_setting.GetCheckinSetting().Enabled,
			"checkin_qq_only":              operation_setting.IsCheckinQQOnly(),
			"checkin_web_enabled":          operation_setting.IsCheckinWebEnabled(),
			"checkin_qq_bot_enabled":       operation_setting.IsCheckinQQBotEnabled(),
			"checkin_telegram_bot_enabled": operation_setting.IsCheckinTelegramBotEnabled(),
			"checkin_qq_group_url":         operation_setting.GetCheckinQQGroupUrl(),
			"log_export_enabled":           operation_setting.GetLogSetting().UserExportEnabled,
			"log_max_range_days":           operation_setting.GetLogSetting().MaxRangeDays,
			"quota_remind_enabled":         common.QuotaRemindEnabled,
			"quota_remind_threshold":       common.QuotaRemindThreshold,
		}

		// 根据启用状态注入可选内容
		if cs.ApiInfoEnabled {
			// spec 273：站点形态（公益站 / 商业站）与排行榜区块开关，前端据此渲染
			data["site_kind"] = system_setting.SiteKind
			data["ranking_boards"] = gin.H{
				"models":    cs.RankingsModelsEnabled,
				"vendors":   cs.RankingsVendorsEnabled,
				"pulse":     cs.RankingsPulseEnabled,
				"hot_users": cs.RankingsHotUsersEnabled,
				"sponsors":  cs.RankingsSponsorsEnabled,
			}
			data["api_info"] = console_setting.GetApiInfo()
		}
		if cs.AnnouncementsEnabled {
			data["announcements"] = console_setting.GetAnnouncements()
		}

		if cs.RechargeNoticeEnabled {
			data["recharge_notice"] = console_setting.GetRechargeNotice()
		}
		if cs.FAQEnabled {
			data["faq"] = console_setting.GetFAQ()
		}

		// Add enabled custom OAuth providers
		customProviders := oauth.GetEnabledCustomProviders()
		if len(customProviders) > 0 {
			type CustomOAuthInfo struct {
				Id                    int    `json:"id"`
				Name                  string `json:"name"`
				Slug                  string `json:"slug"`
				Icon                  string `json:"icon"`
				ClientId              string `json:"client_id"`
				AuthorizationEndpoint string `json:"authorization_endpoint"`
				Scopes                string `json:"scopes"`
			}
			providersInfo := make([]CustomOAuthInfo, 0, len(customProviders))
			for _, p := range customProviders {
				config := p.GetConfig()
				providersInfo = append(providersInfo, CustomOAuthInfo{
					Id:                    config.Id,
					Name:                  config.Name,
					Slug:                  config.Slug,
					Icon:                  config.Icon,
					ClientId:              config.ClientId,
					AuthorizationEndpoint: config.AuthorizationEndpoint,
					Scopes:                config.Scopes,
				})
			}
			data["custom_oauth_providers"] = providersInfo
		}

		return data
	}()

	body, err := common.Marshal(gin.H{
		"success": true,
		"message": "",
		"data":    data,
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}
	etag := common.ETagFor("api-status:v1", string(body))
	c.Header("ETag", etag)
	c.Header("Cache-Control", "no-cache")
	c.Header("Vary", "Accept-Encoding")
	if common.ETagMatches(c.GetHeader("If-None-Match"), etag) {
		c.Status(http.StatusNotModified)
		return
	}
	c.Data(http.StatusOK, "application/json; charset=utf-8", body)
	return
}

func GetNotice(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	notice := common.OptionMap["Notice"]
	common.OptionMapRWMutex.RUnlock()
	serveRevalidatedJSON(c, notice)
}

func GetAbout(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	about := common.OptionMap["About"]
	common.OptionMapRWMutex.RUnlock()
	serveRevalidatedJSON(c, about)
}

func GetUserAgreement(c *gin.Context) {
	serveRevalidatedJSON(c, system_setting.GetLegalSettings().UserAgreement)
}

func GetPrivacyPolicy(c *gin.Context) {
	serveRevalidatedJSON(c, system_setting.GetLegalSettings().PrivacyPolicy)
}

func GetMidjourney(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    common.OptionMap["Midjourney"],
	})
	return
}

func GetHomePageContent(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	homePageContent := common.OptionMap["HomePageContent"]
	common.OptionMapRWMutex.RUnlock()
	serveRevalidatedJSON(c, homePageContent)
}

func SendEmailVerification(c *gin.Context) {
	email, err := service.ValidateAccountEmail(c.Query("email"))
	if err != nil {
		writeSecurityOperationError(c, err)
		return
	}

	if model.IsEmailAlreadyTaken(email) {
		common.ApiErrorT(c, "Email address is already in use")
		return
	}
	code := common.GenerateVerificationCode(6)
	common.RegisterVerificationCodeWithKey(email, code, common.EmailVerificationPurpose)
	// 邮件模板可自定义（spec 037）：主题/正文从 email_template.verification_* 读取，
	// {{变量}} 由 RenderEmailTemplate 替换为真实值。管理员自定义时走模板发送，否则按请求语言使用默认多语言文案。
	tpl := operation_setting.GetEmailTemplateSetting()
	def := operation_setting.GetDefaultEmailTemplateSetting()
	if tpl.VerificationSubject != def.VerificationSubject || tpl.VerificationBody != def.VerificationBody {
		vars := map[string]string{
			"site_name":       common.SystemName,
			"email":           email,
			"code":            code,
			"expires_minutes": strconv.Itoa(common.VerificationValidMinutes),
			"time":            time.Now().Format("2006-01-02 15:04:05"),
		}
		err = common.SendTemplatedEmail(tpl.VerificationSubject, tpl.VerificationBody, email, vars)
	} else {
		// The address may not belong to an account yet, so the mail follows the
		// request language.
		systemName := map[string]any{"SystemName": common.SystemName}
		subject := i18n.T(c, i18n.MsgEmailVerificationSubject, systemName)
		content := fmt.Sprintf("<p>%s</p>"+
			"<p>%s</p>"+
			"<p>%s</p>",
			i18n.T(c, i18n.MsgEmailVerificationGreeting, systemName),
			i18n.T(c, i18n.MsgEmailVerificationCode, map[string]any{"Code": code}),
			i18n.T(c, i18n.MsgEmailVerificationValidity, map[string]any{"Minutes": common.VerificationValidMinutes}))
		err = common.SendEmail(subject, email, content)
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
	return
}

func SendPasswordResetEmail(c *gin.Context) {
	email := model.NormalizeEmail(c.Query("email"))
	if err := common.Validate.Var(email, "required,email"); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if user, err := model.GetUniqueUserByEmail(email); err == nil {
		storedEmail := model.NormalizeEmail(user.Email)
		if storedEmail != "" && storedEmail == email {
			code := common.GenerateVerificationCode(0)
			common.RegisterVerificationCodeWithKey(storedEmail, code, common.PasswordResetPurpose)
			link := fmt.Sprintf("%s/user/reset?email=%s&token=%s", system_setting.ServerAddress, url.QueryEscape(storedEmail), url.QueryEscape(code))
			recipient := strings.TrimSpace(user.Email)
			var sendErr error
			// 邮件模板可自定义（spec 037）：见 email_template.password_reset_*。
			tpl := operation_setting.GetEmailTemplateSetting()
			def := operation_setting.GetDefaultEmailTemplateSetting()
			if tpl.PasswordResetSubject != def.PasswordResetSubject || tpl.PasswordResetBody != def.PasswordResetBody {
				vars := map[string]string{
					"site_name":       common.SystemName,
					"email":           storedEmail,
					"code":            code,
					"link":            link,
					"expires_minutes": strconv.Itoa(common.VerificationValidMinutes),
					"time":            time.Now().Format("2006-01-02 15:04:05"),
				}
				sendErr = common.SendTemplatedEmail(tpl.PasswordResetSubject, tpl.PasswordResetBody, recipient, vars)
			} else {
				lang := user.GetSetting().Language
				if lang == "" {
					lang = i18n.StatedLang(c)
				}
				systemName := map[string]any{"SystemName": common.SystemName}
				linkParams := map[string]any{"Link": link}
				subject := i18n.Translate(lang, i18n.MsgEmailPasswordResetSubject, systemName)
				content := fmt.Sprintf("<p>%s</p>"+
					"<p>%s</p>"+
					"<p>%s </p>"+
					"<p>%s</p>",
					i18n.Translate(lang, i18n.MsgEmailPasswordResetGreeting, systemName),
					i18n.Translate(lang, i18n.MsgEmailPasswordResetLink, linkParams),
					i18n.Translate(lang, i18n.MsgEmailPasswordResetLinkFallback, linkParams),
					i18n.Translate(lang, i18n.MsgEmailPasswordResetValidity, map[string]any{"Minutes": common.VerificationValidMinutes}))
				// Keep the mailbox spelling on file for delivery, including legacy mixed-case local parts.
				sendErr = common.SendEmail(subject, recipient, content)
			}
			if sendErr != nil {
				// A newer delivery may already have replaced this code.
				common.ConsumeCodeWithKey(storedEmail, code, common.PasswordResetPurpose)
				logger.LogError(c.Request.Context(), common.LogText("failed to send password reset email to %s: %s", storedEmail, sendErr.Error()))
			}
		}
	} else if err != nil && !errors.Is(err, model.ErrEmailNotFound) {
		logger.LogWarn(c.Request.Context(), common.LogText("skip password reset email for %s: %s", email, err.Error()))
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

type PasswordResetRequest struct {
	Email string `json:"email"`
	Token string `json:"token"`
}

func ResetPassword(c *gin.Context) {
	var req PasswordResetRequest
	err := common.DecodeJson(c.Request.Body, &req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	req.Email = model.NormalizeEmail(req.Email)
	if req.Email == "" || req.Token == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if !common.ConsumeCodeWithKey(req.Email, req.Token, common.PasswordResetPurpose) {
		common.ApiErrorT(c, "Password reset link is invalid or has expired")
		return
	}
	password := common.GenerateVerificationCode(12)
	err = model.ResetUserPasswordByEmail(req.Email, password)
	if err != nil {
		if errors.Is(err, model.ErrEmailNotFound) || errors.Is(err, model.ErrEmailAmbiguous) {
			common.ApiErrorT(c, "Password reset link is invalid or has expired")
			return
		}
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    password,
	})
	return
}
