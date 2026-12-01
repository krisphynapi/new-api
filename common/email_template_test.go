package common

import "testing"

// TestRenderEmailTemplate 覆盖邮件模板渲染（spec 037）的关键行为：
// 变量替换、HTML 转义、未知变量保留、空白容忍、空模板。
func TestRenderEmailTemplate(t *testing.T) {
	vars := map[string]string{
		"site_name": "Krisphyn API",
		"code":      "123456",
		"event":     `<script>alert(1)</script>`,
	}
	cases := []struct {
		name string
		tpl  string
		want string
	}{
		{"basic", "您的验证码是 {{code}}", "您的验证码是 123456"},
		{"site", "{{site_name}} 验证", "Krisphyn API 验证"},
		{"escape", "事件：{{event}}", "事件：&lt;script&gt;alert(1)&lt;/script&gt;"},
		{"unknown-kept", "{{nope}}", "{{nope}}"},
		{"spaces", "{{ code }}", "123456"},
		{"no-placeholder", "hello", "hello"},
		{"empty-tpl", "", ""},
		{"multi", "{{code}}-{{code}}", "123456-123456"},
		{"unclosed", "abc {{code", "abc {{code"},
	}
	for _, c := range cases {
		got := RenderEmailTemplate(c.tpl, vars)
		if got != c.want {
			t.Errorf("%s: got %q want %q", c.name, got, c.want)
		}
	}
}
