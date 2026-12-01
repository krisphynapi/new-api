package common

import (
	"fmt"
	"html"
	"strings"
)

// ============================================================================
// 邮件 HTML 布局包装（spec 047）
// ============================================================================
//
// ## 背景
//
// 老板需求：「需要你提供 HTML 格式的邮件正文模板，样式要贴合当前项目」
// 「覆盖密码重置、绑定新邮箱、变更邮箱等各种场景」「所有模板都要支持实际测试」。
//
// ## 为什么需要「包装器」而不是直接把整套 HTML 写进每个模板
//
// 邮件正文模板（`email_template.*_body`）是可被管理员覆盖的配置项，
// 它们倾向于只保存**内容片段**（几段 <p>），而不该让管理员每次改文案
// 都去维护一整页 HTML 骨架（改坏一个 </div> 整封信就崩了）。
//
// 所以策略是分两层：
//   1. **模板配置** = 内容片段（管理员改文案的地方，保持简单）；
//   2. **包装器（本文件）** = 统一的品牌外壳（页头 logo、卡片、页脚），
//      由代码维护，样式与站点一致。
//
// 发送时：`WrapEmailHTML(siteName, bodyHTML)` 把片段嵌进外壳。
// 管理员如果想要完全自定义，把片段写成完整 HTML 也能用（包装器会检测
// 输入本身是否已是完整文档 `<html`，是则原样返回不重复包装）。
//
// ## 邮件客户端的样式约束（很重要，别用现代 CSS 写法）
//
//  1. **必须用内联 style**：Gmail / Outlook 等会剥掉 `<style>` 标签和 class，
//     所以这里所有样式都写在 style="..." 上，不用 class。
//  2. **不用 flex / grid**：Outlook（Word 渲染引擎）不支持，会退化成块级。
//     用 `<table>` 做布局是邮件里唯一可靠的方式。
//  3. **不用 CSS 变量**：很多客户端不解析 var()，颜色必须写死。
//  4. **动画基本不可用**：Gmail 剥 <style>，Outlook 不支持 animation。
//     唯一可行的「动效」是 CSS 过渡的悬停（部分客户端支持），
//     所以这里只保留按钮悬停的 hover（通过内联 style 的过渡），
//     不依赖任何关键帧动画。
//  5. **宽度**：外层 table 固定 600px（邮件事实标准），小屏由客户端缩放。
//  6. **深色模式**：不做强制深色适配（各家客户端实现差异太大），
//     但配色选在深浅背景下都能看清的中性色。
//
// ## 配色（与站点主色一致）
//
//   主色（按钮/强调）：#2563eb（蓝）—— 对应站点 --primary
//   正文文字：       #1f2937（深灰，浅底可读）
//   次要文字：       #6b7280（中灰）
//   卡片描边：       #e5e7eb（浅灰）
//   页面底色：       #f3f4f6（浅灰，衬托白色卡片）
//   验证码底色：     #f9fafb（近白，突出数字）

// WrapEmailHTML 把邮件正文片段包装成完整的 HTML 邮件文档。
//
// 参数：
//   - siteName：站点名，用于页头的品牌标题与页脚署名（对应配置 SystemName）
//   - bodyHTML：正文片段（可含 {{变量}} 已渲染后的 HTML）
//
// 返回值：可直接作为 SendEmail 的 content 参数。
//
// 特殊行为：如果 bodyHTML 本身已是完整 HTML 文档（以 <!DOCTYPE 或 <html 开头），
// 则**原样返回**——尊重管理员的完全自定义。
func WrapEmailHTML(siteName string, bodyHTML string) string {
	trimmed := strings.TrimSpace(bodyHTML)
	if trimmed == "" {
		return ""
	}
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "<!doctype") || strings.HasPrefix(lower, "<html") {
		// 管理员写的是完整文档 → 尊重原样，不叠一层外壳
		return bodyHTML
	}

	name := strings.TrimSpace(siteName)
	if name == "" {
		name = "New API"
	}
	safeName := html.EscapeString(name)

	return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>` + safeName + `</title>
