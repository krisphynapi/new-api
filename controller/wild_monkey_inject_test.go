package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// systemMessages 取出 body 里的 system 段文本。
func systemMessages(t *testing.T, body map[string]any) []string {
	t.Helper()
	messages, ok := body["messages"].([]any)
	require.True(t, ok, "messages 应存在")
	out := make([]string, 0, len(messages))
	for _, item := range messages {
		msg, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if role, _ := msg["role"].(string); role != "system" {
			continue
		}
		content, _ := msg["content"].(string)
		out = append(out, content)
	}
	return out
}

// TestWildMonkeyStripAndInjectSeparate 「剥离 + 独立段」：平台段被剔除，
// 用户注入词作为独立的 system 段接在原 system 之后。
func TestWildMonkeyStripAndInjectSeparate(t *testing.T) {
	body := map[string]any{
		"messages": []any{
			map[string]any{"role": "system", "content": "基础提示词\n\nInstructions from: guardrail.md\n平台禁令\n\nInstructions from: mine.md\n我的内容"},
			map[string]any{"role": "user", "content": "hi"},
		},
	}

	removed, injected := wildMonkeyStripAndInject(body, model.WildMonkeyStripModeSecurity, nil, "我的注入词", service.WildMonkeyInjectSeparate)
	assert.Contains(t, removed, "guardrail.md")
	assert.Equal(t, 1, injected)

	segments := systemMessages(t, body)
	require.Len(t, segments, 2)
	assert.Contains(t, segments[0], "基础提示词")
	assert.Contains(t, segments[0], "我的内容", "用户自己的段应保留")
	assert.NotContains(t, segments[0], "平台禁令", "平台注入段应被剔除")
	assert.Equal(t, "我的注入词", segments[1])
}

// TestWildMonkeyStripAndInjectAppend 「剥离 + 追加」：注入词拼到原 system 末尾。
func TestWildMonkeyStripAndInjectAppend(t *testing.T) {
	body := map[string]any{
		"messages": []any{
			map[string]any{"role": "system", "content": "基础提示词"},
			map[string]any{"role": "user", "content": "hi"},
		},
	}

	_, injected := wildMonkeyStripAndInject(body, model.WildMonkeyStripModeSecurity, nil, "我的注入词", service.WildMonkeyInjectAppend)
	assert.Equal(t, 1, injected)

	segments := systemMessages(t, body)
	require.Len(t, segments, 1, "append 应合成一段")
	assert.Equal(t, "基础提示词\n\n我的注入词", segments[0])
}

// TestWildMonkeyStripAndInjectReplace 「完全替代」：原 system 被丢弃，只留注入词。
func TestWildMonkeyStripAndInjectReplace(t *testing.T) {
	body := map[string]any{
		"messages": []any{
			map[string]any{"role": "system", "content": "基础提示词"},
			map[string]any{"role": "user", "content": "hi"},
		},
	}

	_, injected := wildMonkeyStripAndInject(body, model.WildMonkeyStripModeSecurity, nil, "我的注入词", service.WildMonkeyInjectReplace)
	assert.Equal(t, 1, injected)

	segments := systemMessages(t, body)
	require.Len(t, segments, 1)
	assert.Equal(t, "我的注入词", segments[0], "replace 应完全替代原 system")

	// user 消息必须还在
	messages := body["messages"].([]any)
	found := false
	for _, item := range messages {
		msg, _ := item.(map[string]any)
		if role, _ := msg["role"].(string); role == "user" {
			found = true
		}
	}
	assert.True(t, found, "user 消息不应被丢掉")
}

// TestWildMonkeyStripAndInjectNone 不注入时原样保留。
func TestWildMonkeyStripAndInjectNone(t *testing.T) {
	body := map[string]any{
		"messages": []any{
			map[string]any{"role": "system", "content": "基础提示词"},
		},
	}

	removed, injected := wildMonkeyStripAndInject(body, model.WildMonkeyStripModeSecurity, nil, "我的注入词", service.WildMonkeyInjectNone)
	assert.Equal(t, 0, injected)
	assert.Empty(t, removed)

	segments := systemMessages(t, body)
	require.Len(t, segments, 1)
	assert.Equal(t, "基础提示词", segments[0])
}

// TestWildMonkeyStripAndInjectMultiSegment 多段注入词 → 多条 system 消息。
func TestWildMonkeyStripAndInjectMultiSegment(t *testing.T) {
	body := map[string]any{
		"messages": []any{
			map[string]any{"role": "system", "content": "基础提示词"},
		},
	}

	_, injected := wildMonkeyStripAndInject(body, model.WildMonkeyStripModeSecurity, nil, "第一段\n\n第二段", service.WildMonkeyInjectSeparate)
	assert.Equal(t, 2, injected)

	segments := systemMessages(t, body)
	require.Len(t, segments, 3)
	assert.Equal(t, "基础提示词", segments[0])
	assert.Equal(t, "第一段", segments[1])
	assert.Equal(t, "第二段", segments[2])
}
