/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
*/
// ----------------------------------------------------------------------------
// TTS 原生异步协议接入（Krisphyn）
//
// 让客户端可以直接使用上游号池的原生接口，同时复用 New API 的：
//   - Token 鉴权（API Key / 分组 / 用量限制）
//   - 渠道选择（按 token 分组 + 模型）
//   - 计费与消费日志（按输入字符数走音频计费口径）
//   - 任务归属校验（轮询只能查自己提交的 uuid）
//
// 端点：
//   POST /v1/tts/            提交合成任务
//   GET  /v1/speech/results/ 轮询任务结果
//   POST /v1/tts/stream/     流式合成（SSE 透传）
//   GET  /v1/voices          音色列表
// ----------------------------------------------------------------------------
package controller

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

type ttsNativeRequest struct {
	Text           string   `json:"text"`
	Input          string   `json:"input"`
	Voice          string   `json:"voice"`
	Model          string   `json:"model"`
	Format         string   `json:"format"`
	ResponseFormat string   `json:"response_format"`
	Language       string   `json:"language"`
	Speed          *float64 `json:"speed"`
	Stream         bool     `json:"stream"`
}

func (r *ttsNativeRequest) text() string {
	if strings.TrimSpace(r.Text) != "" {
		return r.Text
	}
	return r.Input
}

func (r *ttsNativeRequest) format() string {
	if strings.TrimSpace(r.Format) != "" {
		return strings.TrimSpace(r.Format)
	}
	return strings.TrimSpace(r.ResponseFormat)
}

// ttsTokenGroup 取 token 分组，作为选渠道的分组。
func ttsTokenGroup(c *gin.Context) string {
	group := common.GetContextKeyString(c, constant.ContextKeyTokenGroup)
	if group == "" {
		group = common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	}
	if group == "" {
		group = "default"
	}
	return group
}

// ttsChannelBase 归一化渠道 Base URL（去掉尾部 /v1）。
func ttsChannelBase(channel *model.Channel) string {
	base := strings.TrimRight(strings.TrimSpace(channel.GetBaseURL()), "/")
	return strings.TrimSuffix(base, "/v1")
}

// ttsUpstreamModel 应用渠道模型映射（若配置）。
func ttsUpstreamModel(channel *model.Channel, modelName string) string {
	raw := strings.TrimSpace(channel.GetModelMapping())
	if raw == "" {
		return modelName
	}
	var mapping map[string]string
	if common.UnmarshalJsonStr(raw, &mapping) != nil {
		return modelName
	}
	if mapped, ok := mapping[modelName]; ok && strings.TrimSpace(mapped) != "" {
		return mapped
	}
	return modelName
}

// ttsRetryAfter 读取 503/429 的退避秒数。
func ttsRetryAfter(resp *http.Response, body []byte) time.Duration {
	if v := strings.TrimSpace(resp.Header.Get("Retry-After")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 30 {
			return time.Duration(n) * time.Second
		}
	}
	var payload struct {
		RetryAfter int `json:"retry_after"`
	}
	if common.Unmarshal(body, &payload) == nil && payload.RetryAfter > 0 && payload.RetryAfter <= 30 {
		return time.Duration(payload.RetryAfter) * time.Second
	}
	return 3 * time.Second
}

// ttsUpstream 用渠道 key 请求上游。
func ttsUpstream(c *gin.Context, channel *model.Channel, method, path string, payload any) (*http.Response, error) {
	key, _, apiErr := channel.GetNextEnabledKey()
	if apiErr != nil {
		return nil, fmt.Errorf("获取渠道密钥失败: %w", apiErr)
	}
	var body io.Reader
	if payload != nil {
		raw, err := common.Marshal(payload)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(raw)
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 15*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, ttsChannelBase(channel)+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(key))
	return service.GetHttpClient().Do(req)
}

