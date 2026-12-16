package middleware

import (
	"net/url"
	"os"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/system_setting"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
)

// corsAllowedOrigin 判断某个 Origin 是否允许跨域访问。
//
// 默认只放行「站点自身地址」（system_setting.ServerAddress）。本项目的面板与
// API 同域部署，浏览器根本不会发跨域请求，这条判断只是兜底；真正需要额外来源
// 时用 CORS_ALLOWED_ORIGINS（逗号分隔）显式声明，而不是放开成 *。
//
// 历史上这里是 AllowAllOrigins + AllowCredentials 的组合，gin-contrib/cors 在
// 该组合下会回显请求方 Origin 并带上 Allow-Credentials，等于任何站点都能带凭证
// 调用。本系统认证走 Authorization 头而不是 Cookie，所以没被利用，但这种配置
// 一旦将来引入 Cookie 会话就会立刻变成真实漏洞。
func corsAllowedOrigin(origin string) bool {
	origin = strings.TrimSpace(origin)
	if origin == "" {
		return false
	}
	if origin == "null" {
		// 沙箱 iframe / file:// 场景的 Origin，不属于可信来源。
		return false
	}
	requested, err := url.Parse(origin)
	if err != nil || requested.Host == "" {
		return false
	}

	candidates := []string{system_setting.ServerAddress}
	if extra := strings.TrimSpace(os.Getenv("CORS_ALLOWED_ORIGINS")); extra != "" {
		candidates = append(candidates, strings.Split(extra, ",")...)
	}

	for _, candidate := range candidates {
		candidate = strings.TrimSuffix(strings.TrimSpace(candidate), "/")
		if candidate == "" {
			continue
		}
		allowed, err := url.Parse(candidate)
		if err != nil || allowed.Host == "" {
			continue
		}
		if !strings.EqualFold(allowed.Host, requested.Host) {
			continue
		}
		// 配置里省略 scheme 时只比对 Host，避免 http/https 差异造成误拒。
		if allowed.Scheme == "" || strings.EqualFold(allowed.Scheme, requested.Scheme) {
			return true
		}
	}
	return false
}

func CORS() gin.HandlerFunc {
	config := cors.DefaultConfig()
	config.AllowAllOrigins = false
	config.AllowCredentials = true
	config.AllowMethods = []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"}
	config.AllowHeaders = []string{"*", common.ClientRequestIDHeader}
	config.AllowOriginFunc = corsAllowedOrigin
	config.ExposeHeaders = []string{common.RequestIdKey, common.NodeTraceHeader, common.ClientRequestIDHeader}
	return cors.New(config)
}

func Version() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-New-Api-Version", common.Version)
		c.Next()
	}
}
