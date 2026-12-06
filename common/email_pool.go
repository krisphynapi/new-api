package common

import (
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"net/smtp"
	"strings"
	"time"
)

// EmailAccountOption 发信账号池里的一个账号（spec 294）。
// provider 为 "smtp" 或 "resend"。空时按 smtp 处理。
type EmailAccountOption struct {
	Label      string `json:"label"`
	Provider   string `json:"provider"`
	Server     string `json:"server"`
	Port       int    `json:"port"`
	Account    string `json:"account"`
	Token      string `json:"token"`
	From       string `json:"from"`
	SSL        bool   `json:"ssl"`
	StartTLS   bool   `json:"start_tls"`
	SkipVerify bool   `json:"skip_verify"`
	ForceLogin bool   `json:"force_login"`
	ResendKey  string `json:"resend_key"`
	ResendFrom string `json:"resend_from"`
}

// emailPoolRotate 轮换游标：每次发送成功后前移，实现「轮流发送」。
var emailPoolRotate uint64

// authSupportsPlain 判断服务器 EHLO 的 AUTH 扩展里是否含 PLAIN。
func authSupportsPlain(client *smtp.Client, mech string) bool {
	_, params := client.Extension("AUTH")
	for _, p := range strings.Fields(params) {
		if strings.EqualFold(p, mech) {
			return true
		}
	}
	return false
}

// domainFromEmail 取发件邮箱的域名作为 EHLO/HELO 名；取不到用 fallback。
func domainFromEmail(email, fallback string) string {
	if idx := strings.Split(email, "@"); len(idx) == 2 && idx[1] != "" {
		return idx[1]
	}
	return fallback
}

// GetEmailAccountPool 读取并解析发信账号池配置。解析失败或为空返回 nil。
func GetEmailAccountPool() []EmailAccountOption {
	OptionMapRWMutex.RLock()
	raw := OptionMap["EmailAccountPool"]
	provider := OptionMap["EmailProvider"]
	resendKey := OptionMap["ResendApiKey"]
	resendFrom := OptionMap["ResendFrom"]
	OptionMapRWMutex.RUnlock()
	raw = strings.TrimSpace(raw)
	var pool []EmailAccountOption
	if raw != "" && raw != "[]" {
		if err := Unmarshal([]byte(raw), &pool); err != nil {
			SysError("解析发信账号池失败: " + err.Error())
			pool = nil
		}
	}
	out := make([]EmailAccountOption, 0, len(pool))
	for _, a := range pool {
		out = append(out, a)
	}
	if len(out) > 0 {
		return out
	}

	// 兼容迁移：池为空时，用旧的单账号 SMTP / Resend 配置动态构造一条账号，
	// 避免存量配置在合并后失效。不写回 DB，读取时即时映射。
	legacy := legacyAccountFromOptions(provider, resendKey, resendFrom)
	if legacy != nil {
		return []EmailAccountOption{*legacy}
	}
	return nil
}

// legacyAccountFromOptions 把旧的单账号配置转换为池账号。
func legacyAccountFromOptions(provider, resendKey, resendFrom string) *EmailAccountOption {
	if strings.EqualFold(strings.TrimSpace(provider), "resend") {
		if resendKey == "" {
			return nil
		}
		return &EmailAccountOption{
			Label:      "Legacy Resend",
			Provider:   "resend",
			Account:    resendFrom,
			From:       resendFrom,
			ResendKey:  resendKey,
			ResendFrom: resendFrom,
		}
	}
	// smtp（含空 provider 的存量安装）
	if SMTPServer == "" && SMTPAccount == "" {
		return nil
	}
	from := SMTPFrom
	if from == "" {
		from = SMTPAccount
	}
	return &EmailAccountOption{
		Label:      "Legacy SMTP",
		Provider:   "smtp",
		Server:     SMTPServer,
		Port:       SMTPPort,
		Account:    SMTPAccount,
		Token:      SMTPToken,
		From:       from,
		SSL:        SMTPSSLEnabled,
		StartTLS:   SMTPStartTLSEnabled,
		SkipVerify: SMTPInsecureSkipVerify,
		ForceLogin: SMTPForceAuthLogin,
	}
}

