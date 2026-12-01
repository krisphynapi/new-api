package middleware

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
)

// PriorityQueue 在途并发闸 + 优先级排队（spec 191）。
//
// 分组从 Token 分组/用户分组里取（与限流一致）；高优先级分组额度更大、
// 排队时优先拿到空出的槽位，低优先级分组在拥塞时排队或直接被拒（429）。
// 开关关闭时直接放行，行为与升级前完全一致。
func PriorityQueue() func(c *gin.Context) {
	return func(c *gin.Context) {
		// 热路径：只读原子标记，配置没开就直接放行。
		if !setting.PriorityQueueActive() {
			c.Next()
			return
		}

		// 优先用 Distribute 解析出的实际使用分组（游乐场 /pg 走请求体 group），
		// 其次才是令牌/用户分组。
		group := common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
		if group == "" {
			group = common.GetContextKeyString(c, constant.ContextKeyTokenGroup)
		}
		if group == "" {
			group = common.GetContextKeyString(c, constant.ContextKeyUserGroup)
		}

		// 优先通行证（spec 221）：用户维度优先级，任意分组都生效。
		userPriority := model.GetUserPassPriority(c.GetInt("id"))
		release, waitMs, err := service.PriorityLimiterInstance.AcquireWithPriority(c.Request.Context(), group, userPriority)
		if err != nil {
			if waitMs > 0 {
				c.Header("X-Queue-Wait-Ms", strconv.FormatInt(waitMs, 10))
			}
			// 让客户端明确知道是容量问题而不是额度问题，并给出重试建议。
			c.Header("Retry-After", "1")
			c.JSON(http.StatusTooManyRequests, gin.H{
				"error": gin.H{
					"message": "服务当前并发已满，请稍后重试（可升级分组获得更高优先级）",
					"type":    "server_overloaded",
					"param":   "",
					"code":    "concurrency_limit_exceeded",
				},
			})
			c.Abort()
			return
		}
		if waitMs > 0 {
			c.Header("X-Queue-Wait-Ms", strconv.FormatInt(waitMs, 10))
		}
		// 流式响应会在 c.Next() 返回前结束，因此这里能覆盖整个请求生命周期。
		defer release()
		c.Next()
	}
}
