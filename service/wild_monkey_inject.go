package service

import (
	"strings"
)

// 注入方式（spec 352）。
const (
	// WildMonkeyInjectNone 不注入。
	WildMonkeyInjectNone = "none"
	// WildMonkeyInjectAppend 追加到原 system 文本末尾（同一段）。
	WildMonkeyInjectAppend = "append"
	// WildMonkeyInjectSeparate 作为独立的 system 段，接在原 system 之后。
	WildMonkeyInjectSeparate = "separate"
	// WildMonkeyInjectReplace 完全替代原 system。
	WildMonkeyInjectReplace = "replace"
)

// WildMonkeyInjectModes 全部合法的注入方式。
var WildMonkeyInjectModes = []string{
	WildMonkeyInjectNone,
	WildMonkeyInjectAppend,
	WildMonkeyInjectSeparate,
	WildMonkeyInjectReplace,
}

// IsValidWildMonkeyInjectMode 判断注入方式是否合法。
func IsValidWildMonkeyInjectMode(mode string) bool {
	for _, m := range WildMonkeyInjectModes {
		if m == mode {
			return true
		}
	}
	return false
}

// WildMonkeyInjectResult 注入结果。
type WildMonkeyInjectResult struct {
	// Text 注入后的 system 文本（单段场景用）。
	Text string
	// Segments 注入后的 system 段列表（多段场景用）。
	Segments []string
	// Injected 实际注入的段数（0 表示没注入）。
	Injected int
}

// WildMonkeyInjectPrompt 把用户自定义的注入词按方式拼进 system。
//
// 三个要点：
//
//  1. 注入词按**空行**分成多段，每段独立成一条 system message —— 用户可以
//     写「角色设定\n\n工具说明」这样分段的提示词。
//  2. replace 模式**不做剥离**（完全替代），其余模式都假定调用方已经
//     完成了剥离。
//  3. 注入词为空或模式为 none 时，原样返回 —— 绝不因为配了注入词就
//     意外清空用户的提示词。
func WildMonkeyInjectPrompt(systemText string, injectPrompt string, mode string) WildMonkeyInjectResult {
	result := WildMonkeyInjectResult{Text: systemText, Segments: []string{}}

	segments := splitInjectSegments(injectPrompt)
	if mode == WildMonkeyInjectNone || mode == "" || len(segments) == 0 {
		if systemText != "" {
			result.Segments = append(result.Segments, systemText)
		}
		return result
	}

	switch mode {
	case WildMonkeyInjectReplace:
		// 完全替代：原 system 不要了，只留注入词。
		result.Segments = append(result.Segments, segments...)
		result.Injected = len(segments)
		result.Text = strings.Join(segments, "\n\n")
		return result

	case WildMonkeyInjectAppend:
		// 拼到原 system 文本末尾（同一段）。
		merged := systemText
		for _, seg := range segments {
			if merged != "" {
				merged += "\n\n"
			}
			merged += seg
		}
		result.Text = merged
		if merged != "" {
			result.Segments = append(result.Segments, merged)
		}
		result.Injected = len(segments)
		return result

	case WildMonkeyInjectSeparate:
		// 原 system 保留在前，注入词作为独立段跟在后面。
		if systemText != "" {
			result.Segments = append(result.Segments, systemText)
		}
		result.Segments = append(result.Segments, segments...)
		result.Injected = len(segments)
		result.Text = strings.Join(result.Segments, "\n\n")
		return result

	default:
		if systemText != "" {
			result.Segments = append(result.Segments, systemText)
		}
		return result
	}
}

// splitInjectSegments 按空行把注入词分成多段。
//
// 连续空行算一个分隔符；每段的首尾空白去掉；空段丢弃。
func splitInjectSegments(prompt string) []string {
	trimmed := strings.TrimSpace(prompt)
	if trimmed == "" {
		return nil
	}
	raw := strings.Split(trimmed, "\n")
	segments := make([]string, 0, len(raw))
	current := make([]string, 0, len(raw))
	flush := func() {
		seg := strings.TrimSpace(strings.Join(current, "\n"))
		if seg != "" {
			segments = append(segments, seg)
		}
		current = current[:0]
	}
	for _, line := range raw {
		if strings.TrimSpace(line) == "" {
			flush()
			continue
		}
		current = append(current, line)
	}
	flush()
	return segments
}
