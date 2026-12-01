package common

import (
	"html"
	"strings"
)

// RenderEmailTemplate 渲染邮件模板（spec 037）。
//
// 规则：
//  1. 只做纯字符串替换 `{{key}}` → 值，不执行任何表达式 / 代码（无注入面）；
//  2. 变量值统一 HTML 转义（防值里含 < > & " ' 破坏 HTML 结构）；
//  3. 未提供的变量保持原样 `{{key}}`（便于管理员发现拼写错误）；
//  4. 空模板返回空串，由调用方回退内置默认文案。
func RenderEmailTemplate(template string, vars map[string]string) string {
	if template == "" || len(vars) == 0 {
		return template
	}
	var b strings.Builder
	b.Grow(len(template) + 64)
	for {
		start := strings.Index(template, "{{")
		if start < 0 {
			b.WriteString(template)
			break
		}
		end := strings.Index(template[start+2:], "}}")
		if end < 0 {
			b.WriteString(template)
			break
		}
		key := strings.TrimSpace(template[start+2 : start+2+end])
		b.WriteString(template[:start])
		if value, ok := vars[key]; ok {
			b.WriteString(html.EscapeString(value))
		} else {
			b.WriteString("{{")
			b.WriteString(key)
			b.WriteString("}}")
		}
		template = template[start+2+end+2:]
	}
	return b.String()
}
