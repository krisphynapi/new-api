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
	reset := func() {
		rawUploadStore.Lock()
		rawUploadStore.loaded = false
		rawUploadStore.chunks = make(map[string]RawUploadChunk)
		rawUploadStore.Unlock()
		rawUploadPrepareState.Lock()
		rawUploadPrepareState.loaded = false
		rawUploadPrepareState.status = RawUploadPrepareStatus{}
		rawUploadPrepareState.Unlock()
	}
	reset()
	t.Cleanup(reset)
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

func TestRawUploadProxySettingsValidationAndFallback(t *testing.T) {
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

	base := rawUploadTestSettings("https://s3.ap-southeast-1.amazonaws.com")
	for _, proxyURL := range []string{
		"http://proxy.example:8080",
		"https://user:pass@proxy.example:8443",
		"socks5://proxy.example:1080",
		"socks5h://user:pass@proxy.example:1080",
	} {
		settings := base
		settings.Proxy = proxyURL
		assert.NoError(t, ValidateRawUploadSettings(settings), proxyURL)
	}
	for name, proxyURL := range map[string]string{
		"scheme":           "ftp://proxy.example:21",
		"missing host":     "http://",
		"query":            "http://proxy.example:8080?token=x",
		"fragment":         "http://proxy.example:8080#frag",
		"path":             "http://proxy.example:8080/proxy",
		"missing port":     "socks5h://user:pass@proxy.example",
		"leading space":    " http://proxy.example:8080",
		"trailing newline": "http://proxy.example:8080\n",
	} {
		settings := base
		settings.Proxy = proxyURL
		err := ValidateRawUploadSettings(settings)
		require.Error(t, err, name)
		assert.Contains(t, err.Error(), "S3 proxy", name)
	}

	withProxy := base
	withProxy.Proxy = "http://user:pass@proxy.example:8080"
	saved, err := SaveRawUploadSettings(withProxy)
	require.NoError(t, err)
	assert.Equal(t, withProxy.Proxy, saved.Proxy)

	common.OptionMapRWMutex.Lock()
	delete(common.OptionMap, RawUploadSettingsOptionKey)
	common.OptionMapRWMutex.Unlock()
	t.Setenv(rawUploadProxyEnv, "socks5h://env-proxy:1080")
	view := GetRawUploadSettingsView()
	assert.Equal(t, "socks5h://env-proxy:1080", view.Proxy)
}

func TestRawUploadHTTPClientProxyConfiguration(t *testing.T) {
	for _, name := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy"} {
		t.Setenv(name, "")
	}
	base := rawUploadTestSettings("https://s3.ap-southeast-1.amazonaws.com")
	request, err := http.NewRequest(http.MethodPut, "https://s3.ap-southeast-1.amazonaws.com/bucket/key", nil)
	require.NoError(t, err)

	client, err := rawUploadHTTPClient(base)
	require.NoError(t, err)
	transport, ok := client.Transport.(*http.Transport)
	require.True(t, ok)
	proxyURL, err := transport.Proxy(request)
	require.NoError(t, err)
	assert.Nil(t, proxyURL)

	for _, proxyURL := range []string{
		"http://user:pass@proxy.example:8080",
		"https://proxy.example:8443",
	} {
		settings := base
		settings.Proxy = proxyURL
		client, err = rawUploadHTTPClient(settings)
		require.NoError(t, err, proxyURL)
		transport, ok = client.Transport.(*http.Transport)
		require.True(t, ok)
		got, err := transport.Proxy(request)
		require.NoError(t, err)
		require.NotNil(t, got)
		assert.Equal(t, proxyURL, got.String())
	}

	for _, proxyURL := range []string{
		"socks5://proxy.example:1080",
		"socks5h://user:pass@proxy.example:1080",
	} {
		settings := base
		settings.Proxy = proxyURL
		client, err = rawUploadHTTPClient(settings)
		require.NoError(t, err, proxyURL)
		transport, ok = client.Transport.(*http.Transport)
		require.True(t, ok)
		assert.Nil(t, transport.Proxy)
		assert.NotNil(t, transport.DialContext)
	}

	settings := base
	settings.Proxy = "ftp://proxy.example:21"
	_, err = rawUploadHTTPClient(settings)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "invalid raw upload proxy")
}

