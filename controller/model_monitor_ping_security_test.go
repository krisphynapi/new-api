package controller

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestMonitorPingNeverUsesCredentials 锁定一条安全不变量：
// 模型测活只能在进程内直连上游，不允许出现任何「读取令牌 / 走用户密钥 /
// 走平台域名 + Bearer」的代码路径。
//
// 背景：历史上有过内部测活令牌被外部盗用上千次的真实事故，后来测活改为
// 底层直连；这个测试防止有人日后又「顺手」改回用令牌中转。
func TestMonitorPingNeverUsesCredentials(t *testing.T) {
	source, err := os.ReadFile("model_monitor_ping.go")
	require.NoError(t, err)
	code := string(source)

	// 1) 不允许再出现测活专用令牌相关的 option key。
	for _, forbidden := range []string{
		"model_monitor_ping_token",
		"model_monitor_ping_tokens",
		"model_monitor_ping_allow_ips",
	} {
		assert.NotContains(t, code, forbidden,
			"测活不得依赖任何令牌 option；明文密钥落库正是之前事故的根因")
	}

	// 2) 不允许在测活路径里拼 Bearer 头（内网直连不带任何凭证）。
	assert.NotContains(t, code, `Header.Set("Authorization"`,
		"测活应走底层直连，不应携带任何 Authorization 头")
}

func TestMonitorPingSourceHasNoRemoteRelayPath(t *testing.T) {
	source, err := os.ReadFile("model_monitor_ping.go")
	require.NoError(t, err)
	code := string(source)

	// 通过自己域名做中转的旧路径已移除，避免密钥在公网链路上暴露。
	assert.NotContains(t, code, "pingNonChatViaRelay")
	assert.NotContains(t, code, "pingModelExternal")
}

// TestSourceTreeHasNoPingTokenFallback 防止在别的文件里藏一条退化的令牌路径。
func TestSourceTreeHasNoPingTokenFallback(t *testing.T) {
	entries, err := os.ReadDir(".")
	require.NoError(t, err)
	for _, entry := range entries {
		name := entry.Name()
		// 跳过本文件：它自身包含被禁字符串用于断言。
		if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_security_test.go") {
			continue
		}
		path := filepath.Join(".", entry.Name())
		raw, err := os.ReadFile(path)
		require.NoError(t, err)
		content := string(raw)
		if strings.Contains(content, "model_monitor_ping_token") {
			t.Fatalf("%s still references the legacy ping token option", path)
		}
	}
}
