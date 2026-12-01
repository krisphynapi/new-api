package operation_setting

import (
	"github.com/QuantumNous/new-api/setting/config"
)

// EmailTemplateSetting 邮件模板自定义（spec 037）。
//
// 每个场景包含「主题 + 正文（HTML）」两个字段。正文支持 {{变量}} 占位符，
// 发送时由 common.RenderEmailTemplate 替换为真实值。
//
// 可用变量（详见 docs）：
//
//	通用：{{site_name}} {{email}} {{username}} {{time}}
//	验证码类：{{code}} {{expires_minutes}}
//	密码重置：{{link}}
//	邮箱变更：{{old_email}} {{new_email}}
//	安全通知：{{event}}
//
// 默认值 = 改造前的硬编码文案，保证「管理员未配置时行为完全不变」。
type EmailTemplateSetting struct {
	// 邮箱验证（注册 / 验证邮箱）验证码
	VerificationSubject string `json:"verification_subject"`
	VerificationBody    string `json:"verification_body"`
	// 密码重置
	PasswordResetSubject string `json:"password_reset_subject"`
	PasswordResetBody    string `json:"password_reset_body"`
	// 绑定新邮箱验证码
	EmailBindSubject string `json:"email_bind_subject"`
	EmailBindBody    string `json:"email_bind_body"`
	// 变更邮箱（旧邮箱确认）验证码
	EmailChangeSubject string `json:"email_change_subject"`
	EmailChangeBody    string `json:"email_change_body"`
	// 账户安全通知
	SecuritySubject string `json:"security_subject"`
	SecurityBody    string `json:"security_body"`
}

// 默认模板（spec 047 重写为站点风格 HTML）。
//
// ## 设计原则
//
//  1. **配色与站点一致**：主色 #2563eb（对应站点 --primary），
//     正文 #1f2937，次要 #6b7280，描边 #e5e7eb。
//  2. **全部内联样式**：邮件客户端（尤其 Gmail 桌面版）会剥掉 <style> 与 class，
//     所以关键样式一律写在 style="..." 上。完整的外壳（页头/卡片/页脚）
//     由 common.WrapEmailHTML 统一提供，这里只写**卡片内的正文片段**。
//  3. **不用动画**：邮件客户端对 animation 支持极差（Gmail 直接剥掉），
//     强行写只会造成各端表现不一。视觉上靠配色、留白、圆角传递一致的品牌感。
//  4. **变量占位**：{{site_name}} {{code}} {{link}} {{expires_minutes}}
//     {{old_email}} {{new_email}} {{email}} {{username}} {{time}} {{event}}
//     渲染由 common.RenderEmailTemplate 完成（转义 + 未知变量保留）。
//
// ## 各场景文案（中文，面向国内用户）
//
//   Verification   ：邮箱验证（注册 / 验证邮箱）—— 给验证码
//   PasswordReset  ：密码重置 —— 给按钮 + 原始链接（防按钮被剥）
//   EmailBind      ：绑定新邮箱 —— 给验证码
//   EmailChange    ：变更邮箱 —— 给验证码 + 新旧地址对比
//   Security       ：账户安全通知 —— 告知发生了某个安全事件
var defaultEmailTemplateSetting = EmailTemplateSetting{
	VerificationSubject: "{{site_name}} 邮箱验证码",
	VerificationBody: emailHeading("邮箱验证") +
		emailPara("您好，您正在为 {{site_name}} 账号 <span class=\"em-kv\">（{{email}}）</span> 进行邮箱验证。") +
		emailPara("请使用以下验证码完成验证：") +
		emailCode("{{code}}") +
		emailNote("验证码 {{expires_minutes}} 分钟内有效。若非本人操作，请忽略本邮件，您的账号安全不会受到影响。"),

	PasswordResetSubject: "{{site_name}} 密码重置",
	PasswordResetBody: emailHeading("密码重置") +
		emailPara("您好，我们收到了您为 {{site_name}} 账号 <span class=\"em-kv\">（{{email}}）</span> 重置密码的请求。") +
		emailPara("请点击下方按钮设置新密码：") +
		emailButton("{{link}}", "重置密码") +
		emailNote("如果按钮无法点击，请复制以下链接到浏览器打开：") +
		emailLinkBox("{{link}}") +
		emailNote("该链接 {{expires_minutes}} 分钟内有效。若非本人操作，请忽略本邮件；若担心账号安全，建议及时修改密码。"),

	EmailBindSubject: "{{site_name}} 邮箱绑定验证",
	EmailBindBody: emailHeading("绑定新邮箱") +
		emailPara("您好，您正在为 {{site_name}} 账号绑定新邮箱 <span class=\"em-kv\">{{email}}</span>。") +
		emailPara("请使用以下验证码完成绑定：") +
		emailCode("{{code}}") +
		emailNote("验证码 {{expires_minutes}} 分钟内有效。若非本人操作，请勿泄露此验证码，并及时检查账号安全设置。"),

	EmailChangeSubject: "{{site_name}} 邮箱变更确认",
	EmailChangeBody: emailHeading("变更邮箱") +
		emailPara("您好，您的 {{site_name}} 账号收到了变更邮箱的请求，请确认以下变更信息：") +
		emailKeyValue("原邮箱", "{{old_email}}") +
		emailKeyValue("新邮箱", "{{new_email}}") +
		emailPara("请使用以下验证码完成变更：") +
		emailCode("{{code}}") +
		emailNote("验证码 {{expires_minutes}} 分钟内有效。若非本人操作，请忽略本邮件并立即检查账号安全设置。"),

	SecuritySubject: "{{site_name}} 账号安全通知",
	SecurityBody: emailHeading("账号安全提醒") +
		emailPara("您好，您的 {{site_name}} 账号发生了一项安全变更：") +
		emailKeyValue("变更事件", "{{event}}") +
		emailKeyValue("发生时间", "{{time}}") +
		emailDivider() +
		emailNote("如果这是您本人的操作，可忽略本邮件。") +
		emailNote("若非本人操作，请立即修改密码、退出其他设备的登录会话，并联系站点管理员。"),
}

