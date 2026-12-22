package authz

import "strings"

// SettingsAccess describes both the section and non-delegable restrictions.
// ExtraPermission preserves high-risk grants independently of section grants.
type SettingsAccess struct {
	Permission      Permission
	RootOnly        bool
	ExtraPermission Permission
}

// Only explicitly listed keys are delegable. A new field in a known prefix
// must be reviewed before an ordinary administrator can access it.
var settingsOptionResources = map[string]string{}

func init() {
	for resource, keys := range map[string]string{
		ResourceSettingsSite:       `SystemName Logo Footer About HomePageContent Notice ServerAddress TaskPublicAddress general_setting.docs_link legal.user_agreement legal.privacy_policy HeaderNavModules SidebarModulesAdmin sidebar_structure sidebar_structure_system`,
		ResourceSettingsContent:    `console_setting.api_info console_setting.announcements console_setting.faq console_setting.uptime_kuma_groups console_setting.api_info_enabled console_setting.announcements_enabled console_setting.faq_enabled console_setting.uptime_kuma_enabled console_setting.recharge_notice console_setting.recharge_notice_enabled console_setting.recharge_countdown_seconds console_setting.rankings_models_enabled console_setting.rankings_vendors_enabled console_setting.rankings_pulse_enabled console_setting.rankings_hot_users_enabled console_setting.rankings_sponsors_enabled DataExportEnabled DataExportDefaultTime DataExportInterval Chats DrawingEnabled MjNotifyEnabled MjAccountFilterEnabled MjForwardUrlEnabled MjModeClearEnabled MjActionCheckSuccessEnabled referral_declaration`,
		ResourceSettingsPolicy:     `RetryTimes AutomaticRetryStatusCodes AutomaticDisableStatusCodes AutomaticDisableKeywords AutomaticDisableChannelEnabled AutomaticEnableChannelEnabled ChannelDisableThreshold monitor_setting.auto_test_channel_enabled monitor_setting.auto_test_channel_minutes monitor_setting.channel_test_concurrency monitor_setting.channel_test_mode channel_affinity_setting.enabled channel_affinity_setting.session_mode channel_affinity_setting.switch_on_success channel_affinity_setting.keep_on_channel_disabled channel_affinity_setting.max_entries channel_affinity_setting.default_ttl_seconds channel_affinity_setting.rules loadbalance_setting.by_group loadbalance_setting.smart_top_n loadbalance_setting.smart_explore_percent loadbalance_setting.smart_fail_cooldown_seconds loadbalance_setting.smart_min_samples loadbalance_setting.smart_load_penalty loadbalance_setting.smart_latency_half_life_minutes auto_model_setting.enabled auto_model_setting.pool group_routing_setting.by_group`,
		ResourceSettingsSupport:    `ticket_setting.enabled ticket_setting.base_url ticket_setting.api_key ticket_setting.api_key_configured ticket_setting.model ticket_setting.system_prompt ticket_setting.knowledge_top_k ticket_setting.auto_reply_enabled ticket_setting.timeout_seconds ticket_setting.temperature ticket_setting.max_tokens`,
		ResourceSettingsModels:     `global.pass_through_request_enabled global.thinking_model_blacklist global.chat_completions_to_responses_policy global.user_agent_pool_enabled global.user_agent_pool general_setting.ping_interval_enabled general_setting.ping_interval_seconds gemini.safety_settings gemini.version_settings gemini.supported_imagine_models gemini.thinking_adapter_enabled gemini.thinking_adapter_budget_tokens_percentage gemini.function_call_thought_signature_enabled gemini.remove_function_response_id_enabled claude.model_headers_settings claude.default_max_tokens claude.thinking_adapter_enabled claude.thinking_adapter_budget_tokens_percentage grok.violation_deduction_enabled grok.violation_deduction_amount model_deployment.ionet.api_key model_deployment.ionet.enabled empty_output_refund_setting.enabled empty_output_refund_setting.groups model_monitor_config group_ratio_setting.monitor_excluded_groups model_square_setting.sort_mode model_square_setting.sort_metric model_square_setting.sort_days model_square_setting.sort_models`,
		ResourceSettingsBilling:    `CompletionRatioMeta TopUpLink quota_setting.enable_free_model_pre_consume quota_setting.trust_quota_usd quota_setting.pre_consume_multiplier QuotaPerUnit USDExchangeRate general_setting.quota_display_type general_setting.custom_currency_symbol general_setting.custom_currency_exchange_rate DisplayInCurrencyEnabled DisplayTokenStatEnabled ModelPrice ModelRatio CacheRatio CreateCacheRatio CompletionRatio ImageRatio AudioRatio AudioCompletionRatio ExposeRatioEnabled billing_setting.billing_mode billing_setting.billing_expr billing_setting.plugin_billing_expr tool_price_setting.prices TopupGroupRatio GroupRatio UserUsableGroups GroupGroupRatio AutoGroups MaxTokenAutoGroups DefaultUseAutoGroup group_ratio_setting.group_special_usable_group group_ratio_setting.group_media_tags group_ratio_setting.group_categories declaration_setting.overseas_groups declaration_setting.enabled refund_setting.enabled refund_setting.ratio_basis_points refund_setting.deadline_days refund_setting.notice refund_setting.allow_manual_topups`,
		ResourceSettingsOperations: `DefaultCollapseSidebar DemoSiteEnabled SelfUseModeEnabled LogConsumeEnabled IgnoreResponseModelMismatch log_setting.user_export_enabled log_setting.max_range_days system_task_setting.retention_days performance_setting.disk_cache_enabled performance_setting.disk_cache_threshold_mb performance_setting.disk_cache_max_size_mb performance_setting.disk_cache_path performance_setting.monitor_enabled performance_setting.monitor_cpu_threshold performance_setting.monitor_memory_threshold performance_setting.monitor_disk_threshold perf_metrics_setting.enabled perf_metrics_setting.flush_interval perf_metrics_setting.bucket_time perf_metrics_setting.retention_days perf_metrics_setting.exclude_image_models model_monitor_ping_interval model_monitor_ping_group`,
		ResourceSettingsAuth:       `PasswordLoginEnabled PasswordRegisterEnabled EmailVerificationEnabled RegisterEnabled EmailDomainRestrictionEnabled EmailAliasRestrictionEnabled EmailDomainWhitelist RegisterEmailWhitelist DisposableEmailEnabled DisposableEmailDomains TurnstileCheckEnabled TurnstileSiteKey TurnstileSecretKey RegisterOAuthRequired RegisterOAuthRequiredSince QuotaForNewUser QuotaForInviter QuotaForInvitee InviteeRewardTiers InviterRewardTiers InviteRewardEnabled ReferralRebateEnabled ReferralRebatePercent ReferralRebateMaxPerOrder ReferralRebateMonthlyCap GitHubOAuthEnabled GitHubClientId GitHubClientSecret TelegramOAuthEnabled TelegramBotToken TelegramBotName LinuxDOOAuthEnabled LinuxDOClientId LinuxDOClientSecret LinuxDOMinimumTrustLevel WeChatAuthEnabled WeChatServerAddress WeChatServerToken WeChatAccountQRCodeImageURL`,
		ResourceSettingsSecurity:   `ModelRequestRateLimitEnabled ModelRequestRateLimitCount ModelRequestRateLimitSuccessCount ModelRequestRateLimitDurationMinutes ModelRequestRateLimitGroup token_setting.max_user_tokens`,
	} {
		for key := range strings.FieldsSeq(keys) {
			settingsOptionResources[key] = resource
		}
	}
}

