package operation_setting

import (
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/setting/config"
)

type PaymentSetting struct {
	AmountOptions  []int           `json:"amount_options"`
	AmountDiscount map[int]float64 `json:"amount_discount"` // 充值金额对应的折扣，例如 100 元 0.9 表示 100 元充值享受 9 折优惠

	ComplianceConfirmed    bool   `json:"compliance_confirmed"`
	ComplianceTermsVersion string `json:"compliance_terms_version"`
	ComplianceConfirmedAt  int64  `json:"compliance_confirmed_at"`
	ComplianceConfirmedBy  int    `json:"compliance_confirmed_by"`
	ComplianceConfirmedIP  string `json:"compliance_confirmed_ip"`

	// 订单商品名称（spec 209）：支付平台上展示的商品名。
	// 充值支持 {amount} 占位符，订阅支持 {plan} 占位符；留空走旧默认。
	PayOrderName             string `json:"pay_order_name"`
	PayOrderNameSubscription string `json:"pay_order_name_subscription"`
}

const CurrentComplianceTermsVersion = "v1"

// 默认配置
var paymentSetting = PaymentSetting{
	AmountOptions:  []int{10, 20, 50, 100, 200, 500},
	AmountDiscount: map[int]float64{},
}

func init() {
	// 注册到全局配置管理器
	config.GlobalConfig.Register("payment_setting", &paymentSetting)
}

func GetPaymentSetting() *PaymentSetting {
	return &paymentSetting
}

func IsPaymentComplianceConfirmed() bool {
	return paymentSetting.ComplianceConfirmed &&
		paymentSetting.ComplianceTermsVersion == CurrentComplianceTermsVersion
}

// GetEpayOrderName 返回充值订单在支付平台上展示的商品名称。
// 留空保持旧行为 TUC<amount>；支持 {amount} 占位符替换为充值数额。
func GetEpayOrderName(amount int) string {
	name := strings.TrimSpace(paymentSetting.PayOrderName)
	if name == "" {
		return fmt.Sprintf("TUC%d", amount)
	}
	return strings.ReplaceAll(name, "{amount}", fmt.Sprintf("%d", amount))
}

// GetEpaySubscriptionOrderName 返回订阅订单在支付平台上展示的商品名称。
// 留空保持旧行为 SUB:<套餐名>；支持 {plan} 占位符替换为套餐标题。
func GetEpaySubscriptionOrderName(planTitle string) string {
	name := strings.TrimSpace(paymentSetting.PayOrderNameSubscription)
	if name == "" {
		return fmt.Sprintf("SUB:%s", planTitle)
	}
	return strings.ReplaceAll(name, "{plan}", planTitle)
}
