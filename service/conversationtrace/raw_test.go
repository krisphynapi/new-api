package conversationtrace

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetRawStore(t *testing.T) {
	t.Helper()
	t.Setenv(rawDirEnv, t.TempDir())
	rawStore.Lock()
	rawStore.loaded = false
	rawStore.summaries = make(map[string]RawSummary)
	rawStore.Unlock()
	t.Cleanup(func() {
		rawStore.Lock()
		rawStore.loaded = false
		rawStore.summaries = make(map[string]RawSummary)
		rawStore.Unlock()
	})
}

func setRawSettings(t *testing.T, mode string) {
	t.Helper()
	raw, err := common.Marshal(Settings{Enabled: true, Mode: mode, AllGroups: true, RetentionDays: 30, MaxSizeMB: 1024})
	require.NoError(t, err)
	common.OptionMapRWMutex.Lock()
	previous := common.OptionMap[SettingsOptionKey]
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	common.OptionMap[SettingsOptionKey] = string(raw)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if previous == "" {
			delete(common.OptionMap, SettingsOptionKey)
		} else {
			common.OptionMap[SettingsOptionKey] = previous
		}
		common.OptionMapRWMutex.Unlock()
	})
}

func TestRawCaptureKeepsUpstreamFieldsAndRedactsSiteAndSecrets(t *testing.T) {
	gin.SetMode(gin.TestMode)
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	t.Setenv("CONVERSATION_TRACE_SITE_HOSTS", "site.example")

	body := `{"model":"gpt-real","input":"visit https://site.example/path","prompt_cache_key":"cache-1","session_id":"sess-1","metadata":{"keep":true}}`
	upstreamReq := httptest.NewRequest(http.MethodPost, "https://upstream.example/v1/responses?key=secret", strings.NewReader(body))
	upstreamReq.Header.Set("Authorization", "Bearer sk-secret123456")
	upstreamReq.Header.Set("X-Request-Id", "client-request")
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "https://gateway.example/v1/responses", strings.NewReader(body))
	ctx.Request.Header.Set("Session-Id", "sess-1")
	ctx.Set(common.RequestIdKey, "req-123")
	ctx.Set("username", "alice")
	info := &relaycommon.RelayInfo{
		RequestId: "req-123", UserId: 7, UsingGroup: "team", OriginModelName: "gpt-requested",
		RelayFormat: "openai_responses", StartTime: time.Now().UTC().Add(-time.Second),
		ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 12, ChannelType: 1, UpstreamModelName: "gpt-real", ApiKey: "sk-secret123456"},
	}
	capture := StartRawCapture(ctx, info, upstreamReq)
	require.NotNil(t, capture)
	upstreamResp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": {"application/json"}, "X-Request-Id": {"upstream-req-1"}, "Set-Cookie": {"session=secret"}},
		Body:       io.NopCloser(strings.NewReader(`{"id":"resp-1","model":"gpt-real","usage":{"input_tokens":5,"output_tokens":7},"output":[{"text":"site.example sk-secret123456"}]}`)),
	}
	capture.WrapResponse(upstreamResp)
	_, err := io.ReadAll(upstreamResp.Body)
	require.NoError(t, err)
	require.NoError(t, upstreamResp.Body.Close())

	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	record, err := GetRaw(items[0].ID)
	require.NoError(t, err)
	assert.Equal(t, "req-123", record.RequestID)
	assert.Equal(t, "upstream-req-1", record.UpstreamRequestID)
	assert.Equal(t, "resp-1", record.ResponseID)
	assert.Equal(t, "gpt-requested", record.Model)
	assert.Equal(t, "gpt-real", record.UpstreamModel)
	assert.Equal(t, "gpt-real", record.ResponseModel)
	assert.Equal(t, "sess-1", record.SessionID)
	assert.Equal(t, "cache-1", record.PromptCacheKey)
	assert.Equal(t, http.StatusOK, record.StatusCode)
	assert.False(t, record.Stream)
	assert.JSONEq(t, `{"input_tokens":5,"output_tokens":7}`, string(record.Usage))
	assert.NotContains(t, string(record.Usage), "sk-secret")
	requestJSON, err := common.Marshal(record.Request)
	require.NoError(t, err)
	assert.Contains(t, string(requestJSON), `"model":"gpt-real"`)
	assert.Contains(t, string(requestJSON), `"keep":true`)
	assert.NotContains(t, string(requestJSON), "site.example")
	assert.Contains(t, string(requestJSON), "[site]")
	responseJSON, err := common.Marshal(record.Response)
	require.NoError(t, err)
	assert.NotContains(t, string(responseJSON), "sk-secret123456")
	assert.NotContains(t, string(responseJSON), "site.example")
	assert.Contains(t, string(responseJSON), "[redacted]")
	encoded, err := common.Marshal(record)
	require.NoError(t, err)
	for _, field := range []string{`"request_id":"req-123"`, `"request_started_at":`, `"model":"gpt-requested"`, `"upstream_model":"gpt-real"`, `"usage":{"input_tokens":5,"output_tokens":7}`, `"status_code":200`, `"session_id":"sess-1"`, `"prompt_cache_key":"cache-1"`, `"request":{`, `"response":{`} {
		assert.Contains(t, string(encoded), field)
	}
	for _, field := range []string{`"user_id"`, `"username"`, `"group"`, `"channel_id"`, `"channel_name"`, `"channel_type"`, `"upstream_url"`, `"request_headers"`, `"response_headers"`} {
		assert.NotContains(t, string(encoded), field)
	}
}

