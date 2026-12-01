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

For commercial licensing, please contact support@quantumnous.com
*/
package controller

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

// spec 296：TTS Relay 全套能力扩展（STT / 声音克隆 / 音色转换 / 语音翻译 / 字幕 / 模型清单）。
//
// 设计目标：对主项目侵入最小。
//   - 不改 relay 核心流程、不改插件引擎；
//   - 复用 tts_native.go 里已有的 ttsUpstream / ttsTokenGroup / ttsChannelBase 等助手；
//   - 独立文件 + 独立路由组，全部以“透传”方式工作（不猜上游响应结构，原样转发）。
//
// 说明：上游这些端点的真实响应体尚未逐条实测（契约文档已注明），因此这里一律
// 采用「原样透传」——不解析、不改写，最大限度保证正确性。等真实样本确认后，如需
// 统一成 OpenAI 语义再另行加工。
//
// TODO(计费·待实测)：STT/克隆/转换/翻译/字幕上游按「音频时长/分钟」计费，现有
// PostAudioConsumeQuota 只吃字符/token，无法直接套用；且契约文档注明这几个端点的
// 真实响应体未实测（尤其 STT 是否异步、克隆/转换是否返回二进制）。在口径未确认前
// 一律不扣费（避免按错误单位扣真实用户）。等服务器恢复、用真实样本实测响应与用量
// 字段后，再按 .agents/rules/billing.md 的安全转换（QuotaFromFloat 等）实现计费，
// 并把用量落进消费日志。当前扩展端点【尚未计费】——这是已知且明确的缺口。

// pickTTSChannel 为扩展端点选渠道：优先命中 tts_engine=ttsai 的渠道；
// 若指定了 model 则按其选，否则在分组内找一个 ttsai 渠道，兜底任选。
func pickTTSChannel(c *gin.Context, modelName string) *model.Channel {
	group := ttsTokenGroup(c)
	if strings.TrimSpace(modelName) != "" {
		if ch, _ := model.GetRandomSatisfiedChannel(group, modelName, 0, nil); ch != nil {
			return ch
		}
	}
	var fallback *model.Channel
	for _, name := range model.GetGroupEnabledModels(group) {
		ch, _ := model.GetRandomSatisfiedChannel(group, name, 0, nil)
		if ch == nil {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(ch.GetOtherSettings().TTSEngine), "ttsai") {
			return ch
		}
		if fallback == nil {
			fallback = ch
		}
	}
	return fallback
}

// doTTSMultipart 把客户端 multipart 请求体原样转发到上游。
// 注意：body 是单向流，不可重试；需要重试应先落盘再重建 reader。
func doTTSMultipart(c *gin.Context, channel *model.Channel, path string) (*http.Response, error) {
	key, _, apiErr := channel.GetNextEnabledKey()
	if apiErr != nil {
		return nil, apiErr
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 15*time.Minute)
	_ = cancel
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, ttsChannelBase(channel)+path, c.Request.Body)
	if err != nil {
		return nil, err
	}
	if ct := c.Request.Header.Get("Content-Type"); ct != "" {
		req.Header.Set("Content-Type", ct)
	}
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(key))
	return service.GetHttpClient().Do(req)
}

// doTTSGet 转发 GET 到上游（用于字幕/模型清单），返回原始响应。
func doTTSGet(c *gin.Context, channel *model.Channel, pathWithQuery string) (*http.Response, error) {
	return ttsUpstream(c, channel, http.MethodGet, pathWithQuery, nil)
}

// passthroughResponse 把上游响应（状态码 + Content-Type + body）原样回给客户端。
func passthroughResponse(c *gin.Context, resp *http.Response, maxBytes int64) {
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, maxBytes))
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		ct = "application/json"
	}
	// 透传 Content-Disposition（字幕下载）
	if cd := resp.Header.Get("Content-Disposition"); cd != "" {
		c.Header("Content-Disposition", cd)
	}
	c.Data(resp.StatusCode, ct, body)
}

