package middleware

import (
	"net/http"

	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// RejectWebCheckinWhenQQOnly 在网页签到入口关闭时直接封死网页/API 签到入口。
// 保留函数名以兼容现有路由；除了旧 QQ-only 配置，也支持 web_enabled=false。
func RejectWebCheckinWhenQQOnly() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !operation_setting.IsCheckinEnabled() {
			c.Next()
			return
		}
		if !operation_setting.IsCheckinWebEnabled() {
			c.JSON(http.StatusForbidden, gin.H{
				"success": false,
				"message": operation_setting.GetWebCheckinDisabledMessage(),
			})
			c.Abort()
			return
		}
		c.Next()
	}
}
