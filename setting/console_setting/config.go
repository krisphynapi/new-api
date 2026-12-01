package console_setting

import "github.com/QuantumNous/new-api/setting/config"

type ConsoleSetting struct {
	ApiInfo              string `json:"api_info"`              // 控制台 API 信息 (JSON 数组字符串)
	UptimeKumaGroups     string `json:"uptime_kuma_groups"`    // Uptime Kuma 分组配置 (JSON 数组字符串)
	Announcements        string `json:"announcements"`         // 系统公告 (JSON 数组字符串)
	FAQ                  string `json:"faq"`                   // 常见问题 (JSON 数组字符串)
	ApiInfoEnabled       bool   `json:"api_info_enabled"`      // 是否启用 API 信息面板
	UptimeKumaEnabled    bool   `json:"uptime_kuma_enabled"`   // 是否启用 Uptime Kuma 面板
	AnnouncementsEnabled bool   `json:"announcements_enabled"` // 是否启用系统公告面板
	FAQEnabled           bool   `json:"faq_enabled"`           // 是否启用常见问答面板

	// spec 273：排行榜页面各区块开关（赞助榜、用量榜等可单独关掉）
	RankingsModelsEnabled   bool `json:"rankings_models_enabled"`    // 模型榜
	RankingsVendorsEnabled  bool `json:"rankings_vendors_enabled"`   // 供应商榜
	RankingsPulseEnabled    bool `json:"rankings_pulse_enabled"`     // 涨跌榜
	RankingsHotUsersEnabled bool `json:"rankings_hot_users_enabled"` // 用量榜（热门用户）
	RankingsSponsorsEnabled bool `json:"rankings_sponsors_enabled"`  // 赞助榜

	// spec 069：充值弹窗提醒（在「控制台内容」里配置）
	RechargeNotice           string `json:"recharge_notice"`            // 充值弹窗提醒正文（纯文本，空则不显示）
	RechargeNoticeEnabled    bool   `json:"recharge_notice_enabled"`    // 是否在充值确认弹窗里显示提醒
	RechargeCountdownSeconds int    `json:"recharge_countdown_seconds"` // 充值确认倒计时秒数（0 = 不等待）
}

// 默认配置
var defaultConsoleSetting = ConsoleSetting{
	ApiInfo:              "",
	UptimeKumaGroups:     "",
	Announcements:        "",
	FAQ:                  "",
	ApiInfoEnabled:       true,
	UptimeKumaEnabled:    true,
	AnnouncementsEnabled: true,
	FAQEnabled:           true,

	RankingsModelsEnabled:   true,
	RankingsVendorsEnabled:  true,
	RankingsPulseEnabled:    true,
	RankingsHotUsersEnabled: true,
	RankingsSponsorsEnabled: true,

	RechargeNotice:           "",
	RechargeNoticeEnabled:    true,
	RechargeCountdownSeconds: 3,
}

// 全局实例
var consoleSetting = defaultConsoleSetting

func init() {
	// 注册到全局配置管理器，键名为 console_setting
	config.GlobalConfig.Register("console_setting", &consoleSetting)
}

// GetConsoleSetting 获取 ConsoleSetting 配置实例
func GetConsoleSetting() *ConsoleSetting {
	return &consoleSetting
}

// GetRechargeNotice 获取充值弹窗提醒正文（spec 069）
func GetRechargeNotice() string {
	return GetConsoleSetting().RechargeNotice
}