func TestUploadRawChunkUsesHTTPProxy(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	var mu sync.Mutex
	var proxyRequests int
	s3Server := newRawUploadTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("ETag", `"etag-proxy"`)
		w.WriteHeader(http.StatusOK)
	})
	proxyServer := newRawUploadTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		if !r.URL.IsAbs() {
			http.Error(w, "not a proxy request", http.StatusBadRequest)
			return
		}
		mu.Lock()
		proxyRequests++
		mu.Unlock()
		outRequest := r.Clone(r.Context())
		outRequest.RequestURI = ""
		response, err := http.DefaultTransport.RoundTrip(outRequest)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		defer response.Body.Close()
		for key, values := range response.Header {
			for _, value := range values {
				w.Header().Add(key, value)
			}
		}
		w.WriteHeader(response.StatusCode)
		_, _ = io.Copy(w, response.Body)
	})

	settings := rawUploadTestSettings(s3Server.URL)
	settings.Proxy = proxyServer.URL
	setRawUploadSettingsForTest(t, settings)
	dayStart, _, _, _ := rawUploadTestDay()
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "3a000000-0000-4000-8000-000000000001", "model-a", dayStart.Add(time.Hour).UTC(), "payload"), "alice"))
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 1)
	uploaded, err := UploadRawChunk(context.Background(), prepared.Chunks[0].ID)
	require.NoError(t, err)
	assert.Equal(t, RawUploadStatusUploaded, uploaded.Status)
	mu.Lock()
	assert.Greater(t, proxyRequests, 0)
	mu.Unlock()
}

func TestPrepareRawUploadGroupsByBeijingDateAndModel(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })
	dayStart, date, previousDate, nextDate := rawUploadTestDay()

	records := []*RawRecord{
		rawUploadTestRecord(t, "33000000-0000-4000-8000-000000000001", "vendor/Claude Opus 5.5", dayStart.Add(-30*time.Minute).UTC(), "first"),
		rawUploadTestRecord(t, "33000000-0000-4000-8000-000000000002", "vendor/Claude Opus 5.5", dayStart.Add(30*time.Minute).UTC(), "second"),
		rawUploadTestRecord(t, "33000000-0000-4000-8000-000000000003", "other-model", dayStart.Add(time.Hour).UTC(), "third"),
		rawUploadTestRecord(t, "33000000-0000-4000-8000-000000000004", "vendor/Claude Opus 5.5", dayStart.Add(24*time.Hour+30*time.Minute).UTC(), "fourth"),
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
	assert.Equal(t, 1, first.Records)

	data, err := os.ReadFile(rawUploadChunkPath(first))
	require.NoError(t, err)
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	require.Len(t, lines, 1)
	var record RawRecord
	require.NoError(t, common.Unmarshal([]byte(lines[0]), &record))
	assert.Equal(t, "vendor/Claude Opus 5.5", record.Model)
	assert.NotContains(t, lines[0], `"upload_chunk"`)
	assert.Contains(t, lines[0], `"output":"second"`)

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
		assert.GreaterOrEqual(t, chunk.Size, rawUploadChunkBytes)
		assert.True(t, strings.HasPrefix(chunk.FileName, "model-a-"+date))
		assert.True(t, strings.HasSuffix(chunk.FileName, ".jsonl"))
		assert.False(t, names[chunk.FileName], "duplicate file name")
		names[chunk.FileName] = true
		info, err := os.Stat(rawUploadChunkPath(chunk))
		require.NoError(t, err)
		assert.Equal(t, chunk.Size, info.Size())
	}
	assert.Equal(t, "model-a-"+date+".jsonl", result.Chunks[0].FileName)
}

