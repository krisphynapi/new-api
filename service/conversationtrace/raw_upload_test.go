package conversationtrace

import (
	"context"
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
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetRawUploadStore(t *testing.T) {
	t.Helper()
	rawUploadStore.Lock()
	rawUploadStore.loaded = false
	rawUploadStore.chunks = make(map[string]RawUploadChunk)
	rawUploadStore.Unlock()
	t.Cleanup(func() {
		rawUploadStore.Lock()
		rawUploadStore.loaded = false
		rawUploadStore.chunks = make(map[string]RawUploadChunk)
		rawUploadStore.Unlock()
	})
}

func setRawUploadSettingsForTest(t *testing.T, settings RawUploadSettings) {
	t.Helper()
	payload, err := common.Marshal(settings)
	require.NoError(t, err)
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previous := common.OptionMap[RawUploadSettingsOptionKey]
	common.OptionMap[RawUploadSettingsOptionKey] = string(payload)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if previous == "" {
			delete(common.OptionMap, RawUploadSettingsOptionKey)
		} else {
			common.OptionMap[RawUploadSettingsOptionKey] = previous
		}
		common.OptionMapRWMutex.Unlock()
	})
}

func rawUploadTestSettings(endpoint string) RawUploadSettings {
	return RawUploadSettings{
		Endpoint:  endpoint,
		Bucket:    "test-bucket",
		Region:    "ap-southeast-1",
		Prefix:    "incoming",
		AccessKey: "test-access",
		SecretKey: "test-secret",
	}
}

func rawUploadTestRecord(t *testing.T, id, model string, createdAt time.Time, payload string) *RawRecord {
	t.Helper()
	return &RawRecord{
		Version: rawVersion, ID: id, RequestID: "req-" + id[len(id)-4:],
		CreatedAt: createdAt, RequestStartedAt: createdAt,
		DurationMS: 10, Protocol: "openai", Model: model, UpstreamModel: model,
		StatusCode: http.StatusOK, Stream: false,
		Request:  common.RawMessage(`{"model":"` + model + `","input":"` + payload + `"}`),
		Response: common.RawMessage(`{"id":"resp-` + id[len(id)-4:] + `","output":"` + payload + `","usage":{"total_tokens":3}}`),
		Usage:    common.RawMessage(`{"total_tokens":3}`),
	}
}

func rawUploadTestDay() (dayStart time.Time, date, previousDate, nextDate string) {
	now := time.Now().In(beijingLocation)
	dayStart = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, beijingLocation)
	date = dayStart.Format("2006-01-02")
	previousDate = dayStart.AddDate(0, 0, -1).Format("2006-01-02")
	nextDate = dayStart.AddDate(0, 0, 1).Format("2006-01-02")
	return dayStart, date, previousDate, nextDate
}

