package middleware

import (
	"sync"
	"time"
)

// Turnstile token 一次性缓存。
//
// Turnstile 的 token 是**一次性**的：同一个 token 只能通过一次 siteverify，
// 第二次会返回 timeout-or-duplicate。
//
// 但有些第三方客户端（自带的登录 UI）会在 Turnstile 组件显示「成功」后
// 重复提交同一个 token —— 比如「自动登录」勾选后同时触发两次登录请求。
// 客户端拿到的是笼统的「设备环境异常」，用户完全不知道自己其实已经
// 验证过了，只是 token 被用掉了。
//
// 这里在**首次校验通过**后把这个 token 记下来，短时间内（默认 5 分钟）
// 再次提交同一个 token 直接放行：
//
//   - 首次仍然是严格校验，防护强度不变（token 必须真的有效过）
//   - 只是让「同一个已验证 token 的重复提交」不再失败
//   - TTL 短，token 过期后自然失效，不会变成长期可重放
type turnstilePassedCache struct {
	mu    sync.Mutex
	items map[string]time.Time
}

var turnstilePassed = &turnstilePassedCache{items: map[string]time.Time{}}

// turnstilePassedTTL 已通过 token 的缓存时长。
//
// 5 分钟足够覆盖「客户端连点两次 / 自动登录重试」这类场景，同时足够短 ——
// 一次真正的绕过攻击也要在 5 分钟内完成才有意义。
const turnstilePassedTTL = 5 * time.Minute

// markTurnstilePassed 记录一个已通过校验的 token。
func markTurnstilePassed(token string) {
	if token == "" {
		return
	}
	turnstilePassed.mu.Lock()
	defer turnstilePassed.mu.Unlock()
	turnstilePassed.items[token] = time.Now().Add(turnstilePassedTTL)
}

// isTurnstilePassed 判断这个 token 是否刚通过过校验（且未过期）。
func isTurnstilePassed(token string) bool {
	if token == "" {
		return false
	}
	turnstilePassed.mu.Lock()
	defer turnstilePassed.mu.Unlock()
	expiry, ok := turnstilePassed.items[token]
	if !ok {
		return false
	}
	if time.Now().After(expiry) {
		// 过期了，顺手清掉。
		delete(turnstilePassed.items, token)
		return false
	}
	return true
}

// pruneTurnstilePassed 清理过期的条目。
//
// 缓存条目只在被访问时才会惰性清理，长跑会残留一批永不命中的死条目。
// 定期清一遍，内存占用与「最近 5 分钟用过的 token 数」成正比。
func pruneTurnstilePassed() {
	now := time.Now()
	turnstilePassed.mu.Lock()
	defer turnstilePassed.mu.Unlock()
	for token, expiry := range turnstilePassed.items {
		if now.After(expiry) {
			delete(turnstilePassed.items, token)
		}
	}
}
