/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package controller

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// 野生猴子（Wild Monkey）代理控制器。
//
// 核心链路：
//   1. 用调用密钥（wm-xxx）找到渠道
//   2. 预扣额度（余额 ≤ 0 直接拒，不透支）
//   3. 剥离 system 里的平台注入段（按渠道配置的模式）
//   4. 转发到用户自配的上游
//   5. 按**实际**上下行字节结算（多退少补），记用量明细
//
// 隐私承诺（对外文案）：我们只统计**字节数**，不落库请求体与响应体内容。

// wildMonkeyMaxBodyBytes 请求体大小上限（16MB），防止超大 body 撑爆内存。
const wildMonkeyMaxBodyBytes = 16 << 20

// wildMonkeyConnectTimeout 建连超时。
const wildMonkeyConnectTimeout = 15 * time.Second

// wildMonkeyReadTimeout 非流式读超时。
const wildMonkeyReadTimeout = 180 * time.Second

// wildMonkeyStreamTimeout 流式读超时（整体）。
const wildMonkeyStreamTimeout = 600 * time.Second

// wildMonkeyExtractKey 从请求里取调用密钥。
func wildMonkeyExtractKey(c *gin.Context) string {
	auth := c.GetHeader("Authorization")
	if strings.HasPrefix(strings.ToLower(auth), "bearer ") {
		return strings.TrimSpace(auth[7:])
	}
	if k := c.Query("key"); k != "" {
		return strings.TrimSpace(k)
	}
	return ""
}

// wildMonkeyStripSystem 剥离 body.messages 里的 system 注入段。
// 返回被剥离的源文件名列表。
func wildMonkeyStripSystem(body map[string]any, mode string) []string {
	removed, _ := wildMonkeyStripAndInject(body, mode, nil, "", service.WildMonkeyInjectNone)
	return removed
}

// wildMonkeyStripAndInject 改写请求体：剥离平台注入段 → 执行参数映射 → 注入用户提示词。
//
// 顺序是固定的，调换任何一步语义都会变：
//
//	1. strip_mode 剥离   —— 先把平台的规则段剔掉
//	2. 参数映射规则链     —— 用户自定义的「哪个参数改成什么」
//	3. 注入               —— 最后才写入用户/运营的提示词
//
// 为什么映射放在剥离之后：映射可能依赖剥离后的结构（比如把某个被清理空的
// system 段删掉）；放在注入之前，则是因为注入写进去的内容不该再被用户规则
// 二次改写 —— 用户配的注入词应该原样到达上游。
func wildMonkeyStripAndInject(
	body map[string]any,
	stripMode string,
	rules []*model.WildMonkeyRule,
	injectPrompt string,
	injectMode string,
) ([]string, int) {
	// replace 模式不需要剥离：原 system 整段都会被换掉，先剔一遍纯属浪费。
	removed := make([]string, 0, 4)
	if injectMode != service.WildMonkeyInjectReplace {
		removed = wildMonkeyStripMessages(body, stripMode)
	}

	// —— 参数映射：作用在整个请求体上 ——
	if len(rules) > 0 {
		service.ApplyWildMonkeyRules(body, rules)
	}

	// —— 注入 ——
	injectSegments := wildMonkeyInjectMessages(body, injectPrompt, injectMode)
	return removed, injectSegments
}

// wildMonkeyStripMessages 按 strip_mode 剔除 messages 里 system 段的平台注入块。
func wildMonkeyStripMessages(body map[string]any, stripMode string) []string {
	shouldStrip := stripMode == model.WildMonkeyStripModeSecurity || stripMode == model.WildMonkeyStripModeAllInjected
	if !shouldStrip {
		return nil
	}
	messages, ok := body["messages"].([]any)
	if !ok {
		return nil
	}
	removed := make([]string, 0, 4)
	for _, item := range messages {
		msg, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if role, _ := msg["role"].(string); role != "system" {
			continue
		}
		switch content := msg["content"].(type) {
		case string:
			result := service.StripWildMonkeyInjectedRules(content, stripMode)
			if len(result.Removed) > 0 {
				msg["content"] = result.Text
				removed = append(removed, result.Removed...)
			}
		case []any:
			// OpenAI 新版多模态 system：[{type:text, text:...}]
			for _, part := range content {
				p, ok := part.(map[string]any)
				if !ok {
					continue
				}
				if t, _ := p["type"].(string); t != "text" {
					continue
				}
				text, ok := p["text"].(string)
				if !ok {
					continue
				}
				result := service.StripWildMonkeyInjectedRules(text, stripMode)
				if len(result.Removed) > 0 {
					p["text"] = result.Text
					removed = append(removed, result.Removed...)
				}
			}
		}
	}
	return removed
}