func TestRawUploadSettingsValidationAndSecretPreservation(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	common.OptionMapRWMutex.Lock()
	previous := common.OptionMap[RawUploadSettingsOptionKey]
	delete(common.OptionMap, RawUploadSettingsOptionKey)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if previous == "" {
			delete(common.OptionMap, RawUploadSettingsOptionKey)
		} else {
			common.OptionMap[RawUploadSettingsOptionKey] = previous
		}
		common.OptionMapRWMutex.Unlock()
	})

	view := GetRawUploadSettingsView()
	assert.False(t, view.Configured)
	assert.False(t, view.SecretConfigured)

	valid := rawUploadTestSettings("https://s3.ap-southeast-1.amazonaws.com")
	saved, err := SaveRawUploadSettings(valid)
	require.NoError(t, err)
	assert.True(t, saved.Configured)
	assert.True(t, saved.SecretConfigured)
	encoded, err := common.Marshal(saved)
	require.NoError(t, err)
	assert.NotContains(t, string(encoded), "test-secret")
	assert.NotContains(t, string(encoded), "secret_key")

	next := valid
	next.Bucket = "changed-bucket"
	next.SecretKey = ""
	saved, err = SaveRawUploadSettings(next)
	require.NoError(t, err)
	assert.Equal(t, "changed-bucket", saved.Bucket)
	assert.True(t, saved.SecretConfigured)
	assert.Equal(t, "test-secret", loadRawUploadSettings().SecretKey)

	for name, mutate := range map[string]func(*RawUploadSettings){
		"endpoint scheme":   func(s *RawUploadSettings) { s.Endpoint = "ftp://example.com" },
		"endpoint userinfo": func(s *RawUploadSettings) { s.Endpoint = "https://user:pass@example.com" },
		"endpoint query":    func(s *RawUploadSettings) { s.Endpoint = "https://example.com?token=x" },
		"bucket":            func(s *RawUploadSettings) { s.Bucket = "Invalid_Bucket" },
		"region":            func(s *RawUploadSettings) { s.Region = "bad region" },
		"access key":        func(s *RawUploadSettings) { s.AccessKey = " bad" },
		"secret key":        func(s *RawUploadSettings) { s.SecretKey = "bad\nsecret" },
		"prefix root":       func(s *RawUploadSettings) { s.Prefix = "/raw" },
		"prefix traversal":  func(s *RawUploadSettings) { s.Prefix = "raw/../private" },
	} {
		settings := valid
		mutate(&settings)
		assert.Error(t, ValidateRawUploadSettings(settings), name)
	}
}

func TestRawUploadSettingsUsesEnvironmentFallback(t *testing.T) {
	resetRawUploadStore(t)
	common.OptionMapRWMutex.Lock()
	previous := common.OptionMap[RawUploadSettingsOptionKey]
	delete(common.OptionMap, RawUploadSettingsOptionKey)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if previous == "" {
			delete(common.OptionMap, RawUploadSettingsOptionKey)
		} else {
			common.OptionMap[RawUploadSettingsOptionKey] = previous
		}
		common.OptionMapRWMutex.Unlock()
	})
	t.Setenv(rawUploadEndpointEnv, "https://s3.example.com")
	t.Setenv(rawUploadBucketEnv, "env-bucket")
	t.Setenv(rawUploadRegionEnv, "us-east-1")
	t.Setenv(rawUploadPrefixEnv, "raw")
	t.Setenv(rawUploadAccessKeyEnv, "env-access")
	t.Setenv(rawUploadSecretKeyEnv, "env-secret")
	view := GetRawUploadSettingsView()
	assert.True(t, view.Configured)
	assert.True(t, view.SecretConfigured)
	assert.Equal(t, "env-bucket", view.Bucket)
}