func TestPrepareRawUploadOnlySealsFullChunks(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
	previousBytes := rawUploadChunkBytes
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	dayStart, date, _, _ := rawUploadTestDay()
	createdAt := dayStart.Add(time.Hour).UTC()
	payload := strings.Repeat("x", 100)
	firstID := "35000000-0000-4000-8000-000000000001"
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, firstID, "model-full", createdAt, payload), "alice"))
	line, err := rawUploadReadRecordLine(firstID)
	require.NoError(t, err)
	lineSize := int64(len(line) + 1)
	rawUploadChunkBytes = lineSize + 1

	result, err := PrepareRawUpload(true)
	require.NoError(t, err)
	assert.Zero(t, result.Created)
	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	assert.Zero(t, status.Summary.ReadyChunks)
	assert.Equal(t, 1, status.Summary.UnexportedRecords)

	secondID := "35000000-0000-4000-8000-000000000002"
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, secondID, "model-full", createdAt.Add(time.Second), payload), "alice"))
	result, err = PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, result.Chunks, 1)
	first := result.Chunks[0]
	assert.Equal(t, 2, first.Records)
	assert.GreaterOrEqual(t, first.Size, rawUploadChunkBytes)
	assert.Equal(t, lineSize*2, first.Size)
	assert.Equal(t, "model-full-"+date+".jsonl", first.FileName)
	data, err := os.ReadFile(rawUploadChunkPath(first))
	require.NoError(t, err)
	assert.Len(t, strings.Split(strings.TrimSpace(string(data)), "\n"), 2)

	thirdID := "35000000-0000-4000-8000-000000000003"
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, thirdID, "model-full", createdAt.Add(2*time.Second), payload), "alice"))
	result, err = PrepareRawUpload(true)
	require.NoError(t, err)
	assert.Zero(t, result.Created)
	status, err = GetRawUploadStatus()
	require.NoError(t, err)
	assert.Equal(t, 1, status.Summary.ReadyChunks)
	assert.Equal(t, 1, status.Summary.UnexportedRecords)

	fourthID := "35000000-0000-4000-8000-000000000004"
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, fourthID, "model-full", createdAt.Add(3*time.Second), payload), "alice"))
	result, err = PrepareRawUpload(false)
	require.NoError(t, err)
	require.Len(t, result.Chunks, 1)
	second := result.Chunks[0]
	assert.Equal(t, 2, second.Records)
	assert.GreaterOrEqual(t, second.Size, rawUploadChunkBytes)
	assert.NotEqual(t, first.FileName, second.FileName)
	status, err = GetRawUploadStatus()
	require.NoError(t, err)
	assert.Equal(t, 2, status.Summary.ReadyChunks)
	assert.Zero(t, status.Summary.UnexportedRecords)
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
	rawUploadChunkBytes = 1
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
	require.Len(t, prepared.Chunks, 2)
	chunk := prepared.Chunks[0]

	started, err := StartRawUploadChunk(chunk.ID)
	require.NoError(t, err)
	assert.Equal(t, RawUploadStatusUploading, started.Status)
	assert.Zero(t, started.UploadedBytes)
	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	require.Len(t, status.Chunks, 2)
	for _, item := range status.Chunks {
		if item.ID == chunk.ID {
			assert.Equal(t, RawUploadStatusUploading, item.Status)
		}
	}

	close(block)
	require.Eventually(t, func() bool {
		current, err := GetRawUploadStatus()
		if err != nil {
			return false
		}
		for _, item := range current.Chunks {
			if item.ID == chunk.ID {
				return item.Status == RawUploadStatusUploaded
			}
		}
		return false
	}, 5*time.Second, 20*time.Millisecond)

	status, err = GetRawUploadStatus()
	require.NoError(t, err)
	assert.Equal(t, 1, status.Summary.UploadedChunks)
	assert.Equal(t, 1, status.Summary.UploadedRecords)
	var uploadedChunk RawUploadChunk
	for _, item := range status.Chunks {
		if item.ID == chunk.ID {
			uploadedChunk = item
		}
	}
	require.Equal(t, chunk.ID, uploadedChunk.ID)
	assert.Equal(t, uploadedChunk.Size, uploadedChunk.UploadedBytes)
	items, _, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	uploadedItems := 0
	for _, item := range items {
		if item.UploadedAt != nil {
			uploadedItems++
			assert.Equal(t, chunk.S3Key, item.UploadFile)
		}
	}
	assert.Equal(t, 1, uploadedItems)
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
				return item.Status == RawUploadStatusReady && item.Error != "" && item.UploadedBytes == 0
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
	rawUploadChunkBytes = 1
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