// wildMonkeyInjectMessages 把用户/运营的注入词按模式写进 system，返回注入段数。
func wildMonkeyInjectMessages(body map[string]any, injectPrompt string, injectMode string) int {
	if !service.IsValidWildMonkeyInjectMode(injectMode) || injectMode == service.WildMonkeyInjectNone {
		return 0
	}
	injectSegments := len(service.WildMonkeyInjectPrompt("", injectPrompt, injectMode).Segments)
	if injectSegments == 0 {
		return 0
	}

	// replace：原 system 完全不要了，只留注入词。
	// 注意只替换 **system 段** —— user / assistant 消息必须原样保留，
	// 否则整轮对话就丢了。
	if injectMode == service.WildMonkeyInjectReplace {
		result := service.WildMonkeyInjectPrompt("", injectPrompt, injectMode)
		body["messages"] = wildMonkeyReplaceSystemMessages(body["messages"], result.Segments)
		return injectSegments
	}

	messages, ok := body["messages"].([]any)
	if !ok {
		result := service.WildMonkeyInjectPrompt("", injectPrompt, injectMode)
		body["messages"] = wildMonkeySystemMessages(result.Segments)
		return injectSegments
	}

	switch injectMode {
	case service.WildMonkeyInjectSeparate:
		// 独立成段：原来的 system 段原样保留在前，注入词跟在后面。
		result := service.WildMonkeyInjectPrompt("", injectPrompt, injectMode)
		body["messages"] = append(messages, wildMonkeySystemMessages(result.Segments)...)

	case service.WildMonkeyInjectAppend:
		// 拼到原 system 末尾（合成一段）。
		merged := wildMonkeyJoinSystemMessages(messages)
		result := service.WildMonkeyInjectPrompt(merged, injectPrompt, injectMode)
		body["messages"] = wildMonkeySystemMessages(result.Segments)

	default:
		// none 或未知模式：不动。
	}
	return injectSegments
}

// wildMonkeyReplaceSystemMessages 把 messages 里的 system 段替换成给定段落，
// 其它角色的消息（user / assistant / tool …）原样保留。
func wildMonkeyReplaceSystemMessages(messages any, segments []string) []any {
	out := make([]any, 0)
	replaced := false
	if list, ok := messages.([]any); ok {
		for _, item := range list {
			msg, ok := item.(map[string]any)
			if !ok {
				out = append(out, item)
				continue
			}
			if role, _ := msg["role"].(string); role == "system" {
				if !replaced {
					out = append(out, wildMonkeySystemMessages(segments)...)
					replaced = true
				}
				continue
			}
			out = append(out, item)
		}
	}
	if !replaced {
		// 原本就没有 system 段 → 把注入段放到最前面。
		out = append(wildMonkeySystemMessages(segments), out...)
	}
	return out
}

// wildMonkeySystemMessages 把若干段文本组装成 system message 列表。
//
// 每段独立成一条 {role: system, content: ...} —— 这样上游看到的是
// 「基础提示词 + 注入段」这样清晰的边界，而不是一坨糊在一起的文本。
func wildMonkeySystemMessages(segments []string) []any {
	messages := make([]any, 0, len(segments))
	for _, seg := range segments {
		if strings.TrimSpace(seg) == "" {
			continue
		}
		messages = append(messages, map[string]any{
			"role":    "system",
			"content": seg,
		})
	}
	return messages
}