func TestPrepareRawUploadGroupsByBeijingDateAndModel(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1 << 20
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })
	dayStart, date, previousDate, nextDate := rawUploadTestDay()

	records := []*RawRecord{
		rawUploadTestRecord(t, "33000000-0000-4000-8000-000000000001", "vendor/Claude Opus 5.5", dayStart.Add(-30*time.Minute).UTC(), "first"),
		rawUploadTestRecord(t, "33000000-0000-4000-8000-000000000002", "vendor/Claude Opus 5.5", dayStart.Add(30*time.Minute).UTC(), "second"),
		rawUploadTestRecord(t, "33000000-0000-4000-8000-000000000003", "vendor/Claude Opus 5.5", dayStart.Add(31*time.Minute).UTC(), "third"),
		rawUploadTestRecord(t, "33000000-0000-4000-8000-000000000004", "other-model", dayStart.Add(time.Hour).UTC(), "fourth"),
		rawUploadTestRecord(t, "33000000-0000-4000-8000-000000000005", "vendor/Claude Opus 5.5", dayStart.Add(24*time.Hour+30*time.Minute).UTC(), "fifth"),
	}
	for _, record := range records {
		require.NoError(t, storeRawRecord(record, "alice"))
	}

	result, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, result.Chunks, 4)
	assert.Equal(t, 4, result.Created)

	byKey := make(map[string]RawUploadChunk)
	for _, chunk := range result.Chunks {
		byKey[chunk.Date+"|"+chunk.Model] = chunk
	}
	previous := byKey[previousDate+"|vendor/Claude Opus 5.5"]
	require.NotZero(t, previous.ID)
	assert.Equal(t, 1, previous.Records)
	first := byKey[date+"|vendor/Claude Opus 5.5"]
	require.NotZero(t, first.ID)
	assert.Equal(t, "vendor_Claude Opus 5.5-"+date+".jsonl", first.FileName)
	assert.Equal(t, "incoming/"+date+"/vendor_Claude Opus 5.5/vendor_Claude Opus 5.5-"+date+".jsonl", first.S3Key)
	assert.Equal(t, "s3://test-bucket/"+first.S3Key, first.S3URI)
	assert.Equal(t, RawUploadStatusReady, first.Status)
	assert.Equal(t, 2, first.Records)

	data, err := os.ReadFile(rawUploadChunkPath(first))
	require.NoError(t, err)
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	require.Len(t, lines, 2)
	for _, line := range lines {
		var record RawRecord
		require.NoError(t, common.Unmarshal([]byte(line), &record))
		assert.Equal(t, "vendor/Claude Opus 5.5", record.Model)
		assert.NotContains(t, line, `"upload_chunk"`)
		assert.Contains(t, line, `"response"`)
	}
	assert.Contains(t, string(data), `"output":"second"`)
	assert.Contains(t, string(data), `"output":"third"`)

	nextDay := byKey[nextDate+"|vendor/Claude Opus 5.5"]
	assert.Equal(t, 1, nextDay.Records)
	other := byKey[date+"|other-model"]
	assert.Equal(t, 1, other.Records)

	items, _, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	for _, item := range items {
		assert.NotEmpty(t, item.UploadChunk)
	}
	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	assert.Equal(t, 4, status.Summary.ReadyChunks)
	assert.Equal(t, 0, status.Summary.UnexportedRecords)
}

func TestPrepareRawUploadRollsFilesAndNames(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	dayStart, date, _, _ := rawUploadTestDay()
	createdAt := dayStart.Add(time.Hour).UTC()
	for i := range 3 {
		record := rawUploadTestRecord(t, "34000000-0000-4000-8000-00000000000"+string(rune('1'+i)), "model-a", createdAt.Add(time.Duration(i)*time.Second), "payload")
		require.NoError(t, storeRawRecord(record, "alice"))
	}
	result, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, result.Chunks, 3)
	names := make(map[string]bool)
	for _, chunk := range result.Chunks {
		assert.Equal(t, 1, chunk.Records)
		assert.True(t, strings.HasPrefix(chunk.FileName, "model-a-"+date))
		assert.True(t, strings.HasSuffix(chunk.FileName, ".jsonl"))
		assert.False(t, names[chunk.FileName], "duplicate file name")
		names[chunk.FileName] = true
		_, err := os.Stat(rawUploadChunkPath(chunk))
		require.NoError(t, err)
	}
	assert.Equal(t, "model-a-"+date+".jsonl", result.Chunks[0].FileName)
}

func TestPrepareRawUploadAutoSkipsPartialCurrentDay(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1 << 20
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	now := time.Now().UTC()
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "35000000-0000-4000-8000-000000000001", "today-model", now, "today"), "alice"))
	historical := now.AddDate(0, 0, -2)
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "35000000-0000-4000-8000-000000000002", "old-model", historical, "old"), "alice"))

	result, err := PrepareRawUpload(false)
	require.NoError(t, err)
	require.Len(t, result.Chunks, 1)
	assert.Equal(t, "old-model", result.Chunks[0].Model)
	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	assert.Equal(t, 1, status.Summary.UnexportedRecords)
	assert.Equal(t, 1, status.Summary.ReadyChunks)
}

