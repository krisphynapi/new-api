package middleware

import (
	"net/http"

	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// RejectWebCheckinWhenQQOnly 在 QQ-only 模式下直接封死网页/API 签到入口。
// 这是 DoCheckin 内部判断之外的第二道闸，避免以后新增路由绑定绕过限制。
func RejectWebCheckinWhenQQOnly() gin.HandlerFunc {
	return func(c *gin.Context) {
		if operation_setting.IsCheckinQQOnly() {
			c.JSON(http.StatusForbidden, gin.H{
				"success": false,
				"message": "当前仅允许通过 QQ 机器人签到，请在 QQ 群发送 /签到",
			})
			c.Abort()
			return
		}
		c.Next()
	}
}
