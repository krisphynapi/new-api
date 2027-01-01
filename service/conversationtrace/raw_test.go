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
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetRawStoreState() {
	rawStore.Lock()
	rawStore.loaded = false
	rawStore.indexPath = ""
	rawStore.stamp = rawIndexStamp{}
	rawStore.mergedPendingIDs = nil
	rawStore.summaries = make(map[string]RawSummary)
	rawStore.Unlock()
}

func stopRawCaptureWorkerForTest() {
	rawAsync.stopOnce.Do(func() {
		rawAsync.mu.Lock()
		close(rawAsync.stopCh)
		rawAsync.mu.Unlock()
	})
	rawAsync.wg.Wait()
}

func resetRawAsyncForTest() {
	stopRawCaptureWorkerForTest()
	rawAsync.mu.Lock()
	rawAsync.queue = nil
	rawAsync.pending = make(map[string]RawSummary)
	rawAsync.compactRequested = false
	rawAsync.stopCh = make(chan struct{})
	rawAsync.wake = make(chan struct{}, 1)
	rawAsync.startOnce = sync.Once{}
	rawAsync.stopOnce = sync.Once{}
	rawAsync.mu.Unlock()
}

// pauseRawCaptureWorkerForTest prevents the background worker from starting
// so tests can drive rawDrainCaptureQueue/rawFlushPendingIndex deterministically.
func pauseRawCaptureWorkerForTest(t *testing.T) {
	t.Helper()
	rawAsync.startOnce.Do(func() {})
	stopRawCaptureWorkerForTest()
}

// waitRawIndexSettled polls real queue/pending/compaction state until the
// background worker has drained everything and the index holds exactly
// wantCount entries (plus every indexedID when provided). It uses no fixed
// sleeps: require.Eventually only retries while the condition is unmet.
func waitRawIndexSettled(t *testing.T, wantCount int, indexedIDs ...string) {
	t.Helper()
	require.Eventually(t, func() bool {
		rawAsync.mu.Lock()
		busy := len(rawAsync.queue) > 0 || len(rawAsync.pending) > 0 || rawAsync.compactRequested
		rawAsync.mu.Unlock()
		if busy {
			return false
		}
		rawStore.Lock()
		defer rawStore.Unlock()
		if err := loadRawIndexLocked(); err != nil {
			return false
		}
		if wantCount >= 0 && len(rawStore.summaries) != wantCount {
			return false
		}
		for _, id := range indexedIDs {
			if _, ok := rawStore.summaries[id]; !ok {
				return false
			}
		}
		return true
	}, 5*time.Second, 5*time.Millisecond)
}

func resetRawStore(t *testing.T) {
	t.Helper()
	resetRawAsyncForTest()
	t.Setenv(rawDirEnv, t.TempDir())
	resetRawStoreState()
	t.Cleanup(func() {
		resetRawAsyncForTest()
		resetRawStoreState()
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
	waitRawIndexSettled(t, 1)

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
	waitRawIndexSettled(t, 1)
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

func newAsyncTestCapture(t *testing.T) (*RawCapture, *http.Response) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	body := `{"model":"gpt-requested","session_id":"sess-async"}`
	upstreamReq := httptest.NewRequest(http.MethodPost, "https://upstream.example/v1/responses", strings.NewReader(body))
	upstreamReq.Header.Set("Content-Type", "application/json")
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "https://gateway.example/v1/responses", strings.NewReader(body))
	ctx.Set(common.RequestIdKey, "req-async")
	ctx.Set("username", "alice")
	info := &relaycommon.RelayInfo{
		RequestId: "req-async", UserId: 7, UsingGroup: "team", OriginModelName: "gpt-requested",
		RelayFormat: "openai_responses", StartTime: time.Now().UTC().Add(-time.Second),
		ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 12, ChannelType: 1, UpstreamModelName: "gpt-real", ApiKey: "sk-secret123456"},
	}
	capture := StartRawCapture(ctx, info, upstreamReq)
	require.NotNil(t, capture)
	resp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": {"application/json"}},
		Body: io.NopCloser(strings.NewReader(
			`{"id":"resp-async","model":"gpt-real","usage":{"input_tokens":5,"output_tokens":7,"total_tokens":12}}`)),
	}
	capture.WrapResponse(resp)
	return capture, resp
}