func newRawUploadTestServer(t *testing.T, handler http.HandlerFunc) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return server
}

func TestUploadRawChunkMarksRecordsAndStartAsyncStates(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1 << 20
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	dayStart, date, _, _ := rawUploadTestDay()
	failKey := "fail/" + date + "/model-b/model-b-" + date + ".jsonl"
	var mu sync.Mutex
	var requests []string
	var bodies []string
	block := make(chan struct{})
	server := newRawUploadTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		mu.Lock()
		requests = append(requests, r.Method+" "+r.URL.Path)
		bodies = append(bodies, string(data))
		mu.Unlock()
		if r.URL.Path == "/test-bucket/"+failKey {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`<Error><Code>InvalidRequest</Code></Error>`))
			return
		}
		select {
		case <-block:
		case <-r.Context().Done():
			return
		}
		w.Header().Set("ETag", `"etag-1"`)
		w.WriteHeader(http.StatusOK)
	})
	setRawUploadSettingsForTest(t, rawUploadTestSettings(server.URL))

	createdAt := dayStart.Add(time.Hour).UTC()
	for i := range 2 {
		require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "36000000-0000-4000-8000-00000000000"+string(rune('1'+i)), "model-a", createdAt.Add(time.Duration(i)*time.Second), "payload"), "alice"))
	}
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 1)
	chunk := prepared.Chunks[0]

	started, err := StartRawUploadChunk(chunk.ID)
	require.NoError(t, err)
	assert.Equal(t, RawUploadStatusUploading, started.Status)
	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	require.Len(t, status.Chunks, 1)
	assert.Equal(t, RawUploadStatusUploading, status.Chunks[0].Status)

	close(block)
	require.Eventually(t, func() bool {
		current, err := GetRawUploadStatus()
		if err != nil || len(current.Chunks) != 1 {
			return false
		}
		return current.Chunks[0].Status == RawUploadStatusUploaded
	}, 5*time.Second, 20*time.Millisecond)

	status, err = GetRawUploadStatus()
	require.NoError(t, err)
	assert.Equal(t, 1, status.Summary.UploadedChunks)
	assert.Equal(t, 2, status.Summary.UploadedRecords)
	items, _, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	for _, item := range items {
		require.NotNil(t, item.UploadedAt)
		assert.Equal(t, chunk.S3Key, item.UploadFile)
	}
	mu.Lock()
	require.NotEmpty(t, requests)
	assert.Equal(t, "PUT /test-bucket/incoming/"+date+"/model-a/model-a-"+date+".jsonl", requests[0])
	assert.Contains(t, bodies[0], `"output":"payload"`)
	mu.Unlock()

	// Failure through Start: chunk returns to ready with an error.
	failedSettings := rawUploadTestSettings(server.URL)
	failedSettings.Prefix = "fail"
	setRawUploadSettingsForTest(t, failedSettings)
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "36000000-0000-4000-8000-000000000003", "model-b", createdAt, "fail"), "alice"))
	prepared, err = PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 1)
	failedChunk := prepared.Chunks[0]
	require.Equal(t, failKey, failedChunk.S3Key)
	started, err = StartRawUploadChunk(failedChunk.ID)
	require.NoError(t, err)
	assert.Equal(t, RawUploadStatusUploading, started.Status)
	require.Eventually(t, func() bool {
		current, err := GetRawUploadStatus()
		if err != nil {
			return false
		}
		for _, item := range current.Chunks {
			if item.ID == failedChunk.ID {
				return item.Status == RawUploadStatusReady && item.Error != ""
			}
		}
		return false
	}, 5*time.Second, 20*time.Millisecond)
}

