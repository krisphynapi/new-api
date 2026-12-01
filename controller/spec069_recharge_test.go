package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/setting/console_setting"
)

// spec 069：新增的充值提醒配置必须有安全默认值（不改变既有行为）。
func TestRechargeNoticeDefaults(t *testing.T) {
	cs := console_setting.GetConsoleSetting()
	if cs.RechargeCountdownSeconds != 3 {
		t.Fatalf("default recharge countdown should be 3, got %d", cs.RechargeCountdownSeconds)
	}
	if !cs.RechargeNoticeEnabled {
		t.Fatalf("recharge notice should default to enabled")
	}
	if cs.RechargeNotice != "" {
		t.Fatalf("recharge notice body should default to empty, got %q", cs.RechargeNotice)
	}
	if got := console_setting.GetRechargeNotice(); got != cs.RechargeNotice {
		t.Fatalf("GetRechargeNotice mismatch: %q vs %q", got, cs.RechargeNotice)
	}
}