func TestRawCaptureRecordsStreamEventsAndUsage(t *testing.T) {
	gin.SetMode(gin.TestMode)
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "https://gateway.example/v1/chat/completions", strings.NewReader(`{"model":"gpt-real","stream":true}`))
	ctx.Set(common.RequestIdKey, "req-stream")
	info := &relaycommon.RelayInfo{RequestId: "req-stream", UserId: 8, UsingGroup: "team", OriginModelName: "gpt-requested", RelayFormat: "openai", IsStream: true, ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 3, UpstreamModelName: "gpt-real"}}
	req := httptest.NewRequest(http.MethodPost, "https://upstream.example/v1/chat/completions", strings.NewReader(`{"model":"gpt-real","stream":true}`))
	capture := StartRawCapture(ctx, info, req)
	require.NotNil(t, capture)
	stream := "data: {\"id\":\"chat-1\",\"model\":\"gpt-real\",\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\ndata: {\"id\":\"chat-1\",\"model\":\"gpt-real\",\"choices\":[],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":1,\"total_tokens\":3}}\n\ndata: [DONE]\n\n"
	resp := &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: io.NopCloser(strings.NewReader(stream))}
	capture.WrapResponse(resp)
	_, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	record, err := GetRaw(items[0].ID)
	require.NoError(t, err)
	assert.True(t, record.Stream)
	assert.Equal(t, "chat-1", record.ResponseID)
	assert.JSONEq(t, `{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}`, string(record.Usage))
	require.Len(t, record.StreamEvents, 3)
	assert.Contains(t, record.StreamEvents[0], "data:")
	assert.Contains(t, string(record.Response.(string)), "[DONE]")
}

func TestSaveModeSelectsConversationOrRawCapture(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeConversation)
	assert.True(t, ShouldCaptureConversation(1, "default", "m"))
	assert.False(t, ShouldCaptureRaw(1, "default", "m"))
	setRawSettings(t, ModeRawdata)
	assert.False(t, ShouldCaptureConversation(1, "default", "m"))
	assert.True(t, ShouldCaptureRaw(1, "default", "m"))
	setRawSettings(t, ModeBoth)
	assert.True(t, ShouldCaptureConversation(1, "default", "m"))
	assert.True(t, ShouldCaptureRaw(1, "default", "m"))
}

func TestRawWireBodyDecodesTransportCompressionForCredentialRedaction(t *testing.T) {
	var compressed bytes.Buffer
	writer := gzip.NewWriter(&compressed)
	_, err := writer.Write([]byte(`{"model":"real","api_key":"sk-wire-secret-123456","prompt":"hello"}`))
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	decoded, encoding, truncated := decodeRawWireBody(compressed.Bytes(), "gzip")
	assert.Empty(t, encoding)
	assert.False(t, truncated)
	redactor := newRawRedactor(nil, []string{"sk-wire-secret-123456"})
	value, _ := redactRawBody(decoded, "application/json", redactor)
	data, err := common.Marshal(value)
	require.NoError(t, err)
	assert.JSONEq(t, `{"model":"real","api_key":"[redacted]","prompt":"hello"}`, string(data))
}