// sendViaSMTPAccount 用指定账号参数发送一封 HTML 邮件（自包含，不读全局 SMTP 变量）。
func sendViaSMTPAccount(a EmailAccountOption, subject, receiver, content string) error {
	if a.Server == "" && a.Account == "" {
		return fmt.Errorf("SMTP 账号未配置")
	}
	from := a.From
	if from == "" {
		from = a.Account
	}
	port := a.Port
	if port == 0 {
		port = 465
	}
	server := a.Server
	skipVerify := a.SkipVerify || SMTPInsecureSkipVerify

	tlsCfg := &tls.Config{ServerName: server, InsecureSkipVerify: skipVerify} // #nosec G402 -- admin-controlled.

	addr := fmt.Sprintf("%s:%d", server, port)
	useSSL := a.SSL || (port == 465 && !a.StartTLS)

	domain := domainFromEmail(from, server)
	var client *smtp.Client
	var err error
	if useSSL {
		conn, e := tls.Dial("tcp", addr, tlsCfg)
		if e != nil {
			return e
		}
		client, err = smtp.NewClient(conn, server)
		if err != nil {
			_ = conn.Close()
			return err
		}
		if e := client.Hello(domain); e != nil {
			_ = client.Close()
			return e
		}
	} else {
		client, err = smtp.Dial(addr)
		if err != nil {
			return err
		}
		// 部分邮件服务商（如 QQ）会校验 EHLO/HELO 域名；同时 Go net/smtp 要求 Hello 必须在 Extension/StartTLS 之前。
		if e := client.Hello(domain); e != nil {
			_ = client.Close()
			return e
		}
		if a.StartTLS {
			if ok, _ := client.Extension("STARTTLS"); !ok {
				_ = client.Close()
				return fmt.Errorf("SMTP server does not support STARTTLS")
			}
			if e := client.StartTLS(tlsCfg); e != nil {
				_ = client.Close()
				return e
			}
		}
	}
	defer client.Close()

	if a.Account != "" && a.Token != "" {
		// 优先 PLAIN（覆盖面最广，QQ/163 等国内邮箱均支持）；不支持时回退自动认证。
		if ok, _ := client.Extension("AUTH"); ok && authSupportsPlain(client, "PLAIN") {
			err = client.Auth(smtp.PlainAuth("", a.Account, a.Token, server))
		} else {
			err = client.Auth(AutoSMTPAuthForServer(a.Account, a.Token, server))
		}
		if err != nil {
			return err
		}
	}

	msgID := fmt.Sprintf("<%d.%s@%s>", time.Now().UnixNano(), GetRandomString(12), domain)
	encodedSubject := fmt.Sprintf("=?UTF-8?B?%s?=", base64.StdEncoding.EncodeToString([]byte(subject)))
	mail := []byte(fmt.Sprintf("To: %s\r\n"+
		"From: %s <%s>\r\n"+
		"Subject: %s\r\n"+
		"Date: %s\r\n"+
		"Message-ID: %s\r\n"+
		"Content-Type: text/html; charset=UTF-8\r\n\r\n%s\r\n",
		receiver, SystemName, from, encodedSubject, time.Now().Format(time.RFC1123Z), msgID, content))

	if err = client.Mail(from); err != nil {
		return err
	}
	for r := range strings.SplitSeq(receiver, ";") {
		r = strings.TrimSpace(r)
		if r == "" {
			continue
		}
		if err = client.Rcpt(r); err != nil {
			return err
		}
	}
	w, err := client.Data()
	if err != nil {
		return err
	}
	if _, err = w.Write(mail); err != nil {
		return err
	}
	if err = w.Close(); err != nil {
		return err
	}
	return client.Quit()
}

// SendEmailPoolHook 仅供测试注入：非 nil 时代替真实投递，返回 error 模拟失败。
var SendEmailPoolHook func(acc EmailAccountOption, subject, receiver, content string) error

// sendViaAccount 用池里某个账号发送（按 provider 分派）。
func sendViaAccount(a EmailAccountOption, subject, receiver, content string) error {
	if SendEmailPoolHook != nil {
		return SendEmailPoolHook(a, subject, receiver, content)
	}
	if a.Provider == "resend" {
		return sendResendEmail(a.ResendKey, a.ResendFrom, subject, receiver, content)
	}
	return sendViaSMTPAccount(a, subject, receiver, content)
}

// SendEmailWithPool 发信账号池轮换发送：轮流起点 + 任意错误回退到下一个账号，
// 全部失败才返回聚合错误。pool 为空时返回 (false, nil) 由调用方走单账号逻辑。
func SendEmailWithPool(pool []EmailAccountOption, subject, receiver, content string) (bool, error) {
	if len(pool) == 0 {
		return false, nil
	}
	n := len(pool)
	start := int(emailPoolRotate % uint64(n)) //nolint:gosec -- bounded by n>0.
	var errs []string
	for i := 0; i < n; i++ {
		idx := (start + i) % n
		acc := pool[idx]
		label := acc.Label
		if label == "" {
			label = acc.Account
		}
		if err := sendViaAccount(acc, subject, receiver, content); err != nil {
			SysError(fmt.Sprintf("发信账号[%s]发送失败，切换到下一个: %v", label, err))
			errs = append(errs, fmt.Sprintf("[%s] %s", label, err.Error()))
			continue
		}
		// 成功：游标前移，下一封从下一个账号开始（轮流发送）
		emailPoolRotate++
		return true, nil
	}
	return true, fmt.Errorf("所有发信账号均发送失败: %s", strings.Join(errs, "; "))
}