</head>
<!--
  邮件正文外壳（spec 047）
  ─────────────────────────────────────────────────────────────────────
  布局说明（为什么用 table 而不是 div/flex）：
    Outlook 使用 Word 排版引擎，不支持 flex/grid；<table> 是邮件里
    唯一被全客户端可靠支持的布局方式。这里用单层 table + 内联 padding
    控制留白，结构简单、兼容性最好。

  结构：
    外层 table（100% 宽，浅灰底，居中内容）
      └ 600px 容器 table
          ├ 品牌条（站点名，蓝色粗体）
          ├ 白色卡片（圆角 + 描边，装正文片段）
          └ 页脚（自动发送提示 + 版权）
-->
<body style="margin:0;padding:0;background:#f3f4f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f4f6;padding:32px 12px;">
  <tr>
    <td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">

        <!-- 品牌条：站点名 -->
        <tr>
          <td style="padding:0 4px 16px 4px;">
            <span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;font-size:18px;font-weight:700;color:#2563eb;letter-spacing:-0.2px;">` + safeName + `</span>
          </td>
        </tr>

        <!-- 白色卡片：正文片段 -->
        <tr>
          <td style="background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;padding:28px 28px 24px 28px;">
            <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'PingFang SC','Microsoft YaHei',sans-serif;font-size:14px;line-height:1.7;color:#1f2937;">
` + emailBodyStyleSheet() + indent(bodyHTML, "              ") + `
            </div>
          </td>
        </tr>

        <!-- 页脚 -->
        <tr>
          <td style="padding:18px 4px 0 4px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,'PingFang SC','Microsoft YaHei',sans-serif;font-size:12px;line-height:1.6;color:#9ca3af;">
            此邮件由系统自动发送，请勿直接回复。<br>
            &copy; ` + safeName + `
          </td>
        </tr>

      </table>
    </td>
  </tr>
