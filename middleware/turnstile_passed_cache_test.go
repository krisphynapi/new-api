package middleware

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func TestTurnstilePassedCache(t *testing.T) {
	t.Cleanup(func() {
		turnstilePassed.mu.Lock()
		turnstilePassed.items = map[string]time.Time{}
		turnstilePassed.mu.Unlock()
	})

	assert.False(t, isTurnstilePassed("tok-a"), "没记录过的 token 不应通过")

	markTurnstilePassed("tok-a")
	assert.True(t, isTurnstilePassed("tok-a"), "记录过的 token 应通过")

	// 空 token 永远不通过（否则空 token 会变成万能钥匙）。
	assert.False(t, isTurnstilePassed(""))
	markTurnstilePassed("")
	assert.False(t, isTurnstilePassed(""))
}

func TestTurnstilePassedCacheExpires(t *testing.T) {
	t.Cleanup(func() {
		turnstilePassed.mu.Lock()
		turnstilePassed.items = map[string]time.Time{}
		turnstilePassed.mu.Unlock()
	})

	markTurnstilePassed("tok-expire")
	// 手动把它改成过期。
	turnstilePassed.mu.Lock()
	turnstilePassed.items["tok-expire"] = time.Now().Add(-time.Second)
	turnstilePassed.mu.Unlock()

	assert.False(t, isTurnstilePassed("tok-expire"), "过期的 token 不应通过")
}

func TestPruneTurnstilePassed(t *testing.T) {
	t.Cleanup(func() {
		turnstilePassed.mu.Lock()
		turnstilePassed.items = map[string]time.Time{}
		turnstilePassed.mu.Unlock()
	})

	turnstilePassed.mu.Lock()
	turnstilePassed.items["live"] = time.Now().Add(time.Minute)
	turnstilePassed.items["dead"] = time.Now().Add(-time.Minute)
	turnstilePassed.mu.Unlock()

	pruneTurnstilePassed()

	turnstilePassed.mu.Lock()
	_, hasLive := turnstilePassed.items["live"]
	_, hasDead := turnstilePassed.items["dead"]
	turnstilePassed.mu.Unlock()

	assert.True(t, hasLive, "未过期的应保留")
	assert.False(t, hasDead, "过期的应被清掉")
}

func TestTurnstileIsDuplicate(t *testing.T) {
	assert.True(t, turnstileIsDuplicate([]string{"timeout-or-duplicate"}))
	assert.True(t, turnstileIsDuplicate([]string{"internal-error", "timeout-or-duplicate"}))
	assert.False(t, turnstileIsDuplicate([]string{"invalid-input-response"}))
	assert.False(t, turnstileIsDuplicate(nil))
	assert.False(t, turnstileIsDuplicate([]string{}))
}

func TestTurnstileFailureMessage(t *testing.T) {
	// 重复使用 → 提示刷新（而不是笼统的"设备环境异常"）。
	assert.Contains(t,
		turnstileFailureMessage([]string{"timeout-or-duplicate"}),
		"已被使用")
	// 无效 token → 明确说无效。
	assert.Contains(t,
		turnstileFailureMessage([]string{"invalid-input-response"}),
		"无效")
	// 服务端配置错 → 提示联系管理员。
	assert.Contains(t,
		turnstileFailureMessage([]string{"invalid-input-secret"}),
		"管理员")
	// 未知错误 → 保留通用提示。
	assert.Contains(t,
		turnstileFailureMessage([]string{"whatever"}),
		"Turnstile")
}

func TestTurnstileIsSecretInvalid(t *testing.T) {
	assert.True(t, turnstileIsSecretInvalid([]string{"invalid-input-secret"}))
	assert.True(t, turnstileIsSecretInvalid([]string{"missing-input-secret"}))
	assert.False(t, turnstileIsSecretInvalid([]string{"timeout-or-duplicate"}))
	assert.False(t, turnstileIsSecretInvalid([]string{"invalid-input-response"}))
	assert.False(t, turnstileIsSecretInvalid(nil))
}

func TestTurnstileSecretBrokenState(t *testing.T) {
	// 标记 / 查询密钥失效状态。
	turnstileSecretBrokenState.broken = false
	assert.False(t, turnstileSecretBroken())

	markTurnstileSecretBroken()
	assert.True(t, turnstileSecretBroken())

	turnstileSecretBrokenState.broken = false
}
