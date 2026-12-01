package controller

import (
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// ============================================================================
// 邮件模板测试发送（spec 047）
// ============================================================================
//
// 老板需求：「因为我是管理员，需要增加一个测试按钮。点击按钮后可以输入邮箱，
// 模拟发送一封邮件（例如用于测试邮箱验证码）」「设计出的所有模板都需要支持
// 我来进行实际测试」。
//
// 设计要点：
//  1. **只做发送，不落库**：测试不产生任何业务副作用（不写验证码、不发 token），
//     纯粹把「渲染后的模板」发出去让你看效果。这是关键 —— 否则管理员测试一次
//     就污染了真实流程的验证码记录。
//  2. **支持全部 5 个场景**：verification / password_reset / email_bind /
//     email_change / security。每个场景用自己的模板 + 一组贴近真实的示例变量。
//  3. **变量可覆盖**：请求可以带 `vars` 覆盖示例变量（比如把验证码改成你想要的），
//     方便你测试「验证码显示效果」「长邮箱换行」这类边界。
//  4. **返回渲染后的 HTML**：这样前端可以直接在弹窗里预览「这封信长什么样」，
//     不必真的去收件箱看（也避免 SMTP 没配好时无法验证模板）。
//  5. **权限**：仅 root（在路由层已加 RootAuth）。

// emailTestScenarios 支持的测试场景。
//
// 顺序即前端下拉框的展示顺序，按「用户最常遇到」排列。
var emailTestScenarios = []string{
	"verification",
	"password_reset",
	"email_bind",
	"email_change",
	"security",
}

type emailTestRequest struct {
	// To 收件邮箱（必填）
	To string `json:"to"`
	// Scenario 场景，见 emailTestScenarios；缺省 verification
	Scenario string `json:"scenario"`
	// Vars 覆盖示例变量（可选）。未提供的用内置示例值。
	Vars map[string]string `json:"vars"`
	// PreviewOnly 为 true 时只渲染不发送（前端预览用）
	PreviewOnly bool `json:"preview_only"`
}

// GetEmailTestScenarios 返回可测试的邮件场景清单（供前端下拉框渲染）。
func GetEmailTestScenarios(c *gin.Context) {
	common.ApiSuccess(c, gin.H{"scenarios": emailTestScenarios})
}

// SendTestEmail 发送一封测试邮件（仅 root）。
//
// 行为：
//   - 按 scenario 选模板 → 用示例变量渲染 → 套上品牌外壳 → 发送
//   - preview_only=true 时只返回渲染结果，不发信
//
// 返回：{ subject, html, sent, scenario }
func SendTestEmail(c *gin.Context) {
	var req emailTestRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "请求格式不正确")
		return
	}

	to := strings.TrimSpace(req.To)
	if to == "" {
		common.ApiErrorMsg(c, "请填写收件邮箱")
		return
	}
	// 基础格式校验：不做严格的 RFC 校验（那会误杀合法但少见的地址），
	// 只保证「看起来像邮箱」，真正的校验交给 SMTP 服务器。
	if !strings.Contains(to, "@") || strings.ContainsAny(to, " \t\r\n") {
		common.ApiErrorMsg(c, "邮箱格式不正确")
		return
	}

	scenario := strings.TrimSpace(req.Scenario)
	if scenario == "" {
		scenario = "verification"
	}
	valid := false
	for _, s := range emailTestScenarios {
		if s == scenario {
			valid = true
			break
		}
	}
	if !valid {
		common.ApiErrorMsg(c, "未知的测试场景")
		return
	}

	tpl := operation_setting.GetEmailTemplateSetting()

	// 各场景的「示例变量」——刻意贴近真实数据（含站点名、验证码、链接、
	// 新旧邮箱等），这样渲染出来的效果就是用户真实会收到的样子。
	//
	// 为什么示例验证码用 123456：一眼能看出这是测试邮件，
	// 避免和真实验证码混淆（防止管理员误把测试码当真实码使用）。
	baseVars := map[string]string{
		"site_name":       common.SystemName,
		"email":           to,
		"username":        "demo-user",
		"code":            "123456",
		"expires_minutes": "10",
		"link":            "https://example.com/reset?token=demo-token-for-preview",
		"old_email":       "old@example.com",
		"new_email":       to,
		"time":            "2026-01-01 12:00:00",
		"event":           "密码已修改",
	}
	// 允许请求方覆盖（测边界值时有用）
	for k, v := range req.Vars {
		key := strings.TrimSpace(k)
		if key == "" {
			continue
		}
		baseVars[key] = v
	}

	var subjectTpl, bodyTpl string
	switch scenario {
	case "verification":
		subjectTpl, bodyTpl = tpl.VerificationSubject, tpl.VerificationBody
	case "password_reset":
		subjectTpl, bodyTpl = tpl.PasswordResetSubject, tpl.PasswordResetBody
	case "email_bind":
		subjectTpl, bodyTpl = tpl.EmailBindSubject, tpl.EmailBindBody
	case "email_change":
		subjectTpl, bodyTpl = tpl.EmailChangeSubject, tpl.EmailChangeBody
	case "security":
		subjectTpl, bodyTpl = tpl.SecuritySubject, tpl.SecurityBody
	}

	subject := common.RenderEmailTemplate(subjectTpl, baseVars)
	bodyFragment := common.RenderEmailTemplate(bodyTpl, baseVars)
	// 套上统一的品牌外壳（页头 / 白色卡片 / 页脚）。
	// 详见 common/email_layout.go 的布局说明。
	htmlDoc := common.WrapEmailHTML(common.SystemName, bodyFragment)

	if req.PreviewOnly {
		common.ApiSuccess(c, gin.H{
			"subject":  subject,
			"html":     htmlDoc,
			"sent":     false,
			"scenario": scenario,
			"to":       to,
		})
		return
	}

	if err := common.SendEmail(subject, to, htmlDoc); err != nil {
		// 把 SMTP 的真实错误原样带回（老板要排查配置问题，模糊的
		// "发送失败" 没有价值）。同时用 ApiErrorMsg 让前端 toast 显示出来。
		common.ApiErrorMsg(c, fmt.Sprintf("发送失败：%v", err))
		return
	}

	logger.LogInfo(c, fmt.Sprintf("admin %d sent test email (%s) to %s", c.GetInt("id"), scenario, to))
	recordManageAudit(c, "email.test_send", map[string]any{
		"to":       to,
		"scenario": scenario,
	})

	common.ApiSuccess(c, gin.H{
		"subject":  subject,
		"html":     htmlDoc,
		"sent":     true,
		"scenario": scenario,
		"to":       to,
	})
}
