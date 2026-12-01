package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// ============================================================================
// 扫码登录服务端代理（spec 051）
// ============================================================================
//
// ## 背景
//
// New API 的「微信登录」原本只支持一种交互：
//
//	用户在弹窗里**手工输入验证码** → 前端调 GET /api/oauth/wechat?code=xxx
//	→ 后端拿 code 去问 WeChatServerAddress 换 wechat_id
//
// 我们接的是 Simpass（扫码 OTP 服务），希望支持**扫码自动登录**。但存在两个问题：
//
//  1. 拿二维码需要先调 Simpass 的「请求 OTP」接口 —— 原前后端都没有这个入口；
//  2. 扫码结果需要**轮询确认**，前端才能知道"用户扫完了"，进而触发登录。
//
// 而 Simpass 适配服务只监听 127.0.0.1（不接受公网直连），且需要单独的
// 授权 token —— 因此**不能让浏览器直接调适配服务**，必须由后端做一层代理。
//
// ## 本文件提供的两个接口（均为公开、无需登录）
//
//	GET /api/oauth/wechat/qrcode        生成扫码会话，返回二维码内容 + otp_id
//	GET /api/oauth/wechat/status?code=  查询扫码状态（前端轮询）
//
// ## 安全考虑
//
//  - 两个接口都加了 CriticalRateLimit（防止刷二维码消耗上游额度）；
//  - otp_id 由上游生成（UUID），不可预测，且 5 分钟即过期；
//  - 适配服务的地址与 token 只存在服务端配置里，**绝不回传前端**；
//  - 上游返回的错误信息做了截断，避免把内部细节全透出去。

// wechatAdapterTimeout 调用适配服务的超时。
//
// 为什么给 20 秒：适配服务的 qrcode 接口需要同步等 Simpass 生成 OTP
// （实测 ~1s，留足余量）；status 接口是「快速查询」不阻塞，也够用。
// 注意**不能**用 70 秒 —— 那是适配服务内部等扫码的上限，
// 前端轮询接口必须快速返回。
const wechatAdapterTimeout = 20 * time.Second

// callWeChatAdapter 调用 Simpass 适配服务。
//
// path 例：/api/wechat/qrcode 或 /api/wechat/status?code=xxx
func callWeChatAdapter(path string) (map[string]any, error) {
	base := strings.TrimSpace(common.WeChatServerAddress)
	if base == "" {
		return nil, errors.New("扫码服务未配置")
	}
	base = strings.TrimRight(base, "/")
	if !strings.HasPrefix(base, "http://") && !strings.HasPrefix(base, "https://") {
		base = "http://" + base
	}

	req, err := http.NewRequest("GET", base+path, nil)
	if err != nil {
		return nil, err
	}
	// 适配服务用共享 token 鉴权（对应 New API 的 WeChatServerToken）
	if tok := strings.TrimSpace(common.WeChatServerToken); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	client := &http.Client{Timeout: wechatAdapterTimeout}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("连接扫码服务失败：%w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, errors.New("扫码服务鉴权失败，请检查 WeChatServerToken 配置")
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("扫码服务返回 HTTP %d", resp.StatusCode)
	}

	var out map[string]any
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, errors.New("扫码服务返回格式异常")
	}
	return out, nil
}

// WeChatQRCode 生成扫码登录的二维码（spec 051）。
//
// 返回：
//
//	{ success, message, data: { otp_id, qr_content, expires_in } }
//
// 前端拿到 qr_content 后自行渲染二维码（例如用 qrcode 库画成 canvas/img）。
// 之所以返回**内容**而不是图片：内容可以前端渲染成任意尺寸，更清晰；
// 而且免去了后端生成图片的依赖。
func WeChatQRCode(c *gin.Context) {
	if !common.WeChatAuthEnabled {
		common.ApiErrorMsg(c, "管理员未开启通过微信登录以及注册")
		return
	}

	resp, err := callWeChatAdapter("/api/wechat/qrcode")
	if err != nil {
		logger.LogWarn(c.Request.Context(), "wechat qrcode failed: "+err.Error())
		common.ApiErrorMsg(c, err.Error())
		return
	}
	if ok, _ := resp["success"].(bool); !ok {
		msg, _ := resp["message"].(string)
		if msg == "" {
			msg = "生成二维码失败"
		}
		common.ApiErrorMsg(c, truncateForClient(msg, 200))
		return
	}

	common.ApiSuccess(c, resp["data"])
}