// ttsBill 按输入字符数走现有音频计费口径，并写消费日志。
func ttsBill(c *gin.Context, channel *model.Channel, group, modelName, text string) {
	chars := len([]rune(text))
	if chars <= 0 {
		return
	}
	c.Set("channel", channel.Type)
	c.Set("base_url", channel.GetBaseURL())
	c.Set("group", group)
	if apiErr := middleware.SetupContextForSelectedChannel(c, channel, modelName); apiErr != nil {
		common.SysLog("tts native bill setup failed: " + apiErr.Error())
		return
	}
	audioReq := &dto.AudioRequest{Model: modelName, Input: text}
	info, err := relaycommon.GenRelayInfo(c, types.RelayFormatOpenAIAudio, audioReq, nil)
	if err != nil {
		common.SysLog("tts native bill relay info failed: " + err.Error())
		return
	}
	info.InitChannelMeta(c)
	if _, err := helper.ModelPriceHelper(c, info, chars, nil); err != nil {
		common.SysLog("tts native bill price failed: " + err.Error())
		return
	}
	usage := &dto.Usage{PromptTokens: chars, TotalTokens: chars}
	usage.PromptTokensDetails.TextTokens = chars
	service.PostAudioConsumeQuota(c, info, usage, nil)
}

// TTSSpeechSubmit POST /v1/tts/ 提交合成任务。
func TTSSpeechSubmit(c *gin.Context) {
	var req ttsNativeRequest
	if err := common.UnmarshalBodyReusable(c, &req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	if req.Stream {
		TTSSpeechStream(c)
		return
	}
	text := req.text()
	modelName := strings.TrimSpace(req.Model)
	if strings.TrimSpace(text) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "text_required"})
		return
	}
	if modelName == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "model_required"})
		return
	}
	group := ttsTokenGroup(c)
	channel, err := model.GetRandomSatisfiedChannel(group, modelName, 0, nil)
	if err != nil || channel == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "no_available_channel", "retry_after": 3})
		return
	}

	upstreamModel := ttsUpstreamModel(channel, modelName)
	payload := map[string]any{"text": text, "model": upstreamModel}
	if v := strings.TrimSpace(req.Voice); v != "" {
		payload["voice"] = v
	}
	if v := req.format(); v != "" {
		payload["format"] = v
	}
	if v := strings.TrimSpace(req.Language); v != "" {
		payload["language"] = v
	}
	if req.Speed != nil {
		payload["speed"] = *req.Speed
	}

	var resp *http.Response
	var body []byte
	for attempt := 0; attempt < 3; attempt++ {
		resp, err = ttsUpstream(c, channel, http.MethodPost, "/v1/tts/", payload)
		if err != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
			return
		}
		body, _ = io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		resp.Body.Close()
		if resp.StatusCode != http.StatusServiceUnavailable && resp.StatusCode != http.StatusTooManyRequests {
			break
		}
		if attempt < 2 {
			select {
			case <-c.Request.Context().Done():
				c.JSON(http.StatusServiceUnavailable, gin.H{"error": "client_cancelled"})
				return
			case <-time.After(ttsRetryAfter(resp, body)):
			}
		}
	}
	if resp.StatusCode != http.StatusOK {
		c.Data(resp.StatusCode, "application/json", body)
		return
	}

	var parsed struct {
		UUID  string `json:"uuid"`
		JobId string `json:"job_id"`
	}
	_ = common.Unmarshal(body, &parsed)
	uuid := strings.TrimSpace(parsed.UUID)
	if uuid == "" {
		uuid = strings.TrimSpace(parsed.JobId)
	}

	// 计费：提交成功即按字符数结算，并写入消费日志/统计。
	ttsBill(c, channel, group, modelName, text)
	if uuid != "" {
		_ = model.InsertTTSJob(&model.TTSJob{
			Uuid:      uuid,
			UserId:    c.GetInt("id"),
			TokenId:   c.GetInt("token_id"),
			ChannelId: channel.Id,
			Model:     modelName,
			Chars:     len([]rune(text)),
			Status:    "queued",
			CreatedAt: common.GetTimestamp(),
			UpdatedAt: common.GetTimestamp(),
		})
	}
	c.Data(http.StatusOK, "application/json", body)
}

