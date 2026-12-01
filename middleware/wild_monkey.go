package middleware

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// WildMonkeyKeyPrefix 是野生猴子调用密钥的前缀。
//
// 与主站令牌（sk- 前缀）靠前缀区分，两者互不通用。
const WildMonkeyKeyPrefix = "wm-"

// WildMonkeyProxy 分流中间件。
//
// 野生猴子是**完全独立的业务线**：用户自配上游，本站只做透明转发 +
// 按上下行字节计费。野生猴子的调用密钥（wm- 前缀）与主站令牌（sk- 前缀）
// 在鉴权层面必须彻底隔离 —— 野生猴子的密钥不应该能当主站令牌用，反之亦然。
//
// 为什么要挂在主站 /v1 路径下（而不是像之前那样套一层 /api/wild-monkey/v1）：
//
//  1. 任何 OpenAI 兼容客户端的 base_url 就是「站点地址 + /v1」。如果另开一
//     条路径，用户必须改客户端配置去拼一个非标准路径；而且不少客户端会
//     拿 base_url 去请求 /models、/usage、/dashboard/billing/* 这些**相对
//     路径**，套一层前缀会让这些请求全部 404 —— 之前就是这么翻车的。
//  2. 挂在 /v1 下，用户填 `https://api.krisphyn.cc/v1` 即可，所有相对路径
//     请求自然正确。
//
// 分流依据只有一条：请求里带的 key 是不是 wm- 前缀。是 → 野生猴子；
// 不是 → 走原来的主站 TokenAuth。这条边界是清晰的、可测试的。
func WildMonkeyProxy() func(c *gin.Context) {
	return func(c *gin.Context) {
		// 只处理确实带了野生猴子 key 的请求；其余一律放行给主站链路。
		if !hasWildMonkeyKey(c) {
			c.Next()
			return
		}
		wildMonkeyHandler(c)
		// 必须 Abort：野生猴子已经完整处理了这个请求（含写出响应），
		// 不能让后面的主站 handler 再跑一遍。
		c.Abort()
	}
}

// wildMonkeyHandler 实际处理野生猴子请求的函数。
//
// 由 controller 包在 init 时注入 —— middleware 不能直接 import controller
// （controller 已经 import middleware，会形成循环依赖）。
var wildMonkeyHandler = func(c *gin.Context) {
	c.JSON(http.StatusNotImplemented, gin.H{
		"success": false,
		"message": "野生猴子代理未注册",
	})
}

// RegisterWildMonkeyHandler 注册野生猴子代理的处理函数。
func RegisterWildMonkeyHandler(handler func(c *gin.Context)) {
	if handler != nil {
		wildMonkeyHandler = handler
	}
}

// hasWildMonkeyKey 判断当前请求是否携带野生猴子调用密钥。
//
// 覆盖三种常见传法：Authorization: Bearer wm-xxx、?key=wm-xxx、
// x-api-key: wm-xxx（Anthropic 风格客户端）。
func hasWildMonkeyKey(c *gin.Context) bool {
	for _, candidate := range wildMonkeyKeyCandidates(c) {
		if strings.HasPrefix(candidate, WildMonkeyKeyPrefix) {
			return true
		}
	}
	return false
}

// wildMonkeyKeyCandidates 收集请求里所有可能承载调用密钥的位置。
func wildMonkeyKeyCandidates(c *gin.Context) []string {
	candidates := make([]string, 0, 5)

	if auth := c.GetHeader("Authorization"); auth != "" {
		key := strings.TrimSpace(auth)
		if len(key) > 7 && strings.EqualFold(key[:7], "Bearer ") {
			key = strings.TrimSpace(key[7:])
		}
		candidates = append(candidates, key)
	}
	candidates = append(candidates,
		strings.TrimSpace(c.GetHeader("x-api-key")),
		strings.TrimSpace(c.GetHeader("api-key")),
		strings.TrimSpace(c.GetHeader("x-goog-api-key")),
		strings.TrimSpace(c.Query("key")),
	)
	return candidates
}

// IsWildMonkeyAccessKey 判断一个字符串是否是野生猴子的调用密钥。
func IsWildMonkeyAccessKey(key string) bool {
	return strings.HasPrefix(strings.TrimSpace(key), WildMonkeyKeyPrefix)
}
