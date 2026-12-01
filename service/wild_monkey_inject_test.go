package service

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestWildMonkeyInjectPromptNone(t *testing.T) {
	// 不注入时原样返回，绝不能意外清空用户的提示词。
	result := WildMonkeyInjectPrompt("原系统提示", "我的注入词", WildMonkeyInjectNone)
	assert.Equal(t, "原系统提示", result.Text)
	assert.Equal(t, 0, result.Injected)
	assert.Equal(t, []string{"原系统提示"}, result.Segments)
}

func TestWildMonkeyInjectPromptEmpty(t *testing.T) {
	// 配了模式但没填内容 → 等同于不注入。
	result := WildMonkeyInjectPrompt("原系统提示", "", WildMonkeyInjectAppend)
	assert.Equal(t, "原系统提示", result.Text)
	assert.Equal(t, 0, result.Injected)
}

func TestWildMonkeyInjectPromptAppend(t *testing.T) {
	result := WildMonkeyInjectPrompt("原系统提示", "我的注入词", WildMonkeyInjectAppend)
	assert.Equal(t, "原系统提示\n\n我的注入词", result.Text)
	assert.Equal(t, 1, result.Injected)
	// append 是合成一段
	assert.Len(t, result.Segments, 1)
}

func TestWildMonkeyInjectPromptSeparate(t *testing.T) {
	result := WildMonkeyInjectPrompt("原系统提示", "我的注入词", WildMonkeyInjectSeparate)
	assert.Equal(t, 1, result.Injected)
	// separate 保留原段 + 独立注入段
	assert.Equal(t, []string{"原系统提示", "我的注入词"}, result.Segments)
}

func TestWildMonkeyInjectPromptReplace(t *testing.T) {
	result := WildMonkeyInjectPrompt("原系统提示", "我的注入词", WildMonkeyInjectReplace)
	// replace 完全替代，原 system 不要了
	assert.Equal(t, []string{"我的注入词"}, result.Segments)
	assert.Equal(t, "我的注入词", result.Text)
}

func TestWildMonkeyInjectPromptMultiSegment(t *testing.T) {
	// 空行分隔成多段
	result := WildMonkeyInjectPrompt("", "第一段\n\n第二段\n\n\n第三段", WildMonkeyInjectSeparate)
	assert.Equal(t, 3, result.Injected)
	assert.Equal(t, []string{"第一段", "第二段", "第三段"}, result.Segments)
}

func TestWildMonkeyInjectPromptMultiSegmentReplace(t *testing.T) {
	result := WildMonkeyInjectPrompt("原", "A\n\nB", WildMonkeyInjectReplace)
	assert.Equal(t, []string{"A", "B"}, result.Segments)
}

func TestWildMonkeyInjectPromptWhitespaceOnly(t *testing.T) {
	// 只有空白 → 视为没配
	result := WildMonkeyInjectPrompt("原", "   \n\n  \n ", WildMonkeyInjectAppend)
	assert.Equal(t, 0, result.Injected)
	assert.Equal(t, "原", result.Text)
}

func TestIsValidWildMonkeyInjectMode(t *testing.T) {
	assert.True(t, IsValidWildMonkeyInjectMode("none"))
	assert.True(t, IsValidWildMonkeyInjectMode("append"))
	assert.True(t, IsValidWildMonkeyInjectMode("separate"))
	assert.True(t, IsValidWildMonkeyInjectMode("replace"))
	assert.False(t, IsValidWildMonkeyInjectMode("bogus"))
	assert.False(t, IsValidWildMonkeyInjectMode(""))
}