func TestRawUploadChunkDownloadPath(t *testing.T) {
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
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "40000000-0000-4000-8000-000000000001", "model-a", dayStart.Add(time.Hour).UTC(), "payload"), "alice"))
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 1)
	chunk := prepared.Chunks[0]

	rawUploadDownloadTokens.Lock()
	clear(rawUploadDownloadTokens.tokens)
	rawUploadDownloadTokens.Unlock()
	t.Cleanup(func() {
		rawUploadDownloadTokens.Lock()
		clear(rawUploadDownloadTokens.tokens)
		rawUploadDownloadTokens.Unlock()
	})

	path, name, err := RawUploadChunkDownloadPath(chunk.ID)
	require.NoError(t, err)
	assert.Equal(t, rawUploadChunkPath(chunk), path)
	assert.Equal(t, chunk.FileName, name)
	info, err := os.Stat(path)
	require.NoError(t, err)
	assert.True(t, info.Mode().IsRegular())
	assert.Positive(t, info.Size())

	downloadToken, err := CreateRawUploadDownloadToken(chunk.ID)
	require.NoError(t, err)
	assert.NotEmpty(t, downloadToken.Token)
	assert.True(t, downloadToken.ExpiresAt.After(time.Now().UTC()))
	resolvedPath, resolvedName, err := ResolveRawUploadDownloadToken(downloadToken.Token)
	require.NoError(t, err)
	assert.Equal(t, path, resolvedPath)
	assert.Equal(t, name, resolvedName)
	resolvedPath, _, err = ResolveRawUploadDownloadToken(downloadToken.Token)
	require.NoError(t, err)
	assert.Equal(t, path, resolvedPath)
	_, _, err = ResolveRawUploadDownloadToken("invalid")
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, _, err = ResolveRawUploadDownloadToken("")
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, err = CreateRawUploadDownloadToken("40000000-0000-4000-8000-000000000099")
	assert.ErrorIs(t, err, os.ErrNotExist)

	expiredToken, err := CreateRawUploadDownloadToken(chunk.ID)
	require.NoError(t, err)
	rawUploadDownloadTokens.Lock()
	entry := rawUploadDownloadTokens.tokens[expiredToken.Token]
	entry.expiresAt = time.Now().UTC().Add(-time.Second)
	rawUploadDownloadTokens.tokens[expiredToken.Token] = entry
	rawUploadDownloadTokens.Unlock()
	_, _, err = ResolveRawUploadDownloadToken(expiredToken.Token)
	assert.ErrorIs(t, err, os.ErrNotExist)

	_, _, err = RawUploadChunkDownloadPath("40000000-0000-4000-8000-000000000099")
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, _, err = RawUploadChunkDownloadPath("../bad")
	assert.ErrorIs(t, err, os.ErrNotExist)

	_, err = UploadRawChunk(context.Background(), chunk.ID)
	require.NoError(t, err)
	uploadedPath, uploadedName, err := RawUploadChunkDownloadPath(chunk.ID)
	require.NoError(t, err)
	assert.Equal(t, path, uploadedPath)
	assert.Equal(t, name, uploadedName)
	uploadedToken, err := CreateRawUploadDownloadToken(chunk.ID)
	require.NoError(t, err)
	uploadedResolvedPath, _, err := ResolveRawUploadDownloadToken(uploadedToken.Token)
	require.NoError(t, err)
	assert.Equal(t, path, uploadedResolvedPath)

	_, err = DeleteUploadedRawData()
	require.NoError(t, err)
	_, _, err = RawUploadChunkDownloadPath(chunk.ID)
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, _, err = ResolveRawUploadDownloadToken(uploadedToken.Token)
	assert.ErrorIs(t, err, os.ErrNotExist)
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