// streamBinaryResponse 把上游音频流原样回给客户端（克隆/转换）。
func streamBinaryResponse(c *gin.Context, resp *http.Response) {
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		ct := resp.Header.Get("Content-Type")
		if ct == "" {
			ct = "application/json"
		}
		c.Data(resp.StatusCode, ct, body)
		return
	}
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		ct = "audio/mpeg"
	}
	c.Header("Content-Type", ct)
	if cl := resp.Header.Get("Content-Length"); cl != "" {
		c.Header("Content-Length", cl)
	}
	c.Status(http.StatusOK)
	_, _ = io.Copy(c.Writer, resp.Body)
}

// TTSAINativeStt POST /v1/tts/stt  语音转文本（上游异步：提交拿 uuid，随后用 /v1/speech/results/ 轮询）
func TTSAINativeStt(c *gin.Context) {
	channel := pickTTSChannel(c, "")
	if channel == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "no_available_channel", "retry_after": 3})
		return
	}
	resp, err := doTTSMultipart(c, channel, "/v1/stt/")
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode == http.StatusOK {
		var parsed struct {
			UUID  string `json:"uuid"`
			JobID string `json:"job_id"`
		}
		if common.Unmarshal(body, &parsed) == nil {
			uuid := strings.TrimSpace(parsed.UUID)
			if uuid == "" {
				uuid = strings.TrimSpace(parsed.JobID)
			}
			if uuid != "" {
				_ = model.InsertTTSJob(&model.TTSJob{
					Uuid:      uuid,
					UserId:    c.GetInt("id"),
					TokenId:   c.GetInt("token_id"),
					ChannelId: channel.Id,
					Model:     "whisper",
					Status:    "queued",
					CreatedAt: common.GetTimestamp(),
					UpdatedAt: common.GetTimestamp(),
				})
			}
		}
	}
	c.Data(resp.StatusCode, "application/json", body)
}

// TTSAINativeVoiceClone POST /v1/tts/voice-clone  声音克隆（上游直返音频二进制）
func TTSAINativeVoiceClone(c *gin.Context) {
	channel := pickTTSChannel(c, "")
	if channel == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "no_available_channel", "retry_after": 3})
		return
	}
	resp, err := doTTSMultipart(c, channel, "/v1/voice-clone/")
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
		return
	}
	streamBinaryResponse(c, resp)
}

// TTSAINativeVoiceConvert POST /v1/tts/voice-convert  音色转换（上游直返音频二进制）
func TTSAINativeVoiceConvert(c *gin.Context) {
	channel := pickTTSChannel(c, "")
	if channel == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "no_available_channel", "retry_after": 3})
		return
	}
	resp, err := doTTSMultipart(c, channel, "/v1/voice-convert/")
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
		return
	}
	streamBinaryResponse(c, resp)
}

// TTSAINativeTranslate POST /v1/tts/translate  语音翻译（上游返回 JSON，可能带 audio_url）
func TTSAINativeTranslate(c *gin.Context) {
	channel := pickTTSChannel(c, "")
	if channel == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "no_available_channel", "retry_after": 3})
		return
	}
	resp, err := doTTSMultipart(c, channel, "/v1/speech-translate/")
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
		return
	}
	passthroughResponse(c, resp, 4<<20)
}

// TTSAINativeSubtitles GET /v1/tts/subtitles?uuid=&format=&download=  字幕（SRT/VTT）
func TTSAINativeSubtitles(c *gin.Context) {
	channel := pickTTSChannel(c, "")
	if channel == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "no_available_channel", "retry_after": 3})
		return
	}
	q := url.Values{}
	for _, k := range []string{"uuid", "format", "download", "language"} {
		if v := strings.TrimSpace(c.Query(k)); v != "" {
			q.Set(k, v)
		}
	}
	if q.Get("uuid") == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "uuid_required"})
		return
	}
	resp, err := doTTSGet(c, channel, "/v1/speech/subtitles/?"+q.Encode())
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
		return
	}
	passthroughResponse(c, resp, 4<<20)
}

// TTSAINativeModels GET /v1/tts/models  上游模型清单（原样透传）
func TTSAINativeModels(c *gin.Context) {
	channel := pickTTSChannel(c, "")
	if channel == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "no_available_channel", "retry_after": 3})
		return
	}
	// 上游 /v1/models 无尾斜杠可能是 301，直接带尾斜杠。
	resp, err := doTTSGet(c, channel, "/v1/models/")
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "upstream_error", "message": err.Error()})
		return
	}
	passthroughResponse(c, resp, 4<<20)
}
