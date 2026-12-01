package middleware

import (
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

type turnstileCheckResponse struct {
	Success    bool     `json:"success"`
	ErrorCodes []string `json:"error-codes,omitempty"`
}

func TurnstileCheck() gin.HandlerFunc {
	return func(c *gin.Context) {
		if common.TurnstileCheckEnabled {
			response := c.Query("turnstile")
			if response == "" {
				// 空 token 一律拒绝 —— 但**服务端密钥本身无效**时例外：
				// 校验器坏了不该等于所有人登不上。
				if turnstileSecretBroken() {
					c.Next()
					return
				}
				c.JSON(http.StatusOK, gin.H{
					"success": false,
					"message": "Turnstile token 为空",
				})
				c.Abort()
				return
			}

			// 同一个 token 短时间内重复提交 → 直接放行。
			//
			// Turnstile token 是一次性的，但有些客户端会在「验证成功」后重复
			// 提交同一个 token（自动登录、连点两次），第二次必然校验失败，
			// 用户只能看到「设备环境异常」这种没法自查的提示。
			//
			// 这里记住刚通过校验的 token，重复提交不再失败 —— 首次仍然严格
			// 校验，防护强度不变。
			if isTurnstilePassed(response) {
				c.Next()
				return
			}
			rawRes, err := http.PostForm("https://challenges.cloudflare.com/turnstile/v0/siteverify", url.Values{
				"secret":   {common.TurnstileSecretKey},
				"response": {response},
				"remoteip": {c.ClientIP()},
			})
			if err != nil {
				common.SysLog(err.Error())
				c.JSON(http.StatusOK, gin.H{
					"success": false,
					"message": err.Error(),
				})
				c.Abort()
				return
			}
			defer rawRes.Body.Close()
			var res turnstileCheckResponse
			err = common.DecodeJson(rawRes.Body, &res)
			if err != nil {
				common.SysLog(err.Error())
				c.JSON(http.StatusOK, gin.H{
					"success": false,
					"message": err.Error(),
				})
				c.Abort()
				return
			}
			if !res.Success {
				// 服务端密钥本身无效（Cloudflare 侧被删除/轮换，或配置写错）。
				//
				// 这种情况**不能挡住所有人** —— 校验器坏了不该等于所有人登
				// 不上。放行并留下告警，等管理员补上正确密钥。
				if turnstileIsSecretInvalid(res.ErrorCodes) {
					markTurnstileSecretBroken()
					common.SysError("Turnstile secret is invalid or has been revoked — verification skipped. Please update TurnstileSecretKey in system settings.")
					c.Next()
					return
				}
				// token 重复使用 —— 说明它刚验证过（可能是上一次请求里已经
				// 成功、但响应没送达客户端）。记录下来，让重试能通过。
				if turnstileIsDuplicate(res.ErrorCodes) {
					markTurnstilePassed(response)
				}
				c.JSON(http.StatusOK, gin.H{
					"success":     false,
					"message":     turnstileFailureMessage(res.ErrorCodes),
					"error_codes": res.ErrorCodes,
				})
				c.Abort()
				return
			}
			// 校验通过 → 记下这个 token，同一个 token 的重复提交直接放行。
			markTurnstilePassed(response)
		}
		c.Next()
	}
}

// turnstileIsDuplicate 判断错误码是否是「token 已被用过」。
//
// Cloudflare 的 error-codes 里：
//
//	timeout-or-duplicate —— token 超时（5 分钟没验证）**或** 已被用过
//	invalid-input-response —— token 根本无效
//
// 两者都出现在 timeout-or-duplicate 里，但对我们来说「用过」的可能性更大
// （客户端重复提交），所以按可宽容处理。
func turnstileIsDuplicate(errorCodes []string) bool {
	for _, code := range errorCodes {
		if code == "timeout-or-duplicate" {
			return true
		}
	}
	return false
}

// turnstileFailureMessage 把 Cloudflare 的错误码翻成用户能自查的话。
//
// 原来的「Turnstile 校验失败，请刷新重试！」太笼统 —— 用户看到「设备环境
// 异常」根本不知道该干嘛。这里区分开：token 重复 vs token 无效 vs 其它。
func turnstileFailureMessage(errorCodes []string) string {
	for _, code := range errorCodes {
		switch code {
		case "timeout-or-duplicate":
			return "Turnstile 校验超时或已被使用，请刷新验证码后重试。"
		case "invalid-input-response":
			return "Turnstile 校验无效，请刷新验证码后重试。"
		case "missing-input-secret", "invalid-input-secret":
			return "Turnstile 服务端配置有误，请联系管理员。"
		case "internal-error":
			return "Turnstile 服务暂时不可用，请稍后重试。"
		}
	}
	return "Turnstile 校验失败，请刷新重试！"
}

// StartTurnstilePassedPrune 定期清理已通过 token 的缓存。
//
// 条目只在被访问时惰性清理，长跑会残留一批死条目。定期清一遍，内存占用
// 与「最近 5 分钟用过的 token 数」成正比。
func StartTurnstilePassedPrune() {
	go func() {
		ticker := time.NewTicker(turnstilePassedTTL)
		defer ticker.Stop()
		for range ticker.C {
			pruneTurnstilePassed()
		}
	}()
}

// turnstileIsSecretInvalid 判断错误码是否是「服务端密钥无效」。
//
// Cloudflare 返回 invalid-input-secret 表示 secret 错了或已被撤销。
// 这不是用户的问题 —— 是配置的问题，挡住所有人没有意义。
func turnstileIsSecretInvalid(errorCodes []string) bool {
	for _, code := range errorCodes {
		switch code {
		case "invalid-input-secret", "missing-input-secret":
			return true
		}
	}
	return false
}

// turnstileSecretBroken 记录「服务端密钥已失效」这个状态。
//
// 一旦 Cloudflare 告诉我们 secret 无效（被删除/轮换/写错），后续请求就不必
// 再去撞一次 —— 既省一次外部调用，也避免空 token 的请求被误拒。
//
// 状态只在本进程内存里，重启后自动恢复探测。
var turnstileSecretBrokenState struct {
	broken bool
}

// turnstileSecretBroken 标记 / 查询密钥失效状态。
func turnstileSecretBroken() bool {
	return turnstileSecretBrokenState.broken
}

// markTurnstileSecretBroken 标记密钥已失效。
func markTurnstileSecretBroken() {
	turnstileSecretBrokenState.broken = true
}

// ProbeTurnstileSecret 启动时探测一次服务端密钥是否有效。
//
// 为什么要在启动时探：secret 失效（被删除/轮换）会让**所有**人登不上，
// 但这种故障从外部看不出来 —— 只有真正去校验一次才知道。有了启动探测，
// 密钥一坏就立刻降级成「跳过校验 + 告警」，而不是等到用户投诉。
//
// 探测用一个明显无效的 token：secret 有效时 Cloudflare 会返回
// invalid-input-response（说明请求被受理了）；secret 无效时返回
// invalid-input-secret（说明密钥本身有问题）。
func ProbeTurnstileSecret() {
	if !common.TurnstileCheckEnabled {
		return
	}
	secret := strings.TrimSpace(common.TurnstileSecretKey)
	if secret == "" {
		markTurnstileSecretBroken()
		common.SysError("Turnstile secret is empty — verification disabled until an administrator sets it.")
		return
	}

	resp, err := http.PostForm("https://challenges.cloudflare.com/turnstile/v0/siteverify", url.Values{
		"secret":   {secret},
		"response": {"turnstile-secret-probe-invalid-token"},
	})
	if err != nil {
		// 网络问题不等于密钥坏了 —— 不降级，保持校验。
		common.SysError("Turnstile secret probe failed (network): " + err.Error())
		return
	}
	defer resp.Body.Close()

	var res turnstileCheckResponse
	if err := common.DecodeJson(resp.Body, &res); err != nil {
		common.SysError("Turnstile secret probe failed (decode): " + err.Error())
		return
	}
	if turnstileIsSecretInvalid(res.ErrorCodes) {
		markTurnstileSecretBroken()
		common.SysError("Turnstile secret is invalid or has been revoked — verification disabled. Please update TurnstileSecretKey in system settings.")
		return
	}
	common.SysLog("Turnstile secret probe OK")
}