func isSettingsEconomicOption(key string) bool {
	if strings.HasPrefix(key, "grok.violation_deduction_") || strings.HasPrefix(key, "empty_output_refund_setting.") || strings.HasPrefix(key, "billing_setting.") || strings.HasPrefix(key, "tool_price_setting.") || strings.HasPrefix(key, "ratio_config.") || strings.HasPrefix(key, "payment_setting.") || strings.HasPrefix(key, "quota_setting.") {
		return true
	}
	switch key {
	case "ModelPrice", "ModelRatio", "CompletionRatio", "CacheRatio", "CreateCacheRatio", "ImageRatio", "AudioRatio", "AudioCompletionRatio", "GroupRatio", "GroupGroupRatio", "TopupGroupRatio", "QuotaPerUnit", "QuotaForNewUser", "QuotaForInviter", "QuotaForInvitee", "CheckinQuota", "PaymentPrices", "PriceAmount", "USDExchangeRate", "UserUsableGroups", "AutoGroups", "MaxTokenAutoGroups", "DefaultUseAutoGroup", "group_ratio_setting.group_special_usable_group", "checkin_setting.enabled", "checkin_setting.qq_only", "checkin_setting.min_quota", "checkin_setting.max_quota":
		return true
	}
	return false
}

// SettingsOptionAccess maps option keys to their authorization boundary. Unknown
// keys stay root-only; the old option:write grant is never a fallback.
func SettingsOptionAccess(key, action string) SettingsAccess {
	resource, known := settingsOptionResources[key]
	rootOnly := !known
	if !known {
		switch {
		case strings.HasPrefix(key, "passkey."), strings.HasPrefix(key, "discord."), strings.HasPrefix(key, "oidc."), strings.HasPrefix(key, "telegram."), strings.HasPrefix(key, "checkin_setting."):
			resource = ResourceSettingsAuth
		case strings.HasPrefix(key, "fetch_setting."):
			resource = ResourceSettingsSecurity
		case strings.HasPrefix(key, "payment_setting."), strings.HasPrefix(key, "Pay"), strings.HasPrefix(key, "Epay"), strings.HasPrefix(key, "Stripe"), strings.HasPrefix(key, "Creem"), strings.HasPrefix(key, "Waffo"), key == "Price", key == "MinTopUp", key == "CustomCallbackAddress", strings.HasPrefix(key, "sponsor"), strings.HasPrefix(key, "refund_setting."):
			resource = ResourceSettingsBilling
		case strings.HasPrefix(key, "SMTP"), strings.HasPrefix(key, "Resend"), strings.HasPrefix(key, "email_template."), strings.HasPrefix(key, "Worker"), key == "EmailProvider", key == "EmailAccountPool", key == "QuotaRemindEnabled", key == "QuotaRemindThreshold":
			resource = ResourceSettingsOperations
		}
	}
	sensitiveBillingKey := strings.HasPrefix(key, "payment_setting.") || strings.HasPrefix(key, "Pay") || strings.HasPrefix(key, "Epay") || strings.HasPrefix(key, "Stripe") || strings.HasPrefix(key, "Creem") || strings.HasPrefix(key, "Waffo") || key == "Price" || key == "MinTopUp" || key == "CustomCallbackAddress" || strings.HasPrefix(key, "sponsor") || strings.HasPrefix(key, "refund_setting.")
	sensitiveOperationsKey := strings.HasPrefix(key, "SMTP") || strings.HasPrefix(key, "Resend") || strings.HasPrefix(key, "email_template.") || strings.HasPrefix(key, "Worker") || key == "EmailProvider" || key == "EmailAccountPool" || strings.HasPrefix(key, "QuotaRemind")
	if resource == ResourceSettingsAuth || resource == ResourceSettingsSecurity || sensitiveBillingKey || sensitiveOperationsKey {
		rootOnly = true
	}
	if action == ActionWrite && (key == "ServerAddress" || key == "TaskPublicAddress") {
		rootOnly = true
	}
	access := SettingsAccess{Permission: Permission{resource, action}, RootOnly: rootOnly}
	if action == ActionWrite {
		// Money-affecting settings retain the independent pricing grant.
		if isSettingsEconomicOption(key) {
			access.ExtraPermission = OptionPricingWrite
		}
		if strings.HasPrefix(key, "payment_setting.compliance_") {
			access.ExtraPermission = OptionComplianceWrite
		}
	}
	return access
}