func newAsyncTestRawRecord(id, model string, createdAt time.Time, usage common.RawMessage) *RawRecord {
	return &RawRecord{
		Version: rawVersion, ID: id,
		CreatedAt: createdAt, RequestStartedAt: createdAt, DurationMS: 10,
		Protocol: "openai", Model: model, ChannelName: "channel", StatusCode: http.StatusOK,
		Usage: usage,
	}
}

// TestRawCaptureFinishReturnsBeforeIndexFlush proves Finish only snapshots
// and enqueues work: while the index lock is held by the test, the worker
// cannot flush and index.json must not exist yet. No timing assertion is
// used.
func TestRawCaptureFinishReturnsBeforeIndexFlush(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	_, resp := newAsyncTestCapture(t)

	indexPath := filepath.Join(RawDirectory(), rawIndexName)
	func() {
		rawStore.Lock()
		defer rawStore.Unlock()
		_, readErr := io.ReadAll(resp.Body)
		require.NoError(t, readErr)
		require.NoError(t, resp.Body.Close())
		if _, statErr := os.Stat(indexPath); !os.IsNotExist(statErr) {
			data, _ := os.ReadFile(indexPath)
			assert.Fail(t, "Finish must not synchronously write index.json", string(data))
		}
	}()

	waitRawIndexSettled(t, 1)
	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	assert.Equal(t, "alice", items[0].Username)
	assert.Equal(t, int64(12), items[0].TotalTokens)
	record, err := GetRaw(items[0].ID)
	require.NoError(t, err)
	assert.Equal(t, "resp-async", record.ResponseID)
}

// TestRawCaptureFinishStagesSnapshotAndBatchesIndexFlush deterministically
// proves the request path only snapshots and enqueues: with the worker paused
// the queue holds the job while neither record file nor index.json exists;
// draining builds/persists the record and stages pending but still writes no
// index; only the batch flush persists index.json. No sleep or timing
// assertion is used.
func TestRawCaptureFinishStagesSnapshotAndBatchesIndexFlush(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	pauseRawCaptureWorkerForTest(t)
	_, resp := newAsyncTestCapture(t)

	_, readErr := io.ReadAll(resp.Body)
	require.NoError(t, readErr)
	require.NoError(t, resp.Body.Close())

	rawAsync.mu.Lock()
	require.Len(t, rawAsync.queue, 1)
	assert.Empty(t, rawAsync.pending)
	rawAsync.mu.Unlock()

	// No record/index JSON was created on the request goroutine; the only
	// directory entry may be the cross-process flock file.
	jsonFiles, globErr := filepath.Glob(filepath.Join(RawDirectory(), "*.json"))
	require.NoError(t, globErr)
	assert.Empty(t, jsonFiles)
	indexPath := filepath.Join(RawDirectory(), rawIndexName)
	assert.NoFileExists(t, indexPath)

	// Worker drain performs build + record file write + pending staging, but
	// the index is still not flushed.
	rawDrainCaptureQueue()
	rawAsync.mu.Lock()
	assert.Empty(t, rawAsync.queue)
	require.Len(t, rawAsync.pending, 1)
	var id string
	for pendingID := range rawAsync.pending {
		id = pendingID
	}
	rawAsync.mu.Unlock()
	assert.NoFileExists(t, indexPath)

	// The batch flush is the first index write.
	rawFlushPendingIndex()
	waitRawIndexSettled(t, 1, id)
	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	assert.Equal(t, id, items[0].ID)
	assert.Equal(t, "alice", items[0].Username)
	assert.Equal(t, int64(12), items[0].TotalTokens)
	record, err := GetRaw(id)
	require.NoError(t, err)
	assert.Equal(t, "resp-async", record.ResponseID)
}

