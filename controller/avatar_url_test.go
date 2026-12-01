package controller

import "testing"

// TestValidateAvatarURL 覆盖 spec 036/039 的头像链接校验规则。
//
// 重点回归：上传接口产出的是自托管相对路径 /api/avatar/<uid>?v=<ts>，
// 保存时必须放行（否则老板点「保存」会报「必须以 http:// 或 https:// 开头」）；
// 但只放行「指向自己」的，防止越权引用他人头像。
func TestValidateAvatarURL(t *testing.T) {
	cases := []struct {
		name    string
		raw     string
		userId  int
		wantErr bool
		want    string
	}{
		{"空串合法（清除自定义头像）", "", 1, false, ""},
		{"自托管路径-本人带版本", "/api/avatar/1?v=1791684289", 1, false, "/api/avatar/1?v=1791684289"},
		{"自托管路径-本人无版本", "/api/avatar/1", 1, false, "/api/avatar/1"},
		{"自托管路径-他人（越权引用）", "/api/avatar/2?v=1", 1, true, ""},
		{"自托管路径-uid 非数字", "/api/avatar/abc?v=1", 1, true, ""},
		{"自托管路径-版本非数字", "/api/avatar/1?v=abc", 1, true, ""},
		{"自托管路径-尾部注入单引号", "/api/avatar/1?v=1'", 1, true, ""},
		{"自托管路径-多段", "/api/avatar/1/../2", 1, true, ""},
		{"相对路径", "/etc/passwd", 1, true, ""},
		{"协议相对路径", "//evil.com/x.png", 1, true, ""},
		{"javascript 协议", "javascript:alert(1)", 1, true, ""},
		{"data 协议", "data:image/png;base64,AAAA", 1, true, ""},
		{"vbscript 协议", "vbscript:msgbox(1)", 1, true, ""},
		{"file 协议", "file:///etc/passwd", 1, true, ""},
		{"https 外链", "https://example.com/a.png", 1, false, "https://example.com/a.png"},
		{"http 外链", "http://example.com/a.png", 1, false, "http://example.com/a.png"},
		{"外链-含双引号", "https://a.com/\"x", 1, true, ""},
		{"外链-含空格", "https://a.com/a b.png", 1, true, ""},
		{"外链-含尖括号", "https://a.com/<x>", 1, true, ""},
		{"外链-缺主机名", "https:///a.png", 1, true, ""},
		{"超长", "https://a.com/" + string(make([]byte, 600)), 1, true, ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := validateAvatarURL(tc.raw, tc.userId)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("期望报错，实际通过，返回 %q", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("期望通过，实际报错: %v", err)
			}
			if got != tc.want {
				t.Fatalf("期望 %q，实际 %q", tc.want, got)
			}
		})
	}
}
