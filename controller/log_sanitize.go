package controller

import "strings"

// sanitizeLogField 清洗用户可控字段，防止日志注入（CWE-117）。
//
// spec 067 批次 C：CR/LF/TAB 一律换成空格、剥掉其余控制字符，
// 保证一个字段永远无法伪造出「新的一行日志」。
func sanitizeLogField(s string) string {
	if s == "" {
		return s
	}
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch {
		case r == '\n' || r == '\r' || r == '\t':
			b.WriteByte(' ')
		case r < 0x20 || r == 0x7f:
			// 丢弃其余控制字符
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}
