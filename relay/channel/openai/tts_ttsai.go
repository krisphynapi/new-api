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
package openai

// ----------------------------------------------------------------------------
// tts.ai 异步语音协议适配（渠道设置 tts_engine = "ttsai"）
//
// tts.ai（以及转发它的号池）的 /v1/tts/ 不是同步返回音频，而是：
//   1. POST {base}/v1/tts/  -> {uuid, job_id, status:"queued"}
//   2. GET  {base}/v1/speech/results/?uuid=<uuid> 轮询直到 status=completed
//   3. 下载 completed 响应里的 result_url
// 本文件把这三步封装成一个同步结果，让客户端仍按 OpenAI 的
// POST /v1/audio/speech 使用，返回二进制音频。
// ----------------------------------------------------------------------------

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

const (
	// ttsEngineTTSAI 渠道设置里表示 tts.ai 异步协议的取值。
	ttsEngineTTSAI = "ttsai"
	// ttsAIPollInterval 轮询间隔；tts.ai 文档建议 1-2 秒。
	ttsAIPollInterval = 2 * time.Second
	// ttsAISubmitTimeout 提交阶段超时。
	ttsAISubmitTimeout = 60 * time.Second
	// ttsAITotalTimeout 整条链路（提交+轮询+下载）超时，需大于任务生成本身耗时。
	ttsAITotalTimeout = 15 * time.Minute
	// ttsAIMaxAudioBytes 下载音频的大小上限，防止异常响应撑爆内存。
	ttsAIMaxAudioBytes = 128 << 20
)

// ttsAIDebugEnabled 调试层开关：渠道设置 tts_debug=true 时输出 tts.ai 链路轨迹。
func ttsAIDebugEnabled(info *relaycommon.RelayInfo) bool {
	return info != nil && info.ChannelOtherSettings.TTSDebug
}

// isTTSAIEngine 判断该渠道是否使用 tts.ai 异步语音协议。
func IsTTSAIEngine(info *relaycommon.RelayInfo) bool {
	return info != nil && strings.EqualFold(strings.TrimSpace(info.ChannelOtherSettings.TTSEngine), ttsEngineTTSAI)
}

// ttsAIBaseURL 返回与渠道 Base URL 同源的协议根地址（不含末尾斜杠）。
// 渠道 Base URL 可能是 https://api.tts.ai 或 https://api.tts.ai/v1，
// 统一归一成同一 host 去掉尾部 /v1，后续自行拼接 /v1/...。
func ttsAIBaseURL(info *relaycommon.RelayInfo) string {
	base := strings.TrimSpace(info.ChannelBaseUrl)
	base = strings.TrimRight(base, "/")
	base = strings.TrimSuffix(base, "/v1")
	return base
}

// doTTSAISpeech 完成「提交 → 轮询 → 下载」，返回音频字节。失败时写回错误响应。
func HandleTTSAISpeech(c *gin.Context, info *relaycommon.RelayInfo, request dto.AudioRequest) bool {
	ctx, cancel := context.WithTimeout(c.Request.Context(), ttsAITotalTimeout)
	defer cancel()

	base := ttsAIBaseURL(info)
	if base == "" {
		abortTTSAI(c, http.StatusInternalServerError, "渠道未配置 Base URL")
		return false
	}

	if request.Stream {
		if ttsAIDebugEnabled(info) {
			logger.LogInfo(c, "[ttsai] streaming request")
		}
		return streamTTSAI(c, info, request)
	}

	if ttsAIDebugEnabled(info) {
		logger.LogInfo(c, fmt.Sprintf("[ttsai] submit base=%s model=%s voice=%s format=%s chars=%d",
			base, info.UpstreamModelName, request.Voice, request.ResponseFormat, len([]rune(request.Input))))
	}

	uuid, apiErr := ttsAISubmit(ctx, base, info, request)
	if apiErr != "" {
		abortTTSAI(c, http.StatusBadGateway, apiErr)
		return false
	}

	if ttsAIDebugEnabled(info) {
		logger.LogInfo(c, fmt.Sprintf("[ttsai] submitted uuid=%s", uuid))
	}

	resultURL, apiErr := ttsAIPoll(ctx, base, info, uuid)
	if apiErr != "" {
		abortTTSAI(c, http.StatusBadGateway, apiErr)
		return false
	}

	if ttsAIDebugEnabled(info) {
		logger.LogInfo(c, fmt.Sprintf("[ttsai] completed result_url=%s", resultURL))
	}

	audio, contentType, apiErr := ttsAIDownload(ctx, resultURL)
	if apiErr != "" {
		abortTTSAI(c, http.StatusBadGateway, apiErr)
		return false
	}

	if contentType == "" {
		contentType = audioContentType(request.ResponseFormat)
	}
	if ttsAIDebugEnabled(info) {
		logger.LogInfo(c, fmt.Sprintf("[ttsai] downloaded bytes=%d content_type=%s", len(audio), contentType))
	}
	c.Writer.Header().Set("Content-Type", contentType)
	c.Writer.Header().Set("Content-Length", fmt.Sprint(len(audio)))
	c.Writer.WriteHeader(http.StatusOK)
	if _, err := c.Writer.Write(audio); err != nil {
		logger.LogError(c, "ttsai write audio failed: "+err.Error())
		return false
	}
	return true
}