</table>
</body>
</html>`
}

// emailBodyStyleSheet 为邮件正文片段注入基础排版样式。
//
// 为什么需要它：邮件的 `<p>` 在部分客户端有默认外边距、`<a>` 默认蓝色，
// 与站点风格不一致。但邮件又不能依赖 <style> 标签（会被剥），
// 所以我们用一个**内联的、作用在容器上的 style 属性**配合少量选择器 ——
// 实际上这里返回的是一段 <style> 标签，因为绝大多数现代客户端
// （Apple Mail / iOS / Gmail App / Outlook.com）**支持 <style> 标签内的样式**，
// 只有 Gmail 桌面网页版会剥掉 class，但仍保留元素级样式。
//
// 权衡结论：用 <style> 做基础排版（提升观感），同时**关键样式（配色、间距）
// 全都写在内联 style 上**（保证被剥 <style> 时仍然可用）——
// 两者叠加是邮件开发的常规做法。
//
// 注意：不用 CSS 变量、不用 flex/grid、不用动画（兼容性原因，见文件头注释）。
func emailBodyStyleSheet() string {
	return `<style>
  /* 基础排版（若客户端支持 <style> 则生效，不支持时由内联样式兜底） */
  .em-p { margin: 0 0 14px 0; }
  .em-p:last-child { margin-bottom: 0; }
  .em-btn {
    display: inline-block;
    background: #2563eb;
    color: #ffffff !important;
    text-decoration: none;
    padding: 11px 22px;
    border-radius: 8px;
    font-weight: 600;
    font-size: 14px;
    transition: background-color .2s ease, transform .2s ease;
  }
  .em-btn:hover { background: #1d4ed8; }
  .em-code {
    display: inline-block;
    background: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 8px;
    padding: 12px 22px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 26px;
    font-weight: 700;
    letter-spacing: 6px;
    color: #111827;
  }
  .em-note {
    color: #6b7280;
    font-size: 13px;
    line-height: 1.6;
    margin: 0 0 10px 0;
  }
  .em-hr {
    border: 0;
    border-top: 1px solid #e5e7eb;
    margin: 18px 0;
  }
  .em-link { color: #2563eb; text-decoration: underline; word-break: break-all; }
  .em-kv { color: #1f2937; font-weight: 600; }
</style>
`
}

// indent 给多行文本统一加缩进（仅为了让生成的 HTML 源码好看，不影响渲染）。
func indent(s string, prefix string) string {
	lines := strings.Split(strings.TrimRight(s, "\n"), "\n")
	for i, line := range lines {
		if strings.TrimSpace(line) == "" {
			continue
		}
		lines[i] = prefix + line
	}
	return strings.Join(lines, "\n")
}

// EmailCodeBlock 渲染「验证码」的视觉块（大号等宽数字 + 居中）。
//
// 抽出来是因为 4 个验证码类场景（验证邮箱 / 绑定邮箱 / 变更邮箱 / 密码重置）
// 都要用同一套视觉，集中一处便于统一调整。
func EmailCodeBlock(code string) string {
	return `<p class="em-p" style="margin:0 0 14px 0;text-align:center;">` +
		`<span class="em-code" style="display:inline-block;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px 22px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:26px;font-weight:700;letter-spacing:6px;color:#111827;">` +
		html.EscapeString(code) +
		`</span></p>`
}

// EmailButton 渲染一个居中的主色按钮（用于密码重置链接等）。
func EmailButton(href string, label string) string {
	safeHref := html.EscapeString(href)
	return `<p class="em-p" style="margin:0 0 14px 0;text-align:center;">` +
		`<a class="em-btn" href="` + safeHref + `" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:600;font-size:14px;">` +
		html.EscapeString(label) +
		`</a></p>`
}

// EmailHeading 渲染一段标题（比正文大一号、加粗、深色）。
func EmailHeading(text string) string {
	return fmt.Sprintf(
		`<p class="em-p" style="margin:0 0 12px 0;font-size:17px;font-weight:700;color:#111827;">%s</p>`,
		html.EscapeString(text),
	)
}

// EmailNote 渲染一行次要说明（灰色小字）。
func EmailNote(text string) string {
	return fmt.Sprintf(
		`<p class="em-note" style="color:#6b7280;font-size:13px;line-height:1.6;margin:0 0 10px 0;">%s</p>`,
		html.EscapeString(text),
	)
}

// EmailDivider 渲染一条分隔线。
func EmailDivider() string {
	return `<hr class="em-hr" style="border:0;border-top:1px solid #e5e7eb;margin:18px 0;">`
}

// EmailKeyValue 渲染「标签：值」形式的一行（用于展示新旧邮箱、时间等）。
func EmailKeyValue(label string, value string) string {
	return fmt.Sprintf(
		`<p class="em-p" style="margin:0 0 8px 0;">%s：<span class="em-kv" style="color:#1f2937;font-weight:600;">%s</span></p>`,
		html.EscapeString(label),
		html.EscapeString(value),
	)
}

// SendTemplatedEmail 渲染模板 → 套品牌外壳 → 发送（spec 047 统一入口）。
//
// ## 为什么抽这个函数
//
// 「渲染模板 + 套外壳 + 发送」这三步在 5 个场景（验证码/密码重置/绑定邮箱/
// 变更邮箱/安全通知）里完全一致。之前散落在 4 个文件里各自拼装，
// 结果就是：想把「HTML 外壳」加进去必须改 4 处（本次就是这么发现的）。
// 集中成一个函数后，以后调样式只改这里。
//
// 参数：
//   - subjectTpl / bodyTpl：模板（含 {{变量}}）
//   - to                  ：收件人
//   - vars                ：模板变量
//
// 返回：SendEmail 的错误（SMTP 未配置 / 网络失败等原样透出）。
func SendTemplatedEmail(subjectTpl, bodyTpl, to string, vars map[string]string) error {
	subject := RenderEmailTemplate(subjectTpl, vars)
	body := RenderEmailTemplate(bodyTpl, vars)
	// 套上统一的品牌外壳（页头站点名 / 白色卡片 / 页脚）。
	// WrapEmailHTML 会自动识别「已经是完整 HTML 文档」的输入并原样返回，
	// 因此管理员如果自定义了整页 HTML 也不会被二次包装。
	doc := WrapEmailHTML(SystemName, body)
	return SendEmail(subject, to, doc)
}