// TTSPoll GET /v1/speech/results/ 轮询合成结果。
func TTSPoll(c *gin.Context) {
	uuid := strings.TrimSpace(c.Query("uuid"))
	if uuid == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "uuid_required"})
		return
	}
	job, err := model.GetTTSJobByUuid(uuid)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "job_not_found"})
		return
	}
	if job.UserId != c.GetInt("id") {
		c.JSON(http.StatusForbidden, gin.H{"error": "forbidden"})
		return
	}
	channel, err := model.CacheGetChannel(job.ChannelId)
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "channel_unavailable"})
		return
	}
	resp, err := ttsUpstream(c, channel, http.MethodGet, "/v1/speech/results/?uuid="+url.QueryEscape(uuid), nil)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode == http.StatusOK {
		var parsed struct {
			Status    string `json:"status"`
			ResultURL string `json:"result_url"`
		}
		if common.Unmarshal(body, &parsed) == nil {
			model.UpdateTTSJobResult(uuid, parsed.Status, parsed.ResultURL)
		}
	}
	c.Data(resp.StatusCode, "application/json", body)
}

// TTSSpeechStream POST /v1/tts/stream/ 流式合成，按 SSE 原样透传。
func TTSSpeechStream(c *gin.Context) {
	var req ttsNativeRequest
	if err := common.UnmarshalBodyReusable(c, &req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}
	text := req.text()
	modelName := strings.TrimSpace(req.Model)
	if strings.TrimSpace(text) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "text_required"})
		return
	}
	if modelName == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "model_required"})
		return
	}
	group := ttsTokenGroup(c)
	channel, err := model.GetRandomSatisfiedChannel(group, modelName, 0, nil)
	if err != nil || channel == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "no_available_channel", "retry_after": 3})
		return
	}
	upstreamModel := ttsUpstreamModel(channel, modelName)
	payload := map[string]any{"text": text, "model": upstreamModel}
	if v := strings.TrimSpace(req.Voice); v != "" {
		payload["voice"] = v
	}
	if v := req.format(); v != "" {
		payload["format"] = v
	}
	resp, err := ttsUpstream(c, channel, http.MethodPost, "/v1/tts/stream/", payload)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		c.Data(resp.StatusCode, resp.Header.Get("Content-Type"), body)
		return
	}
	// 计费在流开始前完成，后续即使客户端断开也已产生成本。
	ttsBill(c, channel, group, modelName, text)
	c.Writer.Header().Set("Content-Type", "text/event-stream")
	c.Writer.Header().Set("Cache-Control", "no-cache")
	c.Writer.Header().Set("X-Accel-Buffering", "no")
	c.Writer.WriteHeader(http.StatusOK)
	flusher, _ := c.Writer.(http.Flusher)
	buf := make([]byte, 32*1024)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := c.Writer.Write(buf[:n]); werr != nil {
				return
			}
			if flusher != nil {
				flusher.Flush()
			}
		}
		if rerr != nil {
			return
		}
	}
}

// TTSVoices GET /v1/voices 代理上游音色列表（不计费）。
func TTSVoices(c *gin.Context) {
	group := ttsTokenGroup(c)
	modelName := strings.TrimSpace(c.Query("model"))
	var channel *model.Channel
	if modelName != "" {
		channel, _ = model.GetRandomSatisfiedChannel(group, modelName, 0, nil)
	}
	// 无 model 时优先选「tts.ai 语音引擎」渠道（tts_engine=ttsai）。
	// audio 等分组里可能混有其它 TTS 渠道（如豆包），它们没有 /v1/voices/，
	// 盲选会拿到 404。先按引擎筛，实在没有再退化为按模型任选。
	if channel == nil {
		for _, name := range model.GetGroupEnabledModels(group) {
			ch, _ := model.GetRandomSatisfiedChannel(group, name, 0, nil)
			if ch == nil {
				continue
			}
			if strings.EqualFold(strings.TrimSpace(ch.GetOtherSettings().TTSEngine), "ttsai") {
				channel = ch
				break
			}
			if channel == nil {
				channel = ch // 兜底：先记一个，后面没 ttsai 就用它
			}
		}
	}
	if channel == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "no_available_channel"})
		return
	}
	// 上游 /v1/voices（无尾斜杠）返回 301，跟随后可能丢失认证导致 404；
	// 直接带尾斜杠请求，上游直返 200。（D1 修复）
	voicePath := "/v1/voices/"
	if modelName != "" {
		voicePath += "?model=" + url.QueryEscape(modelName)
	}
	resp, err := ttsUpstream(c, channel, http.MethodGet, voicePath, nil)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	c.Data(resp.StatusCode, resp.Header.Get("Content-Type"), body)
}