func TestRawUploadStatusUsesCurrentSettingsForS3Key(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1 << 20
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	settings := rawUploadTestSettings("https://s3.example.com")
	settings.Prefix = "first"
	setRawUploadSettingsForTest(t, settings)
	dayStart, date, _, _ := rawUploadTestDay()
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "39000000-0000-4000-8000-000000000001", "model-a", dayStart.Add(time.Hour).UTC(), "payload"), "alice"))
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 1)
	assert.Equal(t, "first/"+date+"/model-a/model-a-"+date+".jsonl", prepared.Chunks[0].S3Key)

	settings.Prefix = "second"
	setRawUploadSettingsForTest(t, settings)
	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	require.Len(t, status.Chunks, 1)
	assert.Equal(t, "second/"+date+"/model-a/model-a-"+date+".jsonl", status.Chunks[0].S3Key)
	assert.Equal(t, "s3://test-bucket/second/"+date+"/model-a/model-a-"+date+".jsonl", status.Chunks[0].S3URI)
}

func TestDeleteUploadedRawDataRemovesOnlyUploadedRecords(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })
	server := newRawUploadTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("ETag", `"etag"`)
		w.WriteHeader(http.StatusOK)
	})
	setRawUploadSettingsForTest(t, rawUploadTestSettings(server.URL))

	dayStart, _, _, _ := rawUploadTestDay()
	createdAt := dayStart.Add(time.Hour).UTC()
	for i := range 2 {
		require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "37000000-0000-4000-8000-00000000000"+string(rune('1'+i)), "model-a", createdAt.Add(time.Duration(i)*time.Second), "payload"), "alice"))
	}
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 2)
	uploaded := prepared.Chunks[0]
	ready := prepared.Chunks[1]
	_, err = UploadRawChunk(context.Background(), uploaded.ID)
	require.NoError(t, err)

	result, err := DeleteUploadedRawData()
	require.NoError(t, err)
	assert.Equal(t, 1, result.Deleted)
	assert.Equal(t, 1, result.DeletedChunks)
	assert.Zero(t, result.Failed)

	_, err = os.Stat(rawUploadChunkPath(uploaded))
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, err = os.Stat(rawUploadChunkPath(ready))
	require.NoError(t, err)
	items, _, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, ready.ID, items[0].UploadChunk)
	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	require.Len(t, status.Chunks, 1)
	assert.Equal(t, ready.ID, status.Chunks[0].ID)
}

func TestReconcileRawPreservesUploadFields(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	id := "38000000-0000-4000-8000-000000000001"
	created := time.Now().UTC()
	legacy := `{"version":1,"id":"` + id + `","request_id":"req-1","created_at":"` + created.Format(time.RFC3339Nano) + `","request_started_at":"` + created.Format(time.RFC3339Nano) + `","model":"gpt-real","status_code":200,"request":{"model":"gpt-real"},"response":{"id":"resp-1"}}`
	require.NoError(t, ensureRawDir())
	require.NoError(t, os.WriteFile(filepath.Join(RawDirectory(), id+".json"), []byte(legacy), 0o600))
	uploadedAt := created.Add(time.Minute)
	index := map[string]RawSummary{id: {
		ID: id, RequestID: "req-1", CreatedAt: created, RequestStartedAt: created,
		Model: "gpt-real", Protocol: "openai", Size: int64(len(legacy)),
		UploadChunk: "chunk-1", UploadedAt: &uploadedAt, UploadFile: "2026-06-25/gpt-real/gpt-real-2026-06-25.jsonl",
	}}
	encodedIndex, err := common.Marshal(index)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(RawDirectory(), rawIndexName), encodedIndex, 0o600))

	_, err = ReconcileRaw(t.Context(), SiteHosts("gateway.example"))
	require.NoError(t, err)
	rawStore.Lock()
	summary := rawStore.summaries[id]
	rawStore.Unlock()
	assert.Equal(t, "chunk-1", summary.UploadChunk)
	require.NotNil(t, summary.UploadedAt)
	assert.True(t, summary.UploadedAt.Equal(uploadedAt))
	assert.Equal(t, "2026-06-25/gpt-real/gpt-real-2026-06-25.jsonl", summary.UploadFile)
}
