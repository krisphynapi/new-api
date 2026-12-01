package operation_setting

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
)

// TestEmailTemplateSetting 验证邮件模板配置链路（spec 037）：
//  1. 内置默认模板非空；
//  2. 空配置回退默认（绝不发空邮件）；
//  3. 自定义配置 → 渲染出真实值。
func TestEmailTemplateSetting(t *testing.T) {
	d := GetDefaultEmailTemplateSetting()
	if d.VerificationSubject == "" || d.VerificationBody == "" {
		t.Fatal("默认验证码模板为空")
	}
	if d.PasswordResetBody == "" || d.EmailBindBody == "" ||
		d.EmailChangeBody == "" || d.SecurityBody == "" {
		t.Fatal("存在为空的默认模板")
	}

	// 空配置 → 回退默认
	ResetEmailTemplateSetting()
	got := GetEmailTemplateSetting()
	if got.VerificationBody != d.VerificationBody {
		t.Fatalf("空配置未回退默认: %q", got.VerificationBody)
	}

	// 自定义配置 → 渲染
	emailTemplateSetting.VerificationSubject = "{{site_name}} 验证码"
	emailTemplateSetting.VerificationBody = "<p>CODE={{code}} EXP={{expires_minutes}}</p>"
	defer ResetEmailTemplateSetting()

	got2 := GetEmailTemplateSetting()
	subject := common.RenderEmailTemplate(got2.VerificationSubject, map[string]string{"site_name": "Krisphyn"})
	if subject != "Krisphyn 验证码" {
		t.Fatalf("subject 渲染错误: %q", subject)
	}
	body := common.RenderEmailTemplate(got2.VerificationBody, map[string]string{
		"code": "888888", "expires_minutes": "10",
	})
	if body != "<p>CODE=888888 EXP=10</p>" {
		t.Fatalf("body 渲染错误: %q", body)
	}

	// 只覆盖一个字段时，其余字段仍回退默认
	emailTemplateSetting.VerificationSubject = ""
	got3 := GetEmailTemplateSetting()
	if got3.VerificationSubject != d.VerificationSubject {
		t.Fatalf("空 subject 未回退默认: %q", got3.VerificationSubject)
	}
	if got3.VerificationBody != "<p>CODE={{code}} EXP={{expires_minutes}}</p>" {
		t.Fatalf("已设置的 body 被错误覆盖: %q", got3.VerificationBody)
	}
}