// streamTTSAI 走 /v1/tts/stream/ 的 SSE 流，把 base64 音频块解码后直接写给客户端。
func streamTTSAI(c *gin.Context, info *relaycommon.RelayInfo, request dto.AudioRequest) bool {
	base := ttsAIBaseURL(info)
	payload := map[string]any{
		"text":   request.Input,
		"voice":  request.Voice,
		"format": normalizedAudioFormat(request.ResponseFormat),
		"model":  info.UpstreamModelName,
	}
	if strings.TrimSpace(request.Voice) == "" {
		delete(payload, "voice")
	}
	if strings.TrimSpace(info.UpstreamModelName) == "" {
		delete(payload, "model")
	}
	// spec 296：流式同样透传 speed / instructions。
	if request.Speed != nil {
		payload["speed"] = *request.Speed
	}
	if strings.TrimSpace(request.Instructions) != "" {
		payload["instructions"] = request.Instructions
	}
	body, err := common.Marshal(payload)
	if err != nil {
		abortTTSAI(c, http.StatusInternalServerError, "请求体序列化失败")
		return false
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), ttsAITotalTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/v1/tts/stream/", bytes.NewReader(body))
	if err != nil {
		abortTTSAI(c, http.StatusInternalServerError, "构造流式请求失败")
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+info.ApiKey)

	resp, err := service.GetHttpClient().Do(req)
	if err != nil {
		abortTTSAI(c, http.StatusBadGateway, "流式请求失败: "+err.Error())
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		abortTTSAI(c, http.StatusBadGateway, fmt.Sprintf("流式请求被拒绝 (HTTP %d): %s", resp.StatusCode, ttsAIErrorMessage(raw)))
		return false
	}

	// 流式返回的是 WAV 分片（SSE data: {"chunk":"<base64>"}）。
	c.Writer.Header().Set("Content-Type", "audio/wav")
	c.Writer.Header().Set("Cache-Control", "no-cache")
	c.Writer.Header().Set("X-Accel-Buffering", "no")
	c.Writer.WriteHeader(http.StatusOK)
	flusher, _ := c.Writer.(http.Flusher)

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 64*1024), 8*1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" || payload == "[DONE]" {
			continue
		}
		var chunk struct {
			Chunk string `json:"chunk"`
			Error string `json:"error"`
		}
		if common.UnmarshalJsonStr(payload, &chunk) != nil {
			continue
		}
		if chunk.Error != "" {
			logger.LogError(c, "ttsai stream error: "+chunk.Error)
			return true
		}
		if chunk.Chunk == "" {
			continue
		}
		audio, derr := base64.StdEncoding.DecodeString(chunk.Chunk)
		if derr != nil || len(audio) == 0 {
			continue
		}
		if _, werr := c.Writer.Write(audio); werr != nil {
			return true
		}
		if flusher != nil {
			flusher.Flush()
		}
	}
	if err := scanner.Err(); err != nil {
		logger.LogError(c, "ttsai stream read error: "+err.Error())
	}
	return true
}

