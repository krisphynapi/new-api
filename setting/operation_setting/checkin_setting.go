package operation_setting

import "github.com/QuantumNous/new-api/setting/config"

// CheckinSetting 签到功能配置
type CheckinSetting struct {
	Enabled  bool `json:"enabled"`   // 是否启用签到功能
	MinQuota int  `json:"min_quota"` // 签到最小额度奖励
	MaxQuota int  `json:"max_quota"` // 签到最大额度奖励
	// ExpireHours 签到奖励保质期（小时）；0 表示永不过期（spec 329）。
	// 奖励按「发放时刻 + ExpireHours」独立到期，过期只回收该批未用完的部分。
	ExpireHours int `json:"expire_hours"`
	// QQOnly 为 true 时，网页签到入口关闭，只能通过已鉴权的 QQ 机器人签到。
	// 签到记录与奖励逻辑不变，仅限制入口。
	QQOnly bool `json:"qq_only"`
	// QQGroupUrl 是 QQ-only 模式下网页卡片跳转的 QQ 群链接；后台可改。
	QQGroupUrl string `json:"qq_group_url"`
	// WebEnabled 控制网页签到入口；旧配置 QQOnly=true 时仍强制关闭网页入口。
	WebEnabled bool `json:"web_enabled"`
	// QQBotEnabled / TelegramBotEnabled 分别控制对应机器人渠道是否可代为签到。
	QQBotEnabled       bool `json:"qq_bot_enabled"`
	TelegramBotEnabled bool `json:"telegram_bot_enabled"`
	// WebRequireBinding 为 true 时，网页签到要求账号已绑定 QQ 或 Telegram 任一渠道。
	WebRequireBinding bool `json:"web_require_binding"`
}

// 默认配置
var checkinSetting = CheckinSetting{
	Enabled:            false, // 默认关闭
	MinQuota:           1000,  // 默认最小额度 1000 (约 0.002 USD)
	MaxQuota:           10000, // 默认最大额度 10000 (约 0.02 USD)
	ExpireHours:        0,     // 默认永不过期，由站长按需开启
	QQOnly:             false, // 默认同时允许网页与 QQ 机器人签到
	QQGroupUrl:         "https://qun.qq.com/universal-share/share?ac=1&authKey=Ao8Phk7oLcGjE%2FfAP83qkQTxqshVD4DFRXA%2FWJH5gugkcY8zc6nMyKrkcV4Fe5%2Fn&busi_data=eyJncm91cENvZGUiOiIxMTI2OTQ5MjcxIiwidG9rZW4iOiIzcEVYa3hueTlCMmdjek5za3NsQ1duUTJKL0dGVkZGNXdQT2cyb3pVeEs4K2VzTW5oVkRoODJHUGg1RUJrOU5CIiwidWluIjoiMzE5NDQyODk0OCJ9&data=_0Y7p128obyKx7-O1PbpeaeXTM64uRs4TWRtOCg1QMTBYMZYujsQ6HUT2Day6XnFXSV-2VeJnJI5lB3Cu1uM_g&svctype=4&tempid=h5_group_info",
	WebEnabled:         true,
	QQBotEnabled:       true,
	TelegramBotEnabled: true,
	WebRequireBinding:  false,
}

func init() {
	// 注册到全局配置管理器
	config.GlobalConfig.Register("checkin_setting", &checkinSetting)
}

// GetCheckinSetting 获取签到配置
func GetCheckinSetting() *CheckinSetting {
	return &checkinSetting
}

// IsCheckinEnabled 是否启用签到功能
func IsCheckinEnabled() bool {
	return checkinSetting.Enabled
}

// IsCheckinQQOnly 是否只允许 QQ 机器人签到（网页入口需关闭）。
func IsCheckinQQOnly() bool {
	return checkinSetting.Enabled && checkinSetting.QQOnly
}

// IsCheckinWebEnabled 网页签到入口是否可用（旧 qq_only=true 仍强制关闭网页）。
func IsCheckinWebEnabled() bool {
	return checkinSetting.Enabled && checkinSetting.WebEnabled && !checkinSetting.QQOnly
}

// IsCheckinQQBotEnabled QQ 机器人是否可代为签到。
func IsCheckinQQBotEnabled() bool {
	return checkinSetting.Enabled && (checkinSetting.QQOnly || checkinSetting.QQBotEnabled)
}

// IsCheckinTelegramBotEnabled Telegram 机器人是否可代为签到。
func IsCheckinTelegramBotEnabled() bool {
	return checkinSetting.Enabled && !checkinSetting.QQOnly && checkinSetting.TelegramBotEnabled
}

// GetWebCheckinDisabledMessage 返回网页签到入口关闭时的提示。
func GetWebCheckinDisabledMessage() string {
	if checkinSetting.QQOnly {
		return "当前仅允许通过 QQ 机器人签到，请在 QQ 群发送 /签到"
	}
	return "网页签到已关闭，请使用机器人签到"
}

// GetCheckinQQGroupUrl 返回 QQ-only 模式跳转链接；空字符串时用内置兜底。
func GetCheckinQQGroupUrl() string {
	if checkinSetting.QQGroupUrl != "" {
		return checkinSetting.QQGroupUrl
	}
	return "https://qun.qq.com/universal-share/share?ac=1&authKey=Ao8Phk7oLcGjE%2FfAP83qkQTxqshVD4DFRXA%2FWJH5gugkcY8zc6nMyKrkcV4Fe5%2Fn&busi_data=eyJncm91cENvZGUiOiIxMTI2OTQ5MjcxIiwidG9rZW4iOiIzcEVYa3hueTlCMmdjek5za3NsQ1duUTJKL0dGVkZGNXdQT2cyb3pVeEs4K2VzTW5oVkRoODJHUGg1RUJrOU5CIiwidWluIjoiMzE5NDQyODk0OCJ9&data=_0Y7p128obyKx7-O1PbpeaeXTM64uRs4TWRtOCg1QMTBYMZYujsQ6HUT2Day6XnFXSV-2VeJnJI5lB3Cu1uM_g&svctype=4&tempid=h5_group_info"
}

// GetCheckinExpireHours 签到奖励保质期（小时），0 表示永不过期。
func GetCheckinExpireHours() int {
	if checkinSetting.ExpireHours <= 0 {
		return 0
	}
	return checkinSetting.ExpireHours
}

// GetCheckinQuotaRange 获取签到额度范围
func GetCheckinQuotaRange() (min, max int) {
	return checkinSetting.MinQuota, checkinSetting.MaxQuota
}
