package conversationtrace

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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
	upstreamReq.Header.Set("Content-Type", "application/json")
	upstreamReq.Header.Set("X-Request-Id", "client-request")
	upstreamReq.Header.Set("X-Trace-Detail", "keep-this-header")
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "https://gateway.example/v1/responses", strings.NewReader(body))
	ctx.Request.Header.Set("Session-Id", "sess-1")
	ctx.Set(common.RequestIdKey, "req-123")
	ctx.Set("username", "alice")
	ctx.Set("channel_name", "provider-channel")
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
	assert.Equal(t, "alice", items[0].Username)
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
	assert.Equal(t, 12, record.ChannelID)
	assert.Equal(t, "provider-channel", record.ChannelName)
	assert.Equal(t, "POST", record.RequestMethod)
	assert.Equal(t, "keep-this-header", record.RequestHeaders["X-Trace-Detail"][0])
	assert.False(t, record.Stream)
	assert.JSONEq(t, `{"input_tokens":5,"output_tokens":7}`, string(record.Usage))
	assert.NotContains(t, string(record.Usage), "sk-secret")
	assert.Contains(t, string(record.Request), `"model":"gpt-real"`)
	assert.Contains(t, string(record.Request), `"keep":true`)
	assert.NotContains(t, string(record.Request), "site.example")
	assert.Contains(t, string(record.Request), "[site]")
	assert.NotContains(t, string(record.Response), "sk-secret123456")
	assert.NotContains(t, string(record.Response), "site.example")
	assert.Contains(t, string(record.Response), "[redacted]")
	encoded, err := common.Marshal(record)
	require.NoError(t, err)
	for _, field := range []string{`"request_id":"req-123"`, `"request_started_at":`, `"model":"gpt-requested"`, `"upstream_model":"gpt-real"`, `"usage":{"input_tokens":5,"output_tokens":7}`, `"status_code":200`, `"session_id":"sess-1"`, `"prompt_cache_key":"cache-1"`, `"request":{`, `"response":{`} {
		assert.Contains(t, string(encoded), field)
	}
	for _, field := range []string{`"user_id"`, `"username"`, `"group"`} {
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
	assert.Contains(t, string(record.Response), "[DONE]")
}