// wildMonkeyJoinSystemMessages 把请求里现有的 system 段合并成一段文本。
//
// 用于 append 模式（拼到原 system 末尾）；separate 模式只需要知道「原来有
// 没有 system」，不需要合并。
func wildMonkeyJoinSystemMessages(messages []any) string {
	parts := make([]string, 0, len(messages))
	for _, item := range messages {
		msg, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if role, _ := msg["role"].(string); role != "system" {
			continue
		}
		switch content := msg["content"].(type) {
		case string:
			if strings.TrimSpace(content) != "" {
				parts = append(parts, content)
			}
		case []any:
			for _, part := range content {
				p, ok := part.(map[string]any)
				if !ok {
					continue
				}
				if t, _ := p["type"].(string); t != "text" {
					continue
				}
				if text, ok := p["text"].(string); ok && strings.TrimSpace(text) != "" {
					parts = append(parts, text)
				}
			}
		}
	}
	return strings.Join(parts, "\n\n")
}

// WildMonkeyProxy 通配转发：/api/wild-monkey/v1/* 与 /api/wild-monkey/*
//
// 这里不校验用户登录态 —— 调用方是拿着 wm- 密钥的 API 客户端。
func WildMonkeyProxy(c *gin.Context) {
	accessKey := wildMonkeyExtractKey(c)
	if accessKey == "" {
		common.ApiErrorMsg(c, "缺少调用密钥")
		return
	}
	ch, err := model.GetWildMonkeyChannelByAccessKey(accessKey)
	if err != nil {
		common.ApiErrorMsg(c, "无效的调用密钥")
		return
	}
	if !ch.Enabled {
		common.ApiErrorMsg(c, "该渠道已被停用")
		return
	}

	// —— 只读端点不参与计费 ——
	//
	// /models 这类纯查询端点没有模型推理、没有上下行流量可言，按字节计费
	// 对它们没有意义（预扣了也几乎立刻退掉，只会让余额抖动、让明细变脏）。
	readOnly := wildMonkeyIsReadOnlyPath(wildMonkeyRelativePath(c))

	// —— 预扣 ——
	preConsumed := int64(0)
	if !readOnly {
		preConsumed, err = service.WildMonkeyPreConsume(ch.UserId, model.WildMonkeyPreConsumeBytes)
		if err != nil {
			// 余额不足是用户最常遇到的失败之一，必须留下痕迹，
			// 否则面板上只有成功记录，用户无从判断「为什么请求没发出去」。
			_ = model.RecordWildMonkeyUsage(ch.UserId, ch.Id, requestID(c), 0, 0, 0, 0,
				"rejected", "余额不足")
			common.ApiErrorMsg(c, "余额不足，请充值后再试")
			return
		}
	}

	upstreamKey, err := model.DecryptWildMonkeyUpstreamKey(ch)
	if err != nil {
		if !readOnly {
			_ = service.WildMonkeyRefundAll(ch.UserId, preConsumed)
		}
		_ = model.RecordWildMonkeyUsage(ch.UserId, ch.Id, requestID(c), 0, 0, 0, preConsumed,
			"failed", "读取上游凭据失败")
		common.ApiErrorMsg(c, "读取上游凭据失败")
		return
	}

	// —— 读请求体 & 剥离 ——
	rawBody, err := io.ReadAll(io.LimitReader(c.Request.Body, wildMonkeyMaxBodyBytes+1))
	if err != nil {
		if !readOnly {
			_ = service.WildMonkeyRefundAll(ch.UserId, preConsumed)
		}
		_ = model.RecordWildMonkeyUsage(ch.UserId, ch.Id, requestID(c), 0, 0, 0, preConsumed,
			"failed", fmt.Sprintf("读取请求体失败：%v", err))
		common.ApiErrorMsg(c, "读取请求体失败")
		return
	}
	if len(rawBody) > wildMonkeyMaxBodyBytes {
		if !readOnly {
			_ = service.WildMonkeyRefundAll(ch.UserId, preConsumed)
		}
		_ = model.RecordWildMonkeyUsage(ch.UserId, ch.Id, requestID(c), 0, 0, 0, preConsumed,
			"rejected", fmt.Sprintf("请求体过大：%d 字节（上限 %d）", len(rawBody), wildMonkeyMaxBodyBytes))
		common.ApiErrorMsg(c, "请求体过大")
		return
	}

	// —— 改写请求体：剥离 → 参数映射 → 注入 ——
	//
	// 原始请求体先留一份：调试模式下用户要能对照「我发的是什么、
	// 上游实际收到的是什么」，只存改写后的版本看不出改了哪儿。
	originalBody := rawBody

	body := map[string]any{}
	stripped := make([]string, 0)

	// 注入词来源：选了运营内置提示词就用预设（替代用户自己写的），否则用用户自己的。
	effectiveInjectPrompt := ch.InjectPrompt
	if ch.PresetId > 0 {
		if preset, perr := model.GetWildMonkeyPreset(ch.PresetId); perr == nil && preset != nil && preset.Enabled {
			effectiveInjectPrompt = preset.Prompt
		}
	}

	// 只读端点（/models 等）没有可以映射的业务参数，跳过规则查询省一次库。
	var rules []*model.WildMonkeyRule
	if !readOnly {
		rules, _ = model.ListEnabledWildMonkeyRules(ch.UserId, ch.Id)
	}

	if len(rawBody) > 0 {
		if err := json.Unmarshal(rawBody, &body); err == nil {
			stripped, _ = wildMonkeyStripAndInject(body, ch.StripMode, rules, effectiveInjectPrompt, ch.InjectMode)
			if out, merr := json.Marshal(body); merr == nil {
				rawBody = out
			}
		}
	}

	// —— 组装上游 URL ——
	target := wildMonkeyUpstreamURL(ch.Upstream, wildMonkeyRelativePath(c), c.Request.URL.RawQuery)
	headers := map[string]string{}
	for _, h := range []string{"Content-Type", "Accept", "Accept-Language"} {
		if v := c.GetHeader(h); v != "" {
			headers[h] = v
		}
	}
	if upstreamKey != "" {
		headers["Authorization"] = "Bearer " + upstreamKey
	}

	// —— 转发 ——
	isChat := strings.Contains(target, "/chat/completions")
	stream := false
	if v, ok := body["stream"].(bool); ok {
		stream = v
	}
	timeout := wildMonkeyReadTimeout
	if stream {
		timeout = wildMonkeyStreamTimeout
	}

	upstreamReq, err := http.NewRequestWithContext(
		c.Request.Context(), c.Request.Method, target, bytes.NewReader(rawBody))
	if err != nil {
		if !readOnly {
			_ = service.WildMonkeyRefundAll(ch.UserId, preConsumed)
		}
		_ = model.RecordWildMonkeyUsage(ch.UserId, ch.Id, requestID(c), 0, 0, 0, preConsumed,
			"failed", fmt.Sprintf("构建上游请求失败：%v", err))
		common.ApiErrorMsg(c, "构建上游请求失败")
		return
	}
	for k, v := range headers {
		upstreamReq.Header.Set(k, v)
	}
	if isChat && stream {
		// 流式时注入 include_usage 以便统计 token（仅影响上游返回的 usage 字段）
		if _, ok := body["stream_options"]; !ok {
			body["stream_options"] = map[string]any{"include_usage": true}
			if rawBody, err = json.Marshal(body); err == nil {
				upstreamReq.Body = io.NopCloser(bytes.NewReader(rawBody))
				upstreamReq.ContentLength = int64(len(rawBody))
			}
		}
	}

	client := &http.Client{Timeout: timeout}
	resp, err := client.Do(upstreamReq)
	if err != nil {
		// 上游没连上：没有真实流量，但请求体已发出（计上行字节）
		bytesOut := int64(0)
		if readOnly {
			// 只读端点不计费，但失败一样要留痕 —— 否则用户在面板上
			// 看不到「拉 /models 挂了」这类问题。
			_ = model.RecordWildMonkeyUsage(ch.UserId, ch.Id, requestID(c), 0, 0, 0, 0,
				"failed", fmt.Sprintf("上游连接失败：%v", err))
			common.ApiErrorMsg(c, fmt.Sprintf("上游连接失败：%v", err))
			return
		}
		actualQuota, _ := service.WildMonkeySettle(ch.UserId, preConsumed, int64(len(rawBody)), bytesOut)
		_ = model.UpdateWildMonkeyChannelUsage(ch.Id, int64(len(rawBody)), bytesOut, actualQuota)
		_ = model.RecordWildMonkeyUsage(ch.UserId, ch.Id, requestID(c), int64(len(rawBody)), bytesOut,
			actualQuota, preConsumed, "failed", err.Error())
		common.ApiErrorMsg(c, fmt.Sprintf("上游连接失败：%v", err))
		return
	}
	defer resp.Body.Close()

	// —— 非流式：整体读完再回 ——
	if !stream {
		respBody, readErr := io.ReadAll(resp.Body)
		bytesIn := int64(len(rawBody))
		bytesOut := int64(len(respBody))
		actualQuota := int64(0)
		if !readOnly {
			actualQuota, _ = service.WildMonkeySettle(ch.UserId, preConsumed, bytesIn, bytesOut)
			_ = model.UpdateWildMonkeyChannelUsage(ch.Id, bytesIn, bytesOut, actualQuota)

			status := "success"
			errMsg := ""
			if readErr != nil {
				status = "failed"
				errMsg = readErr.Error()
			} else if resp.StatusCode >= 400 {
				status = "upstream_error"
				errMsg = fmt.Sprintf("upstream HTTP %d", resp.StatusCode)
			}
			_ = model.RecordWildMonkeyUsage(ch.UserId, ch.Id, requestID(c), bytesIn, bytesOut,
				actualQuota, preConsumed, status, errMsg)

			// 调试模式：把原始请求体、发往上游的请求体、上游响应体一起存下来，
			// 供用户自己在面板里对照排查。
			if ch.DebugCapture {
				_ = model.RecordWildMonkeyCapture(model.WildMonkeyCaptureInput{
					UserId:    ch.UserId,
					ChannelId: ch.Id,
					RequestId: requestID(c),
					BodyIn:    originalBody,
					BodyOut:   rawBody,
					RespBody:  respBody,
					Stream:    false,
					Stripped:  stripped,
					Status:    status,
					HttpCode:  resp.StatusCode,
				})
			}
		}

		c.Header("X-Wild-Monkey-Quota", fmt.Sprintf("%d", actualQuota))
		if len(stripped) > 0 {
			c.Header("X-Wild-Monkey-Stripped", strings.Join(stripped, ","))
		}
		contentType := resp.Header.Get("Content-Type")
		if contentType == "" {
			contentType = "application/json"
		}
		c.Data(resp.StatusCode, contentType, respBody)
		return
	}

	// —— 流式：边转边计字节，结束后结算 ——
	bytesIn := int64(len(rawBody))
	c.Header("X-Wild-Monkey-Stripped", strings.Join(stripped, ","))
	c.Header("Content-Type", resp.Header.Get("Content-Type"))
	c.Status(resp.StatusCode)

	var outBytes int64
	var captureBuf []byte
	writer := &wildMonkeyCountingWriter{writer: c.Writer, count: &outBytes}
	if ch.DebugCapture {
		writer.capture = &captureBuf
		writer.limit = model.WildMonkeyCaptureStreamBytes
	}
	streamErr := error(nil)
	_, streamErr = io.Copy(writer, resp.Body)

	actualQuota := int64(0)
	if !readOnly {
		actualQuota, _ = service.WildMonkeySettle(ch.UserId, preConsumed, bytesIn, outBytes)
		_ = model.UpdateWildMonkeyChannelUsage(ch.Id, bytesIn, outBytes, actualQuota)

		status := "success"
		errMsg := ""
		if streamErr != nil {
			status = "failed"
			errMsg = streamErr.Error()
		} else if resp.StatusCode >= 400 {
			status = "upstream_error"
			errMsg = fmt.Sprintf("upstream HTTP %d", resp.StatusCode)
		}
		_ = model.RecordWildMonkeyUsage(ch.UserId, ch.Id, requestID(c), bytesIn, outBytes,
			actualQuota, preConsumed, status, errMsg)

		// 流式响应只存开头一段：一个长对话的 SSE 流可能有几十 MB，
		// 而排查「上游回了什么」看开头足够。
		if ch.DebugCapture {
			_ = model.RecordWildMonkeyCapture(model.WildMonkeyCaptureInput{
				UserId:    ch.UserId,
				ChannelId: ch.Id,
				RequestId: requestID(c),
				BodyIn:    originalBody,
				BodyOut:   rawBody,
				RespBody:  captureBuf,
				Stream:    true,
				Stripped:  stripped,
				Status:    status,
				HttpCode:  resp.StatusCode,
			})
		}
	}
}