// ttsAISubmit 提交合成任务，返回任务 uuid。
func ttsAISubmit(ctx context.Context, base string, info *relaycommon.RelayInfo, request dto.AudioRequest) (string, string) {
	payload := map[string]any{
		"text":   request.Input,
		"voice":  request.Voice,
		"format": normalizedAudioFormat(request.ResponseFormat),
		"model":  info.UpstreamModelName,
		"stream": false,
	}
	if strings.TrimSpace(request.Voice) == "" {
		delete(payload, "voice")
	}
	if strings.TrimSpace(info.UpstreamModelName) == "" {
		delete(payload, "model")
	}
	// spec 296：tts.ai 的 /v1/tts/ 支持 speed 与 instructions，之前被忽略（D2）。
	if request.Speed != nil {
		payload["speed"] = *request.Speed
	}
	if strings.TrimSpace(request.Instructions) != "" {
		payload["instructions"] = request.Instructions
	}

	body, err := common.Marshal(payload)
	if err != nil {
		return "", "请求体序列化失败: " + err.Error()
	}

	submitCtx, cancel := context.WithTimeout(ctx, ttsAISubmitTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(submitCtx, http.MethodPost, base+"/v1/tts/", bytes.NewReader(body))
	if err != nil {
		return "", "构造提交请求失败: " + err.Error()
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+info.ApiKey)

	client := service.GetHttpClient()
	var lastErr string
	for attempt := 0; attempt < 3; attempt++ {
		resp, err := client.Do(req)
		if err != nil {
			return "", "提交合成任务失败: " + err.Error()
		}
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			return parseTTSAISubmit(raw)
		}
		lastErr = fmt.Sprintf("提交合成任务被拒绝 (HTTP %d): %s", resp.StatusCode, ttsAIErrorMessage(raw))
		// 号池耗尽/限流：按 retry_after 退避后重试，其余 4xx 直接失败。
		if resp.StatusCode == http.StatusServiceUnavailable || resp.StatusCode == http.StatusTooManyRequests {
			wait := ttsAIRetryAfter(resp, raw)
			if attempt < 2 {
				select {
				case <-ctx.Done():
					return "", "等待号池可用超时"
				case <-time.After(wait):
				}
				req, err = http.NewRequestWithContext(ctx, http.MethodPost, base+"/v1/tts/", bytes.NewReader(body))
				if err != nil {
					return "", "构造提交请求失败: " + err.Error()
				}
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Authorization", "Bearer "+info.ApiKey)
				continue
			}
		}
		return "", lastErr
	}
	return "", lastErr
}

// parseTTSAISubmit 解析提交响应。
func parseTTSAISubmit(raw []byte) (string, string) {
	var parsed struct {
		UUID   string `json:"uuid"`
		JobId  string `json:"job_id"`
		Status string `json:"status"`
		Error  string `json:"error"`
	}
	if err := common.Unmarshal(raw, &parsed); err != nil {
		return "", "提交响应解析失败: " + err.Error()
	}
	if parsed.UUID == "" {
		return "", "提交响应缺少 uuid: " + ttsAIErrorMessage(raw)
	}
	if parsed.Error != "" {
		return "", "提交失败: " + parsed.Error
	}
	return parsed.UUID, ""
}

// ttsAIRetryAfter 解析 503/429 的退避秒数，默认 3 秒，最大 30 秒。
func ttsAIRetryAfter(resp *http.Response, raw []byte) time.Duration {
	if v := strings.TrimSpace(resp.Header.Get("Retry-After")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 30 {
			return time.Duration(n) * time.Second
		}
	}
	var payload struct {
		RetryAfter int `json:"retry_after"`
	}
	if common.Unmarshal(raw, &payload) == nil && payload.RetryAfter > 0 && payload.RetryAfter <= 30 {
		return time.Duration(payload.RetryAfter) * time.Second
	}
	return 3 * time.Second
}

