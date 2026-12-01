package service

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/require"
)

// risk_v2_test.go —— 纯内存评估器测试，不连库、不发请求。

func TestRiskV2DefaultsAllShadow(t *testing.T) {
	e := NewRiskV2Engine()
	for _, r := range e.Rules() {
		require.Equal(t, RuleShadow, r.Mode, "规则 %s 必须默认 shadow", r.ID)
		require.NotEqual(t, model.AccessDisable, r.MaxAction, "天花板不得为 disable")
	}
}

func TestRiskV2SharedExitDiscarded(t *testing.T) {
	for _, ip := range []string{"172.71.214.240", "104.22.20.60", "162.158.193.40", "127.0.0.1", "10.0.0.1"} {
		_, ok := NormalizeSignal(Signal{Kind: "same_ip", Value: ip, Weight: 3})
		require.False(t, ok, "共享出口 %s 必须剔除", ip)
	}
	_, ok := NormalizeSignal(Signal{Kind: "same_ip", Value: "222.76.147.252", Weight: 3})
	require.True(t, ok, "真实客户端 IP 应保留")
}

func TestRiskV2MinSignalsGate(t *testing.T) {
	e := NewRiskV2Engine()
	// 只给 1 个信号：不够门槛，不产 finding，也不产处置
	d, fs := e.Evaluate(16, []Signal{
		{Kind: "register_burst", Value: "1.2.3.4", Weight: 3},
	}, ProtectionProfile{})
	require.Empty(t, fs)
	require.True(t, d.Shadow)
	require.Equal(t, "allow", d.WouldHave)
}

func TestRiskV2EnoughSignalsStillShadowByDefault(t *testing.T) {
	e := NewRiskV2Engine()
	d, fs := e.Evaluate(16, []Signal{
		{Kind: "register_burst", Value: "1.2.3.4", Weight: 3},
		{Kind: "same_ip", Value: "1.2.3.4", Weight: 3},
		{Kind: "name_template", Value: "ks-", Weight: 3},
		{Kind: "invite_zero_spend", Value: "1.2.3.4", Weight: 3},
	}, ProtectionProfile{})
	require.NotEmpty(t, fs)
	require.True(t, d.Shadow, "默认规则下即使命中也只 shadow")
	require.NotEqual(t, model.AccessDisable, d.Decision.Action)
}

func TestRiskV2ProtectedUserNeverDisabled(t *testing.T) {
	e := NewRiskV2Engine()
	// 显式打开总闸 + 把一条规则 promote 到 enforce，模拟最激进配置
	e.SetMasterGate(true)
	require.True(t, e.SetRuleMode("v2.rapid_register", RuleEnforce))
	d, _ := e.Evaluate(16, []Signal{
		{Kind: "register_burst", Value: "1.2.3.4", Weight: 3},
		{Kind: "same_ip", Value: "1.2.3.4", Weight: 3},
		{Kind: "name_template", Value: "ks-", Weight: 3},
		{Kind: "invite_zero_spend", Value: "1.2.3.4", Weight: 3},
	}, ProtectionProfile{HasTopUp: true, HasEmail: true, RealSpend: true})
	require.NotEqual(t, model.AccessDisable, d.Decision.Action, "保护信号必须前置豁免 disable")
	require.Equal(t, model.AccessChallenge, d.Decision.Action)
}

func TestRiskV2PromoteOnlyExplicit(t *testing.T) {
	e := NewRiskV2Engine()
	require.False(t, e.SetRuleMode("no-such-rule", RuleEnforce))
	require.Equal(t, RuleShadow, e.Rules()[0].Mode)
	require.True(t, e.SetRuleMode("v2.rapid_register", RuleEnforce))
	require.Equal(t, RuleEnforce, e.Rules()[0].Mode)
}

// 注册采集点只产 same_ip / device / register_burst 三类信号，
// 规则门槛必须与采集能力对齐（之前 MinSignals=3+MinScore=60 让注册永不命中）。
func TestRiskV2RegistrationSignalsHitShadowRule(t *testing.T) {
	e := NewRiskV2Engine()
	signals := []Signal{
		{Kind: "same_ip", Value: "222.76.147.252", Weight: 2},
		{Kind: "register_burst", Value: "222.76.147.252", Weight: 2},
		{Kind: "device", Value: "Mozilla/5.0", Weight: 1},
	}
	d, findings := e.Evaluate(16, signals, ProtectionProfile{})
	require.NotEmpty(t, findings, "真实注册信号必须产出 finding")
	require.Equal(t, "v2.rapid_register", findings[0].RuleID)
	require.True(t, d.Shadow, "默认仍只观察")
}