func TestPrepareRawUploadPrunesSmallReadyChunksAndKeepsUploaded(t *testing.T) {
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
		require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "40000000-0000-4000-8000-00000000000"+string(rune('1'+i)), "model-a", createdAt.Add(time.Duration(i)*time.Second), "payload"), "alice"))
	}
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 2)
	uploaded := prepared.Chunks[0]
	ready := prepared.Chunks[1]
	_, err = UploadRawChunk(context.Background(), uploaded.ID)
	require.NoError(t, err)

	rawUploadChunkBytes = 1 << 30
	result, err := PrepareRawUpload(true)
	require.NoError(t, err)
	assert.Zero(t, result.Created)

	_, err = os.Stat(rawUploadChunkPath(ready))
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, err = os.Stat(rawUploadChunkPath(uploaded))
	require.NoError(t, err)
	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	require.Len(t, status.Chunks, 1)
	assert.Equal(t, uploaded.ID, status.Chunks[0].ID)
	assert.Equal(t, RawUploadStatusUploaded, status.Chunks[0].Status)
	assert.Equal(t, 1, status.Summary.UploadedChunks)
	assert.Zero(t, status.Summary.ReadyChunks)

	items, _, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Len(t, items, 2)
	unexported := 0
	for _, item := range items {
		if item.UploadedAt != nil {
			assert.Equal(t, uploaded.ID, item.UploadChunk)
		} else {
			unexported++
			assert.Empty(t, item.UploadChunk)
		}
	}
	assert.Equal(t, 1, unexported)
}

func TestDeleteGeneratedRawUploadKeepsUploadedAndRejectsBusy(t *testing.T) {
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
		require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "41000000-0000-4000-8000-00000000000"+string(rune('1'+i)), "model-a", createdAt.Add(time.Duration(i)*time.Second), "payload"), "alice"))
	}
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 2)
	uploaded := prepared.Chunks[0]
	ready := prepared.Chunks[1]
	_, err = UploadRawChunk(context.Background(), uploaded.ID)
	require.NoError(t, err)

	rawUploadPrepareState.Lock()
	started := time.Now().UTC()
	rawUploadPrepareState.status = RawUploadPrepareStatus{Running: true, StartedAt: &started}
	rawUploadPrepareState.Unlock()
	_, err = DeleteGeneratedRawUpload()
	require.ErrorContains(t, err, "prepare is running")
	rawUploadPrepareState.Lock()
	rawUploadPrepareState.status = RawUploadPrepareStatus{}
	rawUploadPrepareState.Unlock()

	rawUploadStore.Lock()
	chunk := rawUploadStore.chunks[ready.ID]
	chunk.Status = RawUploadStatusUploading
	rawUploadStore.chunks[ready.ID] = chunk
	rawUploadStore.Unlock()
	_, err = DeleteGeneratedRawUpload()
	require.ErrorContains(t, err, "upload is running")
	rawUploadStore.Lock()
	chunk.Status = RawUploadStatusReady
	rawUploadStore.chunks[ready.ID] = chunk
	rawUploadStore.Unlock()

	result, err := DeleteGeneratedRawUpload()
	require.NoError(t, err)
	assert.Equal(t, 1, result.DeletedChunks)
	assert.Equal(t, 1, result.Records)
	assert.Equal(t, ready.Size, result.Size)
	assert.Zero(t, result.Failed)

	_, err = os.Stat(rawUploadChunkPath(ready))
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, err = os.Stat(rawUploadChunkPath(uploaded))
	require.NoError(t, err)
	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	require.Len(t, status.Chunks, 1)
	assert.Equal(t, uploaded.ID, status.Chunks[0].ID)
	assert.Equal(t, RawUploadStatusUploaded, status.Chunks[0].Status)

	items, _, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Len(t, items, 2)
	unexported := 0
	for _, item := range items {
		if item.UploadedAt != nil {
			assert.Equal(t, uploaded.ID, item.UploadChunk)
		} else {
			unexported++
			assert.Empty(t, item.UploadChunk)
		}
	}
	assert.Equal(t, 1, unexported)
}