// WeChatScanStatus 查询扫码状态（spec 051，前端轮询用）。
//
// 查询参数 code = 上一步返回的 otp_id。
//
// 返回：
//
//	{ success, message, data: { status: pending|verified|rejected, wechat_id } }
//
// 说明：verified 时 wechat_id 会被前端拿去调 /api/oauth/wechat 完成登录。
// 也可以直接把 otp_id 当 code 传过去（后端会再查一次 —— 那一步会命中
// 适配服务的缓存，秒回）。
func WeChatScanStatus(c *gin.Context) {
	if !common.WeChatAuthEnabled {
		common.ApiErrorMsg(c, "管理员未开启通过微信登录以及注册")
		return
	}

	code := strings.TrimSpace(c.Query("code"))
	if code == "" {
		common.ApiErrorMsg(c, "缺少 code 参数")
		return
	}

	resp, err := callWeChatAdapter("/api/wechat/status?code=" + url.QueryEscape(code))
	if err != nil {
		logger.LogWarn(c.Request.Context(), "wechat status failed: "+err.Error())
		common.ApiErrorMsg(c, err.Error())
		return
	}
	if ok, _ := resp["success"].(bool); !ok {
		msg, _ := resp["message"].(string)
		if msg == "" {
			msg = "查询失败"
		}
		common.ApiErrorMsg(c, truncateForClient(msg, 200))
		return
	}

	common.ApiSuccess(c, resp["data"])
}

// truncateForClient 截断回传给前端的外部错误信息。
//
// 为什么要截断：上游（Simpass）的错误信息可能很长（含请求 id、文档链接），
// 直接透出既难看又可能泄露内部信息。保留前 N 个字符足够定位问题。
func truncateForClient(s string, maxRunes int) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "操作失败"
	}
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes]) + "…"
}

// WeChatRegisterPrebind 签发「注册前微信预绑定」票据（spec 243）。
//
// 背景：注册流程要求先绑定第三方账号（RegisterOAuthRequired）。此前只有
// GitHub / Telegram 这类 OAuth 渠道能在注册时预绑定，微信走扫码登录没有
// OAuth 弹窗，导致注册页只能提示「微信要在注册完之后才能绑定」——
// 与「注册必须绑定」的硬拦截自相矛盾，用户卡在注册这一步。
//
// 这里补上微信：前端扫码 → 轮询 /status 拿到 wechat_id → 调本接口，
// 由后端签发与 OAuth 预绑定同构的 register_ticket，注册时随表单提交，
// 服务端凭票建号并直接写入微信绑定。
func WeChatRegisterPrebind(c *gin.Context) {
	if !common.WeChatAuthEnabled {
		common.ApiErrorMsg(c, "管理员未开启通过微信登录以及注册")
		return
	}
	code := strings.TrimSpace(c.Query("code"))
	if code == "" {
		common.ApiErrorMsg(c, "缺少 code 参数")
		return
	}
	resp, err := callWeChatAdapter("/api/wechat/status?code=" + url.QueryEscape(code))
	if err != nil {
		logger.LogWarn(c.Request.Context(), "wechat register prebind failed: "+err.Error())
		common.ApiErrorMsg(c, err.Error())
		return
	}
	if ok, _ := resp["success"].(bool); !ok {
		msg, _ := resp["message"].(string)
		if msg == "" {
			msg = "微信扫码校验失败"
		}
		common.ApiErrorMsg(c, truncateForClient(msg, 200))
		return
	}
	data, _ := resp["data"].(map[string]any)
	status, _ := data["status"].(string)
	if status != "verified" {
		common.ApiErrorMsg(c, "微信尚未完成扫码")
		return
	}
	wechatID, _ := data["wechat_id"].(string)
	wechatID = strings.TrimSpace(wechatID)
	if wechatID == "" {
		common.ApiErrorMsg(c, "微信扫码结果不完整，请重试")
		return
	}
	// 该微信已被其它账号绑定时直接拒绝，避免注册后才失败。
	if model.IsWeChatIdAlreadyTaken(wechatID) {
		common.ApiErrorMsg(c, "该微信已绑定其它用户，请换一个账号")
		return
	}
	payload, _ := common.Marshal(map[string]any{
		"provider":         "wechat",
		"provider_user_id": wechatID,
	})
	ticket, _, err := model.CreateAuthFlow(model.AuthFlowCreate{
		Purpose:   model.AuthFlowPurposeRegisterPrebind,
		Provider:  "wechat",
		Intent:    model.AuthFlowIntentRegisterPrebind,
		Payload:   string(payload),
		ExpiresAt: time.Now().Add(10 * time.Minute),
	})
	if err != nil {
		writeSecurityOperationError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"register_ticket": ticket,
		"provider":        "wechat",
		"expires_in":      600,
	})
}