func TestRawStatsSummarizeCallsTokensAndFilters(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	created := time.Now().UTC()
	records := []*RawRecord{
		{
			Version: rawVersion, ID: "30000000-0000-4000-8000-000000000001",
			CreatedAt: created, RequestStartedAt: created, DurationMS: 100,
			Protocol: "openai", Model: "shared", ChannelName: "one", StatusCode: http.StatusOK,
			Usage: common.RawMessage(`{"input_tokens":5,"output_tokens":7,"total_tokens":12,"input_tokens_details":{"cached_tokens":3}}`),
		},
		{
			Version: rawVersion, ID: "30000000-0000-4000-8000-000000000002",
			CreatedAt: created.Add(-time.Minute), RequestStartedAt: created.Add(-time.Minute), DurationMS: 200,
			Protocol: "openai", Model: "other", ChannelName: "two", StatusCode: http.StatusBadGateway,
			Stream: true, Truncated: true, Error: "upstream failed",
			Usage: common.RawMessage(`{"input_tokens":4,"output_tokens":0}`),
			UsageEvents: []common.RawMessage{
				common.RawMessage(`{"input_tokens":4,"cache_creation_input_tokens":1,"cache_read_input_tokens":2,"output_tokens":0}`),
				common.RawMessage(`{"output_tokens":9}`),
			},
		},
		{
			Version: rawVersion, ID: "30000000-0000-4000-8000-000000000003",
			CreatedAt: created.Add(-2 * time.Minute), RequestStartedAt: created.Add(-2 * time.Minute), DurationMS: 50,
			Protocol: "openai_responses", Model: "shared", ChannelName: "one", StatusCode: http.StatusOK,
			Usage: common.RawMessage(`{"promptTokenCount":10,"candidatesTokenCount":5,"totalTokenCount":15}`),
		},
	}
	for _, record := range records {
		require.NoError(t, storeRawRecord(record, "alice"))
	}

	items, total, stats, filtered, err := ListRawWithStats(RawQuery{Model: "shared"})
	require.NoError(t, err)
	assert.Equal(t, 2, total)
	assert.Len(t, items, 2)
	assert.Equal(t, RawStats{
		Calls: 3, Size: stats.Size, Success: 2, Failed: 1, Streaming: 1, Truncated: 1,
		DurationMS: 350, InputTokens: 22, OutputTokens: 21, TotalTokens: 43, UsageCalls: 3,
		ByModel: stats.ByModel,
	}, stats)
	assert.Positive(t, stats.Size)
	require.Len(t, stats.ByModel, 2)
	byModel := make(map[string]RawModelStats, len(stats.ByModel))
	for _, modelStats := range stats.ByModel {
		byModel[modelStats.Model] = modelStats
	}
	shared := byModel["shared"]
	assert.Equal(t, 2, shared.Calls)
	assert.Positive(t, shared.Size)
	assert.Equal(t, 2, shared.Success)
	assert.Zero(t, shared.Failed)
	assert.Zero(t, shared.Streaming)
	assert.Zero(t, shared.Truncated)
	assert.Equal(t, int64(150), shared.DurationMS)
	assert.Equal(t, int64(15), shared.InputTokens)
	assert.Equal(t, int64(12), shared.OutputTokens)
	assert.Equal(t, int64(27), shared.TotalTokens)
	assert.Equal(t, 2, shared.UsageCalls)
	assert.Equal(t, 2, shared.UnexportedRecords)
	assert.Equal(t, shared.Size, shared.UnexportedSize)
	assert.Zero(t, shared.UploadedRecords)
	assert.Zero(t, shared.UploadedSize)
	other := byModel["other"]
	assert.Equal(t, 1, other.Calls)
	assert.Positive(t, other.Size)
	assert.Zero(t, other.Success)
	assert.Equal(t, 1, other.Failed)
	assert.Equal(t, 1, other.Streaming)
	assert.Equal(t, 1, other.Truncated)
	assert.Equal(t, int64(200), other.DurationMS)
	assert.Equal(t, int64(7), other.InputTokens)
	assert.Equal(t, int64(9), other.OutputTokens)
	assert.Equal(t, int64(16), other.TotalTokens)
	assert.Equal(t, 1, other.UsageCalls)
	assert.Equal(t, 1, other.UnexportedRecords)
	assert.Equal(t, other.Size, other.UnexportedSize)
	assert.Zero(t, other.UploadedRecords)
	assert.Zero(t, other.UploadedSize)
	assert.Equal(t, stats.Size, shared.Size+other.Size)
	for index := 1; index < len(stats.ByModel); index++ {
		previous, current := stats.ByModel[index-1], stats.ByModel[index]
		if previous.Size == current.Size {
			if previous.Calls == current.Calls {
				assert.LessOrEqual(t, previous.Model, current.Model)
			} else {
				assert.GreaterOrEqual(t, previous.Calls, current.Calls)
			}
		} else {
			assert.Greater(t, previous.Size, current.Size)
		}
	}
	assert.Equal(t, RawStats{
		Calls: 2, Size: filtered.Size, Success: 2, DurationMS: 150,
		InputTokens: 15, OutputTokens: 12, TotalTokens: 27, UsageCalls: 2,
		ByModel: filtered.ByModel,
	}, filtered)
	assert.Positive(t, filtered.Size)
	require.Len(t, filtered.ByModel, 1)
	assert.Equal(t, shared, filtered.ByModel[0])
	encodedStats, err := common.Marshal(stats)
	require.NoError(t, err)
	assert.Contains(t, string(encodedStats), `"by_model":[`)
	assert.Contains(t, string(encodedStats), `"model":"shared"`)

	allItems, allTotal, _, _, err := ListRawWithStats(RawQuery{})
	require.NoError(t, err)
	assert.Equal(t, 3, allTotal)
	var streamed RawSummary
	for _, item := range allItems {
		if item.ID == records[1].ID {
			streamed = item
		}
	}
	assert.Equal(t, int64(7), streamed.InputTokens)
	assert.Equal(t, int64(9), streamed.OutputTokens)
	assert.Equal(t, int64(16), streamed.TotalTokens)
	assert.True(t, streamed.UsageReported)
}