func TestDeleteGeneratedRawUploadChunkOnlyRemovesSelectedFile(t *testing.T) {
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
	for i := range 3 {
		require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "42000000-0000-4000-8000-00000000000"+string(rune('1'+i)), "model-a", createdAt.Add(time.Duration(i)*time.Second), "payload"), "alice"))
	}
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 3)
	uploaded := prepared.Chunks[0]
	readyA := prepared.Chunks[1]
	readyB := prepared.Chunks[2]
	_, err = UploadRawChunk(context.Background(), uploaded.ID)
	require.NoError(t, err)

	rawUploadStore.Lock()
	chunk := rawUploadStore.chunks[readyA.ID]
	chunk.Status = RawUploadStatusUploading
	rawUploadStore.chunks[readyA.ID] = chunk
	rawUploadStore.Unlock()
	_, err = DeleteGeneratedRawUploadChunk(readyA.ID)
	require.ErrorContains(t, err, "upload is running")
	rawUploadStore.Lock()
	chunk = rawUploadStore.chunks[readyA.ID]
	chunk.Status = RawUploadStatusReady
	rawUploadStore.chunks[readyA.ID] = chunk
	rawUploadStore.Unlock()

	result, err := DeleteGeneratedRawUploadChunk(readyA.ID)
	require.NoError(t, err)
	assert.Equal(t, 1, result.DeletedChunks)
	assert.Equal(t, 1, result.Records)
	assert.Equal(t, readyA.Size, result.Size)
	assert.Zero(t, result.Failed)
	_, err = os.Stat(rawUploadChunkPath(readyA))
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, err = os.Stat(rawUploadChunkPath(readyB))
	require.NoError(t, err)
	_, err = os.Stat(rawUploadChunkPath(uploaded))
	require.NoError(t, err)

	uploadedResult, err := DeleteGeneratedRawUploadChunk(uploaded.ID)
	require.NoError(t, err)
	assert.Equal(t, 1, uploadedResult.DeletedChunks)
	assert.Equal(t, 1, uploadedResult.Records)
	_, err = os.Stat(rawUploadChunkPath(uploaded))
	assert.ErrorIs(t, err, os.ErrNotExist)
	_, err = DeleteGeneratedRawUploadChunk(uploaded.ID)
	assert.ErrorIs(t, err, os.ErrNotExist)

	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	require.Len(t, status.Chunks, 1)
	assert.Equal(t, readyB.ID, status.Chunks[0].ID)
	assert.Equal(t, RawUploadStatusReady, status.Chunks[0].Status)
	items, _, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Len(t, items, 2)
	for _, item := range items {
		assert.Nil(t, item.UploadedAt)
		assert.NotEqual(t, readyA.ID, item.UploadChunk)
	}
}

func TestRawUploadProgressReaderTracksSectionReads(t *testing.T) {
	path := filepath.Join(t.TempDir(), "chunk.jsonl")
	payload := strings.Repeat("a", 8192)
	require.NoError(t, os.WriteFile(path, []byte(payload), 0o600))
	file, err := os.Open(path)
	require.NoError(t, err)
	t.Cleanup(func() { _ = file.Close() })

	var mu sync.Mutex
	var reports []int64
	reader := &rawUploadProgressReader{
		File:  file,
		total: int64(len(payload)),
		onProgress: func(uploaded int64) {
			mu.Lock()
			reports = append(reports, uploaded)
			mu.Unlock()
		},
	}

	// The S3 upload manager reads multipart bodies through io.SectionReader.
	firstPart := io.NewSectionReader(reader, 0, 4096)
	_, err = io.ReadAll(firstPart)
	require.NoError(t, err)
	assert.Equal(t, int64(4096), reader.read.Load())
	mu.Lock()
	require.NotEmpty(t, reports)
	assert.Positive(t, reports[0])
	mu.Unlock()

	secondPart := io.NewSectionReader(reader, 4096, 4096)
	_, err = io.ReadAll(secondPart)
	require.NoError(t, err)
	assert.Equal(t, int64(len(payload)), reader.read.Load())
	mu.Lock()
	assert.Equal(t, int64(len(payload)), reports[len(reports)-1])
	mu.Unlock()
}

func TestPrepareRawUploadCombinesCrossDateModelLeftovers(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 500
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	dayStart, _, previousDate, _ := rawUploadTestDay()
	records := []*RawRecord{
		rawUploadTestRecord(t, "44000000-0000-4000-8000-000000000001", "model-a", dayStart.Add(-time.Hour).UTC(), "first"),
		rawUploadTestRecord(t, "44000000-0000-4000-8000-000000000002", "model-a", dayStart.Add(time.Hour).UTC(), "second"),
	}
	for _, record := range records {
		require.NoError(t, storeRawRecord(record, "alice"))
	}
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Equal(t, 1, prepared.Created)
	require.Len(t, prepared.Chunks, 1)
	assert.Equal(t, previousDate, prepared.Chunks[0].Date)
	assert.Equal(t, 2, prepared.Chunks[0].Records)
}