// ---------------------------------------------------------------------------
// 邮件片段构造器（让上面的默认模板保持可读）
// ---------------------------------------------------------------------------
//
// 为什么不直接写一坨 HTML 字符串：默认模板是**要给人看、给人改**的，
// 用构造器拼装可以一眼看清结构（标题 → 正文 → 验证码 → 备注），
// 也避免长字符串拼接时漏引号（本项目已经踩过转义地狱）。
//
// 注意这些函数生成的是**片段**，最终由 common.WrapEmailHTML 套上
// 页头/卡片/页脚外壳。所有样式都内联，不依赖 class。
func emailHeading(text string) string {
	return `<p style="margin:0 0 14px 0;font-size:17px;font-weight:700;color:#111827;">` + text + `</p>`
}

func emailPara(html string) string {
	return `<p style="margin:0 0 12px 0;font-size:14px;line-height:1.7;color:#1f2937;">` + html + `</p>`
}

func emailCode(code string) string {
	return `<p style="margin:0 0 16px 0;text-align:center;">` +
		`<span style="display:inline-block;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 22px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:26px;font-weight:700;letter-spacing:6px;color:#111827;">` +
		code + `</span></p>`
}

func emailButton(href string, label string) string {
	return `<p style="margin:0 0 16px 0;text-align:center;">` +
		`<a href="` + href + `" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:600;font-size:14px;">` +
		label + `</a></p>`
}

func emailLinkBox(link string) string {
	return `<p style="margin:0 0 14px 0;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:10px 12px;font-size:12px;line-height:1.6;color:#2563eb;word-break:break-all;">` +
		link + `</p>`
}

func emailNote(text string) string {
	return `<p style="margin:0 0 10px 0;font-size:13px;line-height:1.6;color:#6b7280;">` + text + `</p>`
}

func emailDivider() string {
	return `<hr style="border:0;border-top:1px solid #e5e7eb;margin:18px 0;">`
}

func emailKeyValue(label string, value string) string {
	return `<p style="margin:0 0 8px 0;font-size:14px;line-height:1.7;color:#1f2937;">` +
		label + `：<span style="font-weight:600;">` + value + `</span></p>`
}

var emailTemplateSetting = defaultEmailTemplateSetting

func init() {
	// option key 前缀 email_template.*（如 email_template.verification_subject）
	config.GlobalConfig.Register("email_template", &emailTemplateSetting)
}

// GetEmailTemplateSetting 返回当前邮件模板配置（已合并 DB 覆盖值）。
// 任何空字段都会回退到内置默认模板 —— 保证「管理员留空 = 用默认」，绝不发空邮件。
func GetEmailTemplateSetting() *EmailTemplateSetting {
	merged := emailTemplateSetting
	d := defaultEmailTemplateSetting
	if merged.VerificationSubject == "" {
		merged.VerificationSubject = d.VerificationSubject
	}
	if merged.VerificationBody == "" {
		merged.VerificationBody = d.VerificationBody
	}
	if merged.PasswordResetSubject == "" {
		merged.PasswordResetSubject = d.PasswordResetSubject
	}
	if merged.PasswordResetBody == "" {
		merged.PasswordResetBody = d.PasswordResetBody
	}
	if merged.EmailBindSubject == "" {
		merged.EmailBindSubject = d.EmailBindSubject
	}
	if merged.EmailBindBody == "" {
		merged.EmailBindBody = d.EmailBindBody
	}
	if merged.EmailChangeSubject == "" {
		merged.EmailChangeSubject = d.EmailChangeSubject
	}
	if merged.EmailChangeBody == "" {
		merged.EmailChangeBody = d.EmailChangeBody
	}
	if merged.SecuritySubject == "" {
		merged.SecuritySubject = d.SecuritySubject
	}
	if merged.SecurityBody == "" {
		merged.SecurityBody = d.SecurityBody
	}
	return &merged
}

// GetDefaultEmailTemplateSetting 返回内置默认模板（前端展示参考 / 测试用）。
func GetDefaultEmailTemplateSetting() *EmailTemplateSetting {
	d := defaultEmailTemplateSetting
	return &d
}

// ResetEmailTemplateSetting 恢复默认模板（测试/运维用）。
func ResetEmailTemplateSetting() {
	emailTemplateSetting = defaultEmailTemplateSetting
}