// 无关 kind 不得凑数：白名单外信号不能把规则刷到门槛。
func TestRiskV2UnrelatedSignalsDoNotCount(t *testing.T) {
	e := NewRiskV2Engine()
	// 只有 register_burst 是规则接受的，另两个是无关噪声
	_, findings := e.Evaluate(16, []Signal{
		{Kind: "register_burst", Value: "1.2.3.4", Weight: 3},
		{Kind: "random_noise_a", Value: "x", Weight: 3},
		{Kind: "random_noise_b", Value: "y", Weight: 3},
	}, ProtectionProfile{})
	require.Empty(t, findings, "白名单外的信号不得计入门槛")
}

// CGNAT 100.64/10 必须作为共享出口剔除（net.IP.IsPrivate 不覆盖它）。
func TestRiskV2CGNATDiscarded(t *testing.T) {
	for _, ip := range []string{"100.64.0.1", "100.100.5.6", "100.127.255.254"} {
		_, ok := NormalizeSignal(Signal{Kind: "same_ip", Value: ip, Weight: 3})
		require.False(t, ok, "CGNAT %s 必须剔除", ip)
	}
}

// 一次 Evaluate 应收集全部命中规则的 findings，供假阳性评估（之前 break 只留 1 条）。
func TestRiskV2CollectsAllMatchedFindings(t *testing.T) {
	e := NewRiskV2Engine()
	_, findings := e.Evaluate(16, []Signal{
		{Kind: "register_burst", Value: "1.2.3.4", Weight: 3},
		{Kind: "same_ip", Value: "1.2.3.4", Weight: 3},
		{Kind: "invite_zero_spend", Value: "1.2.3.4", Weight: 3},
		{Kind: "name_template", Value: "ks-", Weight: 3},
	}, ProtectionProfile{})
	require.GreaterOrEqual(t, len(findings), 2, "同时命中多条规则时应全部记录")
	require.Len(t, e.ShadowReport(), len(findings))
}

func TestRiskV2DuplicateSignalsNotDoubleCounted(t *testing.T) {
	e := NewRiskV2Engine()
	d1, _ := e.Evaluate(16, []Signal{{Kind: "same_ip", Value: "1.2.3.4", Weight: 3},
		{Kind: "same_ip", Value: "1.2.3.4", Weight: 3}}, ProtectionProfile{})
	require.True(t, d1.Shadow)
	// 去重后只剩 1 个信号，达不到任何规则的门槛
	require.Equal(t, "allow", d1.WouldHave)
}

// 本轮修复的核心断链：总闸关闭时，即使规则被 promote 到 enforce，
// 也必须强制 shadow（旧代码里总闸只是个不生效的进程变量）。
func TestRiskV2MasterGateForcesShadowEvenWhenPromoted(t *testing.T) {
	e := NewRiskV2Engine()
	signals := []Signal{
		{Kind: "register_burst", Value: "1.2.3.4", Weight: 3},
		{Kind: "same_ip", Value: "1.2.3.4", Weight: 3},
		{Kind: "name_template", Value: "ks-", Weight: 3},
		{Kind: "invite_zero_spend", Value: "1.2.3.4", Weight: 3},
	}
	require.False(t, e.MasterGate(), "总闸默认关闭")
	require.True(t, e.SetRuleMode("v2.rapid_register", RuleEnforce))

	closed, _ := e.Evaluate(16, signals, ProtectionProfile{})
	require.True(t, closed.Shadow, "总闸关闭时一律 shadow")
	require.Equal(t, model.AccessShadow, closed.Decision.Action)

	e.SetMasterGate(true)
	opened, _ := e.Evaluate(16, signals, ProtectionProfile{})
	require.False(t, opened.Shadow, "总闸打开 + 规则 enforce 才真正生效")
	require.Equal(t, model.AccessChallenge, opened.Decision.Action, "天花板仍是 challenge")

	e.SetMasterGate(false)
	again, _ := e.Evaluate(16, signals, ProtectionProfile{})
	require.True(t, again.Shadow, "关回去立即恢复强制 shadow")
}

// 本轮修复的第二条断链：令牌名簇必须能转成 Signal 并真的命中
// v2.token_name_cluster 规则（旧代码 MinSignals=3 会把单 kind 簇挡死）。
func TestRiskV2TokenNameClusterSignalHitsRule(t *testing.T) {
	e := NewRiskV2Engine()
	clusters := []TokenNameTemplate{
		{Kind: PatternSeparatedPrefix, Pattern: "t_*", Count: 25, Users: 12},
	}
	signals := TokenClustersToSignals(clusters)
	_, findings := e.Evaluate(16, signals, ProtectionProfile{})
	require.Len(t, findings, 1)
	require.Equal(t, "v2.token_name_cluster", findings[0].RuleID)
	require.Equal(t, "shadow", string(e.Rules()[4].Mode), "默认仍是 shadow，只观察")
}