func TestPrepareRawUploadRemovesMissingRawdataFiles(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	dayStart, _, _, _ := rawUploadTestDay()
	id := "45000000-0000-4000-8000-000000000001"
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, id, "model-a", dayStart.Add(time.Hour).UTC(), "gone"), "alice"))
	require.NoError(t, os.Remove(filepath.Join(RawDirectory(), id+".json")))

	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	assert.Zero(t, prepared.Created)
	assert.Equal(t, 1, prepared.MissingRecords)
	items, total, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	assert.Zero(t, total)
	assert.Empty(t, items)
}

func TestRawUploadStatusRecoversStaleUploadingChunk(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	dayStart, _, _, _ := rawUploadTestDay()
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "46000000-0000-4000-8000-000000000001", "model-a", dayStart.Add(time.Hour).UTC(), "payload"), "alice"))
	prepared, err := PrepareRawUpload(true)
	require.NoError(t, err)
	require.Len(t, prepared.Chunks, 1)
	chunk := prepared.Chunks[0]
	chunk.Status = RawUploadStatusUploading
	chunk.UploadedBytes = 123
	rawUploadStore.Lock()
	rawUploadStore.chunks[chunk.ID] = chunk
	require.NoError(t, saveRawUploadIndexLocked())
	rawUploadStore.Unlock()

	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	require.Len(t, status.Chunks, 1)
	assert.Equal(t, RawUploadStatusReady, status.Chunks[0].Status)
	assert.Zero(t, status.Chunks[0].UploadedBytes)
	assert.Contains(t, status.Chunks[0].Error, "interrupted")
}

func TestRawUploadRecoversOrphanedMarkersAfterManualDeletion(t *testing.T) {
	for _, testCase := range []struct {
		name      string
		withIndex bool
	}{
		{name: "missing upload index"},
		{name: "missing local jsonl file", withIndex: true},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			resetRawStore(t)
			resetRawUploadStore(t)
			setRawSettings(t, ModeRawdata)
			setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
			previousBytes := rawUploadChunkBytes
			rawUploadChunkBytes = 1
			t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

			dayStart, date, _, _ := rawUploadTestDay()
			id := "43000000-0000-4000-8000-000000000001"
			require.NoError(t, storeRawRecord(rawUploadTestRecord(t, id, "model-a", dayStart.Add(time.Hour).UTC(), "payload"), "alice"))
			oldChunkID := "43000000-0000-4000-8000-000000000002"
			oldChunk := RawUploadChunk{
				ID: oldChunkID, Date: date, Model: "model-a", FileName: "old.jsonl",
				S3Key: "old.jsonl", Size: 100, Records: 1, Status: RawUploadStatusUploaded,
				CreatedAt: dayStart.Add(time.Hour).UTC(),
			}
			if testCase.withIndex {
				rawUploadStore.Lock()
				rawUploadStore.loaded = true
				rawUploadStore.chunks[oldChunkID] = oldChunk
				require.NoError(t, saveRawUploadIndexLocked())
				rawUploadStore.Unlock()
			}
			uploadedAt := dayStart.Add(2 * time.Hour).UTC()
			rawStore.Lock()
			summary := rawStore.summaries[id]
			summary.UploadChunk = oldChunkID
			summary.UploadedAt = &uploadedAt
			summary.UploadFile = oldChunk.S3Key
			rawStore.summaries[id] = summary
			require.NoError(t, saveRawIndexLocked())
			rawStore.Unlock()

			status, err := GetRawUploadStatus()
			require.NoError(t, err)
			assert.Empty(t, status.Chunks)
			assert.Equal(t, 1, status.Summary.UnexportedRecords)

			prepared, err := PrepareRawUpload(true)
			require.NoError(t, err)
			assert.Equal(t, 1, prepared.Created)
			items, _, err := ListRaw(RawQuery{})
			require.NoError(t, err)
			require.Len(t, items, 1)
			assert.Equal(t, prepared.Chunks[0].ID, items[0].UploadChunk)
			assert.Nil(t, items[0].UploadedAt)
		})
	}
}