func TestRawModelStatsBreakdownByUploadState(t *testing.T) {
	uploadedAt := time.Now().UTC()
	stats := RawModelStats{}
	for _, item := range []RawSummary{
		{Model: "model-a", Size: 100, UploadedAt: &uploadedAt},
		{Model: "model-a", Size: 200},
		{Model: "model-a", Size: 300, UploadChunk: "chunk-1"},
	} {
		stats.add(item)
	}
	assert.Equal(t, 3, stats.Calls)
	assert.Equal(t, int64(600), stats.Size)
	assert.Equal(t, 1, stats.UploadedRecords)
	assert.Equal(t, int64(100), stats.UploadedSize)
	assert.Equal(t, 1, stats.UnexportedRecords)
	assert.Equal(t, int64(200), stats.UnexportedSize)
	encoded, err := common.Marshal(stats)
	require.NoError(t, err)
	assert.Contains(t, string(encoded), `"uploaded_records":1`)
	assert.Contains(t, string(encoded), `"uploaded_size":100`)
	assert.Contains(t, string(encoded), `"unexported_records":1`)
	assert.Contains(t, string(encoded), `"unexported_size":200`)
}

func TestRawStatsByModelFallsBackToUpstreamAndUnknown(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	created := time.Now().UTC()
	records := []*RawRecord{
		{
			Version: rawVersion, ID: "30100000-0000-4000-8000-000000000001",
			CreatedAt: created, RequestStartedAt: created, Protocol: "openai",
			UpstreamModel: "upstream-only", StatusCode: http.StatusOK,
		},
		{
			Version: rawVersion, ID: "30100000-0000-4000-8000-000000000002",
			CreatedAt: created.Add(-time.Minute), RequestStartedAt: created.Add(-time.Minute),
			Protocol: "openai", StatusCode: http.StatusOK,
		},
	}
	for _, record := range records {
		require.NoError(t, storeRawRecord(record, "alice"))
	}
	_, _, stats, _, err := ListRawWithStats(RawQuery{})
	require.NoError(t, err)
	require.Len(t, stats.ByModel, 2)
	models := make(map[string]bool, len(stats.ByModel))
	for _, modelStats := range stats.ByModel {
		models[modelStats.Model] = true
	}
	assert.True(t, models["upstream-only"])
	assert.True(t, models["unknown"])
}

func TestValidateBatchAcceptsLargeSelections(t *testing.T) {
	ids := make([]string, 0, 60)
	for i := range 60 {
		ids = append(ids, fmt.Sprintf("32000000-0000-4000-8000-%012d", i))
	}
	validated, err := ValidateBatch(ids)
	require.NoError(t, err)
	assert.Len(t, validated, 60)
	_, err = ValidateBatch(nil)
	assert.ErrorIs(t, err, ErrBatchSize)
	_, err = ValidateBatch([]string{"not-a-trace-id"})
	assert.ErrorIs(t, err, ErrInvalidID)
}

func TestRawBatchSelectionExportsAndDeletesMatchingRecords(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	created := time.Now().UTC()
	records := []*RawRecord{
		{
			Version: rawVersion, ID: "31000000-0000-4000-8000-000000000001",
			CreatedAt: created, RequestStartedAt: created, Model: "shared", Protocol: "openai", StatusCode: http.StatusOK,
		},
		{
			Version: rawVersion, ID: "31000000-0000-4000-8000-000000000002",
			CreatedAt: created.Add(-time.Minute), RequestStartedAt: created.Add(-time.Minute), Model: "shared", Protocol: "openai", StatusCode: http.StatusOK,
		},
		{
			Version: rawVersion, ID: "31000000-0000-4000-8000-000000000003",
			CreatedAt: created.Add(-2 * time.Minute), RequestStartedAt: created.Add(-2 * time.Minute), Model: "other", Protocol: "openai", StatusCode: http.StatusOK,
		},
	}
	for _, record := range records {
		require.NoError(t, storeRawRecord(record, "alice"))
	}

	ids, err := RawIDs(RawQuery{Model: "shared"})
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{records[0].ID, records[1].ID}, ids)

	var archive bytes.Buffer
	require.NoError(t, WriteRawZIPQuery(&archive, RawQuery{Model: "shared"}))
	reader, err := zip.NewReader(bytes.NewReader(archive.Bytes()), int64(archive.Len()))
	require.NoError(t, err)
	assert.Len(t, reader.File, 2)

	deleted, failed, err := DeleteRawQuery(RawQuery{Model: "shared"})
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{records[0].ID, records[1].ID}, deleted)
	assert.Empty(t, failed)
	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	assert.Equal(t, 1, total)
	assert.Equal(t, records[2].ID, items[0].ID)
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