// wildMonkeyCountingWriter 统计实际写出的字节数，并在调试模式下顺带
// 保留响应开头一段字节用于抓包。
type wildMonkeyCountingWriter struct {
	writer io.Writer
	count  *int64
	// capture 非 nil 时把响应前 limit 字节收进 *capture（流式抓包用）
	capture *[]byte
	limit   int
}

func (w *wildMonkeyCountingWriter) Write(p []byte) (int, error) {
	n, err := w.writer.Write(p)
	*w.count += int64(n)
	if w.capture != nil && w.limit > 0 && len(*w.capture) < w.limit {
		room := w.limit - len(*w.capture)
		if room > len(p) {
			room = len(p)
		}
		*w.capture = append(*w.capture, p[:room]...)
	}
	return n, err
}

// wildMonkeyIsReadOnlyPath 判断请求路径是否属于「只读查询」端点。
//
// 这类端点不做模型推理，没有上下行流量，按字节计费没有意义。
// 只按路径判断，与请求方法无关 —— /models 用 GET，其它一律算计费请求。
func wildMonkeyIsReadOnlyPath(relativePath string) bool {
	switch strings.TrimSuffix(relativePath, "/") {
	case "models":
		return true
	}
	return false
}

// wildMonkeyRelativePath 推导相对于 API 根的请求路径。
//
// 野生猴子现在挂在主站 /v1 下（spec 343），请求路径形如：
//
//	/v1/chat/completions   → chat/completions
//	/v1/models             → models
//	/v1/messages           → messages
//
// 上游 base 通常自带 /v1（如 https://up.example.com/v1），所以这里要**去掉**
// 根部的 /v1，否则会拼成 https://up.example.com/v1/v1/chat/completions。
//
// 兼容旧的 /api/wild-monkey/v1/* 路径：那种情况下 path 参数由路由提供。
func wildMonkeyRelativePath(c *gin.Context) string {
	if p := c.Param("path"); p != "" {
		return strings.TrimPrefix(p, "/")
	}
	raw := c.Request.URL.Path
	// 剥掉 API 根前缀，剩下的是相对路径。
	//
	// 注意 /v1/models 要得到 "models" 而不是空串 —— 上游 base 通常自带 /v1，
	// 所以这里剥的是 "/v1/" 而不是 "/v1/models"。
	for _, prefix := range []string{
		"/api/wild-monkey/v1/", "/api/wild-monkey/raw/",
		"/v1beta/openai/models/", "/v1beta/openai/models",
		"/v1beta/models/", "/v1beta/models",
		"/v1/models/", "/models/",
		"/v1/", "/v1",
	} {
		if strings.HasPrefix(raw, prefix) {
			return strings.TrimPrefix(strings.TrimPrefix(raw, prefix), "/")
		}
	}
	return strings.TrimPrefix(raw, "/")
}

// wildMonkeyUpstreamURL 组装上游 URL。
func wildMonkeyUpstreamURL(upstream, path, rawQuery string) string {
	base := strings.TrimRight(upstream, "/")
	cleanPath := strings.TrimPrefix(path, "/")
	target := base
	if cleanPath != "" {
		target = base + "/" + cleanPath
	}
	if rawQuery != "" {
		target += "?" + rawQuery
	}
	return target
}

// requestID 取请求 ID（用于用量对账）。
func requestID(c *gin.Context) string {
	if v := c.GetHeader("X-Request-Id"); v != "" {
		return v
	}
	if v := c.GetHeader("X-Request-ID"); v != "" {
		return v
	}
	return ""
}

// init 注册野生猴子代理到 middleware。
//
// middleware 不能 import controller（controller 已经 import middleware，
// 会形成循环依赖），所以由 controller 包在初始化时注入。
func init() {
	middleware.RegisterWildMonkeyHandler(WildMonkeyProxy)
}