// TestRawCaptureDurationUsesFinishTimestamp pins DurationMS to the Finish
// moment so queue delay cannot inflate it.
func TestRawCaptureDurationUsesFinishTimestamp(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	capture, _ := newAsyncTestCapture(t)
	started := time.Now().UTC().Add(-1500 * time.Millisecond)
	capture.startedAt = started
	finished := started.Add(2500 * time.Millisecond)

	capture.mu.Lock()
	snapshot := capture.snapshotLocked(finished)
	capture.mu.Unlock()
	record, _, err := buildRawRecordFromSnapshot(snapshot)
	require.NoError(t, err)
	assert.Equal(t, int64(2500), record.DurationMS)
}

func TestRawAsyncWorkerBatchFlushPersistsEveryRecord(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	pauseRawCaptureWorkerForTest(t)

	const count = 12
	created := time.Now().UTC()
	ids := make([]string, 0, count)
	for i := range count {
		id := fmt.Sprintf("38000000-0000-4000-8000-%012d", i+1)
		ids = append(ids, id)
		// Stage through the same persist+pending helper the worker uses
		// after building a snapshot.
		require.NoError(t, rawPersistPreparedRecord(
			newAsyncTestRawRecord(id, "batch-model", created.Add(time.Duration(i)*time.Second), common.RawMessage(`{"input_tokens":1,"output_tokens":2}`)),
			"alice",
		))
	}

	// A single batch flush writes every staged summary at once.
	rawFlushPendingIndex()

	rawAsync.mu.Lock()
	assert.Empty(t, rawAsync.queue)
	assert.Empty(t, rawAsync.pending)
	rawAsync.mu.Unlock()

	waitRawIndexSettled(t, count, ids...)
	_, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	assert.Equal(t, count, total)
	for _, id := range ids {
		record, err := GetRaw(id)
		require.NoError(t, err)
		assert.Equal(t, id, record.ID)
	}
}

// TestRawAsyncFlushMergesExternalSlotIndexWrites simulates another slot
// process rewriting index.json between this process's flush cycles and proves
// the reload-before-merge path never drops the foreign entry.
func TestRawAsyncFlushMergesExternalSlotIndexWrites(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	pauseRawCaptureWorkerForTest(t)
	created := time.Now().UTC()

	idA := "38000000-0000-4000-8000-000000000001"
	idB := "38000000-0000-4000-8000-000000000002"
	idC := "38000000-0000-4000-8000-000000000003"

	require.NoError(t, rawPersistPreparedRecord(newAsyncTestRawRecord(idA, "local-model", created, nil), "alice"))
	rawFlushPendingIndex()

	indexPath := filepath.Join(RawDirectory(), rawIndexName)
	diskData, err := os.ReadFile(indexPath)
	require.NoError(t, err)
	var external map[string]RawSummary
	require.NoError(t, common.Unmarshal(diskData, &external))
	external[idB] = RawSummary{
		ID: idB, CreatedAt: created, RequestStartedAt: created,
		Model: "external-slot-model", Protocol: "openai", StatusCode: http.StatusOK, Size: 42,
	}
	externalData, err := common.Marshal(external)
	require.NoError(t, err)
	require.NoError(t, writeAtomic(indexPath, externalData, 0o600))
	// Force the next load to treat the disk index as changed, as a stamp
	// mismatch from another slot process would.
	rawStore.Lock()
	rawStore.loaded = false
	rawStore.Unlock()

	require.NoError(t, rawPersistPreparedRecord(newAsyncTestRawRecord(idC, "local-model", created.Add(time.Second), nil), "alice"))
	rawFlushPendingIndex()

	waitRawIndexSettled(t, 3, idA, idB, idC)
	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Equal(t, 3, total)
	byID := make(map[string]RawSummary, len(items))
	for _, item := range items {
		byID[item.ID] = item
	}
	require.Contains(t, byID, idB)
	assert.Equal(t, "external-slot-model", byID[idB].Model)
	assert.Equal(t, int64(42), byID[idB].Size)

	finalData, err := os.ReadFile(indexPath)
	require.NoError(t, err)
	var onDisk map[string]RawSummary
	require.NoError(t, common.Unmarshal(finalData, &onDisk))
	assert.Contains(t, onDisk, idA)
	assert.Contains(t, onDisk, idB)
	assert.Contains(t, onDisk, idC)
}