func TestReconcileRawRedactsLegacyIdentityWithoutDeletingCalls(t *testing.T) {
	resetRawStore(t)
	t.Setenv("CONVERSATION_TRACE_SITE_HOSTS", "gateway.example")
	id := "20000000-0000-4000-8000-000000000001"
	created := time.Now().UTC()
	legacy := `{"version":1,"id":"` + id + `","user_id":7,"username":"alice","group":"team","channel_id":9,"channel_name":"upstream","upstream_url":"https://gateway.example/api?key=sk-oldsecret-12345","request_id":"req-1","created_at":"` + created.Format(time.RFC3339Nano) + `","request_started_at":"` + created.Format(time.RFC3339Nano) + `","duration_ms":10,"protocol":"openai","model":"gpt-real","status_code":200,"usage":{"total_tokens":3},"request_headers":{"Authorization":["Bearer sk-oldsecret-12345"]},"request":{"model":"gpt-real","url":"https://gateway.example/path","api_key":"sk-oldsecret-12345","prompt":"keep"},"response":{"id":"resp-1","model":"gpt-real","usage":{"total_tokens":3},"output":"https://gateway.example/out"}}`
	require.NoError(t, ensureRawDir())
	require.NoError(t, os.WriteFile(filepath.Join(RawDirectory(), id+".json"), []byte(legacy), 0600))
	index := map[string]RawSummary{id: {ID: id, RequestID: "req-1", CreatedAt: created, RequestStartedAt: created, Model: "gpt-real", Protocol: "openai", Size: int64(len(legacy))}}
	encodedIndex, err := common.Marshal(index)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(RawDirectory(), rawIndexName), encodedIndex, 0600))

	result, err := ReconcileRaw(t.Context(), SiteHosts("gateway.example"))
	require.NoError(t, err)
	assert.Equal(t, RawReconcileResult{Scanned: 1, Updated: 1}, result)
	data, err := os.ReadFile(filepath.Join(RawDirectory(), id+".json"))
	require.NoError(t, err)
	for _, forbidden := range []string{`"user_id"`, `"username"`, `"group"`, "gateway.example", "sk-oldsecret-12345"} {
		assert.NotContains(t, string(data), forbidden)
	}
	assert.Contains(t, string(data), `"prompt":"keep"`)
	assert.Contains(t, string(data), `"total_tokens":3`)
	assert.Contains(t, string(data), `"channel_id":9`)
	assert.Contains(t, string(data), `"channel_name":"upstream"`)
	assert.Contains(t, string(data), `"upstream_url":"https://[site]/api?key=%5Bredacted%5D"`)
	assert.Contains(t, string(data), `"request_headers":{"Authorization":["[redacted]"]}`)
	indexData, err := os.ReadFile(filepath.Join(RawDirectory(), rawIndexName))
	require.NoError(t, err)
	assert.NotContains(t, string(indexData), `"user_id"`)
	assert.NotContains(t, string(indexData), `"group"`)
	assert.Contains(t, string(indexData), `"username":"alice"`)

	record, err := GetRaw(id)
	require.NoError(t, err)
	assert.Equal(t, "req-1", record.RequestID)
	assert.Equal(t, "gpt-real", record.Model)
	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	assert.Equal(t, 1, total)
	assert.Equal(t, "alice", items[0].Username)
	assert.Equal(t, int64(3), items[0].TotalTokens)
	assert.True(t, items[0].UsageReported)
	assert.Equal(t, http.StatusOK, record.StatusCode)
	second, err := ReconcileRaw(t.Context(), SiteHosts("gateway.example"))
	require.NoError(t, err)
	assert.Equal(t, RawReconcileResult{}, second)
}
