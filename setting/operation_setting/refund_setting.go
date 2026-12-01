package operation_setting

import "github.com/QuantumNous/new-api/setting/config"

// RefundSetting 退款申请设置。仅用于用户提交申请时的资格判断；
// 审核通过不会触发任何自动退款或额度变更。
type RefundSetting struct {
	Enabled           bool   `json:"enabled"`
	RatioBasisPoints  int    `json:"ratio_basis_points"` // 8000 = 80%
	DeadlineDays      int    `json:"deadline_days"`
	Notice            string `json:"notice"`
	AllowManualTopUps bool   `json:"allow_manual_topups"`
}

var refundSetting = RefundSetting{
	Enabled:           false,
	RatioBasisPoints:  8000,
	DeadlineDays:      30,
	Notice:            "",
	AllowManualTopUps: false,
}

func init() {
	config.GlobalConfig.Register("refund_setting", &refundSetting)
}

func GetRefundSetting() *RefundSetting {
	return &refundSetting
}
