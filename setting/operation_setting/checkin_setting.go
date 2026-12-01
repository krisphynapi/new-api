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
}

// 默认配置
var checkinSetting = CheckinSetting{
	Enabled:     false, // 默认关闭
	MinQuota:    1000,  // 默认最小额度 1000 (约 0.002 USD)
	MaxQuota:    10000, // 默认最大额度 10000 (约 0.02 USD)
	ExpireHours: 0,     // 默认永不过期，由站长按需开启
	QQOnly:      false, // 默认同时允许网页与 QQ 机器人签到
	QQGroupUrl:  "https://qun.qq.com/universal-share/share?ac=1&authKey=Ao8Phk7oLcGjE%2FfAP83qkQTxqshVD4DFRXA%2FWJH5gugkcY8zc6nMyKrkcV4Fe5%2Fn&busi_data=eyJncm91cENvZGUiOiIxMTI2OTQ5MjcxIiwidG9rZW4iOiIzcEVYa3hueTlCMmdjek5za3NsQ1duUTJKL0dGVkZGNXdQT2cyb3pVeEs4K2VzTW5oVkRoODJHUGg1RUJrOU5CIiwidWluIjoiMzE5NDQyODk0OCJ9&data=_0Y7p128obyKx7-O1PbpeaeXTM64uRs4TWRtOCg1QMTBYMZYujsQ6HUT2Day6XnFXSV-2VeJnJI5lB3Cu1uM_g&svctype=4&tempid=h5_group_info",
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
