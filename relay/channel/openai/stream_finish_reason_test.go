package openai

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func runOaiStream(t *testing.T, body string) string {
	t.Helper()
	gin.SetMode(gin.TestMode)
	prevTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = prevTimeout })

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	info := &relaycommon.RelayInfo{
		OriginModelName: "requested",
		RelayFormat:     types.RelayFormatOpenAI,
		RelayMode:       relayconstant.RelayModeChatCompletions,
		IsStream:        true,
		DisablePing:     true,
		StartTime:       time.Now(),
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "mapped"},
		ThinkingContentInfo: relaycommon.ThinkingContentInfo{
			IsFirstThinkingContent: true,
		},
	}
	usage, apiErr := OaiStreamHandler(c, info, &http.Response{
		StatusCode: http.StatusOK,
		Header:     make(http.Header),
		Body:       io.NopCloser(strings.NewReader(body)),
	})
	require.Nil(t, apiErr)
	require.NotNil(t, usage)
	return recorder.Body.String()
}

// 上游只发内容、不发 finish_reason 直接 EOF 时，必须补一个终止帧，
// 否则 OpenCode / pi-ai 等客户端会报 "Stream ended without finish_reason" 并断开。
func TestOaiStreamHandlerSynthesizesFinishReason(t *testing.T) {
	body := "data: {\"id\":\"c1\",\"object\":\"chat.completion.chunk\",\"model\":\"mapped\",\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"hi\"}}]}\n\n"
	out := runOaiStream(t, body)
	assert.Contains(t, out, `"finish_reason":"stop"`)
	assert.Contains(t, out, "data: [DONE]")
}

// 上游已经给出 finish_reason 时不能重复补。
func TestOaiStreamHandlerKeepsUpstreamFinishReason(t *testing.T) {
	body := "data: {\"id\":\"c1\",\"object\":\"chat.completion.chunk\",\"model\":\"mapped\",\"choices\":[{\"index\":0,\"delta\":{\"content\":\"hi\"}}]}\n\n" +
		"data: {\"id\":\"c1\",\"object\":\"chat.completion.chunk\",\"model\":\"mapped\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n"
	out := runOaiStream(t, body)
	assert.Equal(t, 1, strings.Count(out, `"finish_reason":"stop"`))
	assert.Contains(t, out, "data: [DONE]")
}

// 出现工具调用但上游没给 finish_reason 时，补 tool_calls 而不是 stop。
func TestOaiStreamHandlerSynthesizesToolCallsFinishReason(t *testing.T) {
	body := "data: {\"id\":\"c1\",\"object\":\"chat.completion.chunk\",\"model\":\"mapped\",\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\",\"function\":{\"name\":\"foo\",\"arguments\":\"{}\"}}]}}]}\n\n"
	out := runOaiStream(t, body)
	assert.Contains(t, out, `"finish_reason":"tool_calls"`)
}

func runResponsesStream(t *testing.T, body string) string {
	t.Helper()
	gin.SetMode(gin.TestMode)
	prevTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = prevTimeout })

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	info := &relaycommon.RelayInfo{
		OriginModelName: "requested",
		RelayFormat:     types.RelayFormatOpenAIResponses,
		RelayMode:       relayconstant.RelayModeChatCompletions,
		IsStream:        true,
		DisablePing:     true,
		StartTime:       time.Now(),
		RequestId:       "req_1",
		ChannelMeta:     &relaycommon.ChannelMeta{UpstreamModelName: "mapped"},
	}
	usage, apiErr := OaiResponsesStreamHandler(c, info, &http.Response{
		StatusCode: http.StatusOK,
		Header:     make(http.Header),
		Body:       io.NopCloser(strings.NewReader(body)),
	})
	require.Nil(t, apiErr)
	require.NotNil(t, usage)
	return recorder.Body.String()
}

// Responses 流缺少终止事件时补 response.completed，避免客户端判定流被截断。
func TestOaiResponsesStreamHandlerSynthesizesCompleted(t *testing.T) {
	body := "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\",\"model\":\"mapped\",\"status\":\"in_progress\"}}\n\n" +
		"event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"hi\"}\n\n"
	out := runResponsesStream(t, body)
	assert.Contains(t, out, "event: response.completed")
	assert.Contains(t, out, `"type":"response.completed"`)
	assert.Contains(t, out, `"id":"resp_1"`)
}

// 已有终止事件时不重复补。
func TestOaiResponsesStreamHandlerKeepsTerminal(t *testing.T) {
	body := "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\",\"model\":\"mapped\",\"status\":\"in_progress\"}}\n\n" +
		"event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"model\":\"mapped\",\"status\":\"completed\"}}\n\n"
	out := runResponsesStream(t, body)
	assert.Equal(t, 1, strings.Count(out, "event: response.completed"))
}

// 上游返回 200 但没有任何 SSE 事件时，必须作为可重试的上游错误返回，
// 不能提交一个空的 200 流让客户端报 "Stream ended without finish_reason"。
func TestOaiResponsesStreamHandlerRejectsEmptyStream(t *testing.T) {
	gin.SetMode(gin.TestMode)
	prevTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = prevTimeout })

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	info := &relaycommon.RelayInfo{
		RelayFormat: types.RelayFormatOpenAIResponses,
		RelayMode:   relayconstant.RelayModeResponses,
		IsStream:    true,
		DisablePing: true,
		StartTime:   time.Now(),
		RequestId:   "req_empty",
		ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "mapped"},
	}
	usage, apiErr := OaiResponsesStreamHandler(c, info, &http.Response{
		StatusCode: http.StatusOK,
		Header:     make(http.Header),
		Body:       io.NopCloser(strings.NewReader("")),
	})
	require.Nil(t, usage)
	require.NotNil(t, apiErr)
	assert.Equal(t, http.StatusBadGateway, apiErr.StatusCode)
}