// SettingsRouteAccess maps dedicated settings routes to the same section rules
// used by the generic options API. An unlisted route fails closed.
func SettingsRouteAccess(method, path string) SettingsAccess {
	action := ActionWrite
	if method == "GET" {
		action = ActionRead
	}
	access := SettingsAccess{RootOnly: true}
	resource := ""
	switch {
	case path == "/api/model-monitor/config":
		resource = ResourceSettingsModels
		access.RootOnly = false
	case path == "/api/option/referral_declaration", path == "/api/option/announcement-image":
		resource = ResourceSettingsContent
		access.RootOnly = false
	case path == "/api/option/request_policy", path == "/api/option/channel_affinity_cache":
		resource = ResourceSettingsPolicy
		access.RootOnly = false
	case path == "/api/option/groups", path == "/api/option/model_pricing", strings.HasPrefix(path, "/api/option/model_pricing/"), path == "/api/option/rest_model_ratio", strings.HasPrefix(path, "/api/ratio_sync/"):
		resource = ResourceSettingsBilling
		access.RootOnly = false
		if action == ActionWrite {
			access.ExtraPermission = OptionPricingWrite
		}
	case path == "/api/option/passkey/domains", strings.HasPrefix(path, "/api/custom-oauth-provider"):
		resource = ResourceSettingsAuth
	case path == "/api/option/email-pool", strings.HasPrefix(path, "/api/option/email_test/"):
		resource = ResourceSettingsOperations
	case path == "/api/option/payment_compliance", strings.HasPrefix(path, "/api/option/waffo-pancake/"):
		resource = ResourceSettingsBilling
		access.RootOnly = true
		if action == ActionWrite {
			access.ExtraPermission = OptionComplianceWrite
		}
	}
	access.Permission = Permission{resource, action}
	return access
}
