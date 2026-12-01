package operation_setting

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestGetEpayOrderNameDefaultsToLegacyFormat(t *testing.T) {
	paymentSetting.PayOrderName = ""
	assert.Equal(t, "TUC5", GetEpayOrderName(5))
}

func TestGetEpayOrderNameCustomReplacesAmount(t *testing.T) {
	paymentSetting.PayOrderName = "Krisphyn API 额度充值 {amount} 元"
	assert.Equal(
		t,
		"Krisphyn API 额度充值 20 元",
		GetEpayOrderName(20),
	)
	paymentSetting.PayOrderName = ""
}

func TestGetEpaySubscriptionOrderNameDefaultsToLegacyFormat(t *testing.T) {
	paymentSetting.PayOrderNameSubscription = ""
	assert.Equal(t, "SUB:基础包", GetEpaySubscriptionOrderName("基础包"))
}

func TestGetEpaySubscriptionOrderNameCustomReplacesPlan(t *testing.T) {
	paymentSetting.PayOrderNameSubscription = "{plan} 订阅"
	assert.Equal(t, "基础包 订阅", GetEpaySubscriptionOrderName("基础包"))
	paymentSetting.PayOrderNameSubscription = ""
}