func TestRawUploadStatusReloadsIndexChangesFromOtherProcess(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))

	dayStart, date, _, _ := rawUploadTestDay()
	id := "43000000-0000-4000-8000-000000000011"
	require.NoError(t, storeRawRecord(rawUploadTestRecord(t, id, "model-a", dayStart.Add(time.Hour).UTC(), "payload"), "alice"))
	_, err := GetRawUploadStatus()
	require.NoError(t, err)

	// Another process marks the record uploaded and saves both index files.
	uploadedAt := dayStart.Add(2 * time.Hour).UTC()
	chunk := RawUploadChunk{
		ID: "43000000-0000-4000-8000-000000000012", Date: date, Model: "model-a", FileName: "old.jsonl",
		S3Key: "old.jsonl", Size: 100, Records: 1, Status: RawUploadStatusUploaded,
		CreatedAt: dayStart.Add(time.Hour).UTC(), UploadedAt: &uploadedAt,
	}
	require.NoError(t, os.MkdirAll(filepath.Dir(rawUploadChunkPath(chunk)), 0o700))
	require.NoError(t, os.WriteFile(rawUploadChunkPath(chunk), []byte("{}\n"), 0o600))
	uploadPayload, err := common.Marshal(map[string]RawUploadChunk{chunk.ID: chunk})
	require.NoError(t, err)
	require.NoError(t, writeAtomic(rawUploadIndexPath(), uploadPayload, 0o600))

	rawStore.Lock()
	summary := rawStore.summaries[id]
	rawStore.Unlock()
	summary.UploadChunk = chunk.ID
	summary.UploadedAt = &uploadedAt
	summary.UploadFile = chunk.S3Key
	rawPayload, err := common.Marshal(map[string]RawSummary{id: summary})
	require.NoError(t, err)
	require.NoError(t, writeAtomic(filepath.Join(RawDirectory(), rawIndexName), rawPayload, 0o600))

	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	assert.Equal(t, 1, status.Summary.UploadedRecords)
	assert.Zero(t, status.Summary.UnexportedRecords)
	items, _, err := ListRaw(RawQuery{})
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.NotNil(t, items[0].UploadedAt)
	assert.Equal(t, chunk.ID, items[0].UploadChunk)
}

func TestStartRawUploadPrepareReportsProgress(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	setRawSettings(t, ModeRawdata)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))
	previousBytes := rawUploadChunkBytes
	rawUploadChunkBytes = 1
	t.Cleanup(func() { rawUploadChunkBytes = previousBytes })

	dayStart, _, _, _ := rawUploadTestDay()
	createdAt := dayStart.Add(time.Hour).UTC()
	for i := range 3 {
		require.NoError(t, storeRawRecord(rawUploadTestRecord(t, "42000000-0000-4000-8000-00000000000"+string(rune('1'+i)), "model-a", createdAt.Add(time.Duration(i)*time.Second), "payload"), "alice"))
	}
	started, err := StartRawUploadPrepare()
	require.NoError(t, err)
	assert.True(t, started.Running)
	require.NotNil(t, started.StartedAt)

	require.Eventually(t, func() bool {
		status, err := GetRawUploadStatus()
		return err == nil && !status.Prepare.Running
	}, 5*time.Second, 20*time.Millisecond)

	status, err := GetRawUploadStatus()
	require.NoError(t, err)
	assert.Equal(t, 3, status.Prepare.TotalRecords)
	assert.Equal(t, 3, status.Prepare.ProcessedRecords)
	assert.Positive(t, status.Prepare.TotalBytes)
	assert.Equal(t, status.Prepare.TotalBytes, status.Prepare.ProcessedBytes)
	assert.Equal(t, 3, status.Prepare.Created)
	assert.NotNil(t, status.Prepare.FinishedAt)
	assert.Empty(t, status.Prepare.Error)
	assert.Len(t, status.Chunks, 3)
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
