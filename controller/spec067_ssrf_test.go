package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/service"
	"github.com/stretchr/testify/assert"
)

// spec 067 / MonkeyScan H2/H3：
//
// ratio_sync 的 `endpoint` 与 `upstreams[].base_url` 都来自请求参数，
// 修复后统一走 `service.ValidateSSRFProtectedFetchURL`。
// 这里直接断言这个策略的**实际拦截效果**：
//   - 私网 / 环回 / 链路本地（云元数据）必须被拒
//   - 正常公网地址必须放行（否则会误伤真实上游）
//
// 依赖默认配置 `EnableSSRFProtection=true` + `AllowPrivateIp=false`
// （见 setting/system_setting/fetch_setting.go）。
func TestSpec067SsrfPolicyBlocksPrivateAndMetadataTargets(t *testing.T) {
	blocked := []string{
		"http://127.0.0.1:6379/",         // 环回 + 本机 redis
		"http://127.0.0.1:8070/api",      // 环回 + zcode 池（正是 H7 那台）
		"http://169.254.169.254/latest/", // 云元数据
		"http://10.0.0.1/",               // 私网 A 类
		"http://192.168.1.1/",            // 私网 C 类
		"http://172.16.0.1/",             // 私网 B 类
		"http://[::1]/",                  // IPv6 环回
	}
	for _, u := range blocked {
		assert.Error(t, service.ValidateSSRFProtectedFetchURL(u),
			"必须拦截：%s", u)
	}

	// 公网地址不能误伤（用 IP 字面量避免测试环境 DNS 抖动）
	assert.NoError(t, service.ValidateSSRFProtectedFetchURL("https://1.1.1.1/v1/models"),
		"公网地址不应被拦截")
}