func TestRawAsyncSummaryCompactsOversizedUsageAndKeepsRecord(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	pauseRawCaptureWorkerForTest(t)
	created := time.Now().UTC()
	id := "38000000-0000-4000-8000-000000000004"
	bigUsage := common.RawMessage(`{"input_tokens":11,"output_tokens":22,"total_tokens":33,"details":{"padding":"` + strings.Repeat("a", 2200) + `"}}`)

	require.NoError(t, rawPersistPreparedRecord(newAsyncTestRawRecord(id, "compact-model", created, bigUsage), "alice"))
	rawFlushPendingIndex()
	waitRawIndexSettled(t, 1, id)

	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	assert.Nil(t, items[0].Usage)
	assert.Equal(t, int64(11), items[0].InputTokens)
	assert.Equal(t, int64(22), items[0].OutputTokens)
	assert.Equal(t, int64(33), items[0].TotalTokens)
	assert.True(t, items[0].UsageReported)

	// The per-record file keeps the full usage JSON for export/detail.
	record, err := GetRaw(id)
	require.NoError(t, err)
	assert.JSONEq(t, string(bigUsage), string(record.Usage))

	indexData, err := os.ReadFile(filepath.Join(RawDirectory(), rawIndexName))
	require.NoError(t, err)
	assert.NotContains(t, string(indexData), `"usage":`)
}

// TestRawLegacyIndexOversizedUsageSelfCompactsInBackground covers an old
// index whose entries omit usage_reported: token counters must be derived
// before compaction, and the worker must rewrite the index smaller.
func TestRawLegacyIndexOversizedUsageSelfCompactsInBackground(t *testing.T) {
	resetRawStore(t)
	setRawSettings(t, ModeRawdata)
	created := time.Now().UTC()
	id := "38000000-0000-4000-8000-000000000005"
	bigUsage := common.RawMessage(`{"input_tokens":11,"output_tokens":22,"total_tokens":33,"breakdown":{"padding":"` + strings.Repeat("b", 2200) + `"}}`)
	legacy := map[string]RawSummary{
		id: {
			ID: id, CreatedAt: created, RequestStartedAt: created,
			Model: "legacy-model", Protocol: "openai", StatusCode: http.StatusOK, Size: 10,
			Usage: bigUsage,
		},
	}
	legacyData, err := common.Marshal(legacy)
	require.NoError(t, err)
	require.NoError(t, ensureRawDir())
	indexPath := filepath.Join(RawDirectory(), rawIndexName)
	require.NoError(t, os.WriteFile(indexPath, legacyData, 0o600))

	// The read path derives tokens, compacts in memory and requests a
	// background rewrite; it must not persist the index inline.
	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	assert.Nil(t, items[0].Usage)
	assert.Equal(t, int64(11), items[0].InputTokens)
	assert.Equal(t, int64(22), items[0].OutputTokens)
	assert.Equal(t, int64(33), items[0].TotalTokens)
	assert.True(t, items[0].UsageReported)

	waitRawIndexSettled(t, 1, id)

	compactData, err := os.ReadFile(indexPath)
	require.NoError(t, err)
	assert.Less(t, len(compactData), len(legacyData))
	var onDisk map[string]RawSummary
	require.NoError(t, common.Unmarshal(compactData, &onDisk))
	stored, ok := onDisk[id]
	require.True(t, ok)
	assert.Empty(t, stored.Usage)
	assert.Equal(t, int64(11), stored.InputTokens)
	assert.Equal(t, int64(22), stored.OutputTokens)
	assert.Equal(t, int64(33), stored.TotalTokens)
	assert.True(t, stored.UsageReported)
}