// ttsAIPoll 轮询任务直到 completed，返回音频 result_url。
func ttsAIPoll(ctx context.Context, base string, info *relaycommon.RelayInfo, uuid string) (string, string) {
	ticker := time.NewTicker(ttsAIPollInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return "", "等待合成结果超时，请稍后再试"
		case <-ticker.C:
		}

		url := fmt.Sprintf("%s/v1/speech/results/?uuid=%s", base, uuid)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return "", "构造轮询请求失败: " + err.Error()
		}
		req.Header.Set("Authorization", "Bearer "+info.ApiKey)

		resp, err := service.GetHttpClient().Do(req)
		if err != nil {
			continue // 网络抖动：继续等下一次轮询
		}
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		resp.Body.Close()

		if resp.StatusCode != http.StatusOK {
			return "", fmt.Sprintf("轮询合成结果失败 (HTTP %d): %s", resp.StatusCode, ttsAIErrorMessage(raw))
		}

		var parsed struct {
			Status    string `json:"status"`
			ResultURL string `json:"result_url"`
			Error     string `json:"error"`
		}
		if err := common.Unmarshal(raw, &parsed); err != nil {
			continue
		}
		switch strings.ToLower(parsed.Status) {
		case "completed", "success", "succeeded":
			if parsed.ResultURL == "" {
				return "", "合成完成但没有返回音频地址"
			}
			return parsed.ResultURL, ""
		case "failed", "error":
			msg := parsed.Error
			if msg == "" {
				msg = "上游合成失败"
			}
			return "", msg
		default:
			// queued / processing / running：继续轮询
		}
	}
}

// ttsAIDownload 下载 result_url 指向的音频，返回内容与 Content-Type。
func ttsAIDownload(ctx context.Context, resultURL string) ([]byte, string, string) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, resultURL, nil)
	if err != nil {
		return nil, "", "构造音频下载请求失败: " + err.Error()
	}
	resp, err := service.GetHttpClient().Do(req)
	if err != nil {
		return nil, "", "下载音频失败: " + err.Error()
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Sprintf("下载音频失败 (HTTP %d)", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, ttsAIMaxAudioBytes))
	if err != nil {
		return nil, "", "读取音频失败: " + err.Error()
	}
	if len(data) == 0 {
		return nil, "", "上游返回空音频"
	}
	return data, strings.TrimSpace(resp.Header.Get("Content-Type")), ""
}

// ttsAIErrorMessage 从上游错误响应中提取可读消息。
func ttsAIErrorMessage(raw []byte) string {
	text := strings.TrimSpace(string(raw))
	if text == "" {
		return "空响应"
	}
	var payload struct {
		Error   json.RawMessage `json:"error"`
		Message string          `json:"message"`
		Detail  string          `json:"detail"`
	}
	if common.Unmarshal(raw, &payload) == nil {
		if payload.Message != "" {
			return payload.Message
		}
		if payload.Detail != "" {
			return payload.Detail
		}
		var nested struct {
			Message string `json:"message"`
		}
		if len(payload.Error) > 0 && common.Unmarshal(payload.Error, &nested) == nil && nested.Message != "" {
			return nested.Message
		}
		if len(payload.Error) > 0 {
			return strings.TrimSpace(string(payload.Error))
		}
	}
	if len(text) > 512 {
		text = text[:512] + "..."
	}
	return text
}

// normalizedAudioFormat 归一化输出格式，tts.ai 支持 mp3/wav/flac/ogg。
func normalizedAudioFormat(format string) string {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "wav", "flac", "ogg":
		return strings.ToLower(strings.TrimSpace(format))
	default:
		return "mp3"
	}
}

// audioContentType 根据格式给出响应 Content-Type。
func audioContentType(format string) string {
	switch normalizedAudioFormat(format) {
	case "wav":
		return "audio/wav"
	case "flac":
		return "audio/flac"
	case "ogg":
		return "audio/ogg"
	default:
		return "audio/mpeg"
	}
}

// abortTTSAI 以 OpenAI 风格错误体返回失败。
func abortTTSAI(c *gin.Context, status int, message string) {
	c.JSON(status, gin.H{
		"error": gin.H{
			"message": message,
			"type":    "upstream_error",
			"code":    "ttsai_error",
		},
	})
}
