package conversationtrace

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type rawS3MockObject struct {
	Key          string
	Size         int64
	LastModified time.Time
	ETag         string
	StorageClass string
}

func rawS3MockListHandler(objects []rawS3MockObject, status int) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if status != http.StatusOK {
			w.WriteHeader(status)
			_, _ = w.Write([]byte(`<Error><Code>AccessDenied</Code></Error>`))
			return
		}
		var builder strings.Builder
		builder.WriteString(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>`)
		for _, obj := range objects {
			builder.WriteString("<Contents><Key>")
			builder.WriteString(obj.Key)
			builder.WriteString("</Key><Size>")
			builder.WriteString(strconv.FormatInt(obj.Size, 10))
			builder.WriteString("</Size>")
			if !obj.LastModified.IsZero() {
				builder.WriteString("<LastModified>")
				builder.WriteString(obj.LastModified.UTC().Format(time.RFC3339Nano))
				builder.WriteString("</LastModified>")
			}
			if obj.ETag != "" {
				builder.WriteString("<ETag>")
				builder.WriteString(obj.ETag)
				builder.WriteString("</ETag>")
			}
			if obj.StorageClass != "" {
				builder.WriteString("<StorageClass>")
				builder.WriteString(obj.StorageClass)
				builder.WriteString("</StorageClass>")
			}
			builder.WriteString("</Contents>")
		}
		builder.WriteString("</ListBucketResult>")
		w.Header().Set("Content-Type", "application/xml")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(builder.String()))
	}
}

func resetRawS3InventoryCacheForTest(t *testing.T) {
	t.Helper()
	rawS3InventoryCache.Lock()
	rawS3InventoryCache.entry = nil
	rawS3InventoryCache.Unlock()
}

func TestRawS3PrefixNormalizationAndRestriction(t *testing.T) {
	assert.Equal(t, "incoming/", normalizeRawS3RootPrefix("incoming/"))
	assert.Equal(t, "", normalizeRawS3RootPrefix(""))
	assert.Equal(t, "incoming/", normalizeRawS3RootPrefix(" incoming// "))

	cases := []struct {
		name      string
		root      string
		requested string
		want      string
		wantErr   bool
	}{
		{"root blank", "", "a/b/", "a/b/", false},
		{"root itself", "incoming/", "", "incoming/", false},
		{"child under root", "incoming/", "incoming/2026-01-01", "incoming/2026-01-01/", false},
		{"child with slash", "incoming/", "incoming/2026-01-01/", "incoming/2026-01-01/", false},
		{"dot segment", "incoming/", "incoming/../secret", "", true},
		{"parent escape", "incoming/", "../secret", "", true},
		{"outside root", "incoming/", "other/2026-01-01", "", true},
		{"backslash", "incoming/", "incoming\\secret", "", true},
		{"dot segment root blank", "", "..", "", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := normalizeRawS3BrowsePrefix(tc.requested, tc.root)
			if tc.wantErr {
				require.ErrorIs(t, err, errRawS3PrefixOutsideRoot)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.want, got)
		})
	}
}

func TestRawS3KeyPartsParsing(t *testing.T) {
	now := time.Date(2026, 5, 4, 0, 0, 0, 0, time.UTC)
	cases := []struct {
		name     string
		key      string
		root     string
		date     string
		model    string
		fileName string
	}{
		{"standard", "incoming/2026-01-01/model-a/model-a-2026-01-01.jsonl", "incoming/", "2026-01-01", "model-a", "model-a-2026-01-01.jsonl"},
		{"two segments", "incoming/model-a/file.jsonl", "incoming/", "2026-05-04", "model-a", "file.jsonl"},
		{"single segment", "incoming/file.jsonl", "incoming/", "2026-05-04", "unknown", "file.jsonl"},
		{"root blank", "2026-01-01/model-a/file.jsonl", "", "2026-01-01", "model-a", "file.jsonl"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			parts := parseRawS3KeyParts(tc.key, tc.root, now)
			assert.Equal(t, tc.date, parts.Date)
			assert.Equal(t, tc.model, parts.Model)
			assert.Equal(t, tc.fileName, parts.FileName)
		})
	}
}

func TestBrowseRawS3NotConfigured(t *testing.T) {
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

	result, err := BrowseRawS3(context.Background(), "", false)
	require.NoError(t, err)
	assert.False(t, result.Configured)
	assert.False(t, result.Reachable)
	assert.Empty(t, result.Folders)
	assert.Empty(t, result.Files)
	assert.Empty(t, result.Error)
}

func TestBrowseRawS3RejectsOutsidePrefix(t *testing.T) {
	resetRawUploadStore(t)
	resetRawS3InventoryCacheForTest(t)
	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.com"))

	result, err := BrowseRawS3(context.Background(), "../secret", false)
	require.ErrorIs(t, err, errRawS3PrefixOutsideRoot)
	assert.False(t, result.Reachable)
	assert.NotEmpty(t, result.Error)
}

func TestBrowseRawS3AggregatesFoldersAndFiles(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawS3InventoryCacheForTest(t)
	objects := []rawS3MockObject{
		{Key: "incoming/2026-01-01/model-a/a.jsonl", Size: 100, LastModified: time.Date(2026, 1, 1, 8, 0, 0, 0, time.UTC), ETag: "etag-a", StorageClass: "STANDARD"},
		{Key: "incoming/2026-01-01/model-a/b.jsonl", Size: 200, LastModified: time.Date(2026, 1, 1, 9, 0, 0, 0, time.UTC)},
		{Key: "incoming/2026-01-01/model-b/c.jsonl", Size: 300, LastModified: time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)},
		{Key: "incoming/2026-01-02/model-a/d.jsonl", Size: 50, LastModified: time.Date(2026, 1, 2, 8, 0, 0, 0, time.UTC)},
		{Key: "incoming/notes.txt", Size: 10, LastModified: time.Date(2026, 1, 3, 8, 0, 0, 0, time.UTC)},
	}
	server := newRawUploadTestServer(t, rawS3MockListHandler(objects, http.StatusOK))
	setRawUploadSettingsForTest(t, rawUploadTestSettings(server.URL))

	root, err := BrowseRawS3(context.Background(), "", true)
	require.NoError(t, err)
	assert.True(t, root.Configured)
	assert.True(t, root.Reachable)
	assert.Equal(t, "test-bucket", root.Bucket)
	assert.Equal(t, "incoming/", root.RootPrefix)
	assert.Equal(t, 5, root.TotalObjects)
	assert.Equal(t, int64(660), root.TotalBytes)
	assert.Equal(t, 4, root.HistoryObjects)
	assert.Equal(t, int64(650), root.HistoryBytes)
	require.Len(t, root.Folders, 2)
	assert.Equal(t, "2026-01-01", root.Folders[0].Name)
	assert.Equal(t, "2026-01-02", root.Folders[1].Name)
	assert.Equal(t, 3, root.Folders[0].Objects)
	assert.Equal(t, int64(600), root.Folders[0].Bytes)
	require.Len(t, root.Files, 1)
	assert.Equal(t, "notes.txt", root.Files[0].Name)
	assert.Equal(t, int64(10), root.Files[0].Size)

	sub, err := BrowseRawS3(context.Background(), "incoming/2026-01-01/", false)
	require.NoError(t, err)
	require.Len(t, sub.Folders, 2)
	assert.Equal(t, "model-a", sub.Folders[0].Name)
	assert.Equal(t, "model-b", sub.Folders[1].Name)
	assert.Equal(t, 2, sub.Folders[0].Objects)
	assert.Empty(t, sub.Files)

	leaf, err := BrowseRawS3(context.Background(), "incoming/2026-01-01/model-a/", false)
	require.NoError(t, err)
	require.Len(t, leaf.Files, 2)
	assert.Equal(t, "a.jsonl", leaf.Files[0].Name)
	assert.Equal(t, "etag-a", leaf.Files[0].ETag)
	assert.Equal(t, "STANDARD", leaf.Files[0].StorageClass)
}

func TestBrowseRawS3CachesListingAndRefreshBypasses(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawS3InventoryCacheForTest(t)
	objects := []rawS3MockObject{
		{Key: "incoming/2026-01-01/model-a/a.jsonl", Size: 100, LastModified: time.Date(2026, 1, 1, 8, 0, 0, 0, time.UTC)},
	}
	var mu sync.Mutex
	requests := 0
	server := newRawUploadTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		requests++
		mu.Unlock()
		rawS3MockListHandler(objects, http.StatusOK)(w, r)
	})
	setRawUploadSettingsForTest(t, rawUploadTestSettings(server.URL))

	first, err := BrowseRawS3(context.Background(), "", false)
	require.NoError(t, err)
	assert.Equal(t, 1, first.TotalObjects)
	mu.Lock()
	assert.Equal(t, 1, requests)
	mu.Unlock()

	second, err := BrowseRawS3(context.Background(), "", false)
	require.NoError(t, err)
	assert.Equal(t, 1, second.TotalObjects)
	mu.Lock()
	assert.Equal(t, 1, requests, "second browse must reuse the cache")
	mu.Unlock()

	third, err := BrowseRawS3(context.Background(), "", true)
	require.NoError(t, err)
	assert.Equal(t, 1, third.TotalObjects)
	mu.Lock()
	assert.Equal(t, 2, requests, "refresh must bypass the cache")
	mu.Unlock()
}

func TestBrowseRawS3ReportsUnreachable(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawS3InventoryCacheForTest(t)
	server := newRawUploadTestServer(t, rawS3MockListHandler(nil, http.StatusInternalServerError))
	setRawUploadSettingsForTest(t, rawUploadTestSettings(server.URL))

	result, err := BrowseRawS3(context.Background(), "", false)
	require.NoError(t, err)
	assert.True(t, result.Configured)
	assert.False(t, result.Reachable)
	assert.NotEmpty(t, result.Error)
}

func TestReconcileRawS3BackfillsAndIsIdempotent(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawS3InventoryCacheForTest(t)
	fixedTime := time.Date(2026, 1, 1, 8, 0, 0, 0, time.UTC)
	objects := []rawS3MockObject{
		{Key: "incoming/2026-01-01/model-a/a.jsonl", Size: 100, LastModified: fixedTime},
		{Key: "incoming/2026-01-01/model-b/b.jsonl", Size: 200, LastModified: fixedTime.Add(time.Hour)},
		{Key: "incoming/2026-01-02/model-a/c.jsonl", Size: 300, LastModified: fixedTime.Add(2 * time.Hour)},
		{Key: "incoming/readme.txt", Size: 50, LastModified: fixedTime.Add(3 * time.Hour)},
	}
	server := newRawUploadTestServer(t, rawS3MockListHandler(objects, http.StatusOK))
	setRawUploadSettingsForTest(t, rawUploadTestSettings(server.URL))

	first, err := ReconcileRawS3(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 3, first.Scanned)
	assert.Equal(t, 3, first.Imported)
	assert.Zero(t, first.Updated)
	assert.Zero(t, first.Skipped)
	assert.Zero(t, first.Failed)

	byKey := make(map[string]RawUploadChunk)
	rawUploadStore.Lock()
	require.Len(t, rawUploadStore.chunks, 3)
	for _, item := range rawUploadStore.chunks {
		byKey[item.S3Key] = item
		assert.True(t, strings.HasPrefix(item.ID, "s3-"))
	}
	a := byKey["incoming/2026-01-01/model-a/a.jsonl"]
	assert.Equal(t, "2026-01-01", a.Date)
	assert.Equal(t, "model-a", a.Model)
	assert.Equal(t, "a.jsonl", a.FileName)
	assert.Equal(t, int64(100), a.Size)
	assert.Equal(t, "s3://test-bucket/incoming/2026-01-01/model-a/a.jsonl", a.S3URI)
	assert.Equal(t, RawUploadStatusUploaded, a.Status)
	require.NotNil(t, a.UploadedAt)
	assert.True(t, a.UploadedAt.UTC().Equal(fixedTime))
	rawUploadStore.Unlock()

	second, err := ReconcileRawS3(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 3, second.Scanned)
	assert.Zero(t, second.Imported)
	assert.Zero(t, second.Updated)
	assert.Equal(t, 3, second.Skipped)
}

func TestReconcileRawS3UpdatesExistingAndKeepsDeleted(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawS3InventoryCacheForTest(t)
	fixedTime := time.Date(2026, 1, 1, 8, 0, 0, 0, time.UTC)
	objects := []rawS3MockObject{
		{Key: "incoming/2026-01-01/model-a/a.jsonl", Size: 100, LastModified: fixedTime},
		{Key: "incoming/2026-01-01/model-b/b.jsonl", Size: 200, LastModified: fixedTime},
		{Key: "incoming/2026-01-02/model-a/c.jsonl", Size: 300, LastModified: fixedTime},
	}
	server := newRawUploadTestServer(t, rawS3MockListHandler(objects, http.StatusOK))
	setRawUploadSettingsForTest(t, rawUploadTestSettings(server.URL))

	readyID := "37000000-0000-4000-8000-000000000001"
	deletedID := "38000000-0000-4000-8000-000000000002"
	rawUploadStore.Lock()
	rawUploadStore.loaded = true
	rawUploadStore.chunks[readyID] = RawUploadChunk{
		ID:        readyID,
		Date:      "2026-01-01",
		Model:     "model-a",
		FileName:  "a.jsonl",
		S3Key:     "incoming/2026-01-01/model-a/a.jsonl",
		S3URI:     "s3://test-bucket/incoming/2026-01-01/model-a/a.jsonl",
		Size:      10,
		Status:    RawUploadStatusReady,
		CreatedAt: time.Now().UTC(),
	}
	rawUploadStore.chunks[deletedID] = RawUploadChunk{
		ID:        deletedID,
		Date:      "2026-01-01",
		Model:     "model-b",
		FileName:  "b.jsonl",
		S3Key:     "incoming/2026-01-01/model-b/b.jsonl",
		S3URI:     "s3://test-bucket/incoming/2026-01-01/model-b/b.jsonl",
		Size:      200,
		Status:    RawUploadStatusDeleted,
		CreatedAt: time.Now().UTC(),
	}
	require.NoError(t, saveRawUploadIndexLocked())
	rawUploadStore.Unlock()

	result, err := ReconcileRawS3(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 3, result.Scanned)
	assert.Equal(t, 1, result.Imported)
	assert.Equal(t, 1, result.Updated)
	assert.Equal(t, 1, result.Skipped)

	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	updated := rawUploadStore.chunks[readyID]
	assert.Equal(t, RawUploadStatusUploaded, updated.Status)
	assert.Equal(t, int64(100), updated.Size)
	deleted := rawUploadStore.chunks[deletedID]
	assert.Equal(t, RawUploadStatusDeleted, deleted.Status)

	matched := 0
	for _, item := range rawUploadStore.chunks {
		if item.S3Key == "incoming/2026-01-01/model-b/b.jsonl" {
			matched++
		}
	}
	assert.Equal(t, 1, matched)
}

func TestReconcileRawS3ListFailure(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawS3InventoryCacheForTest(t)
	server := newRawUploadTestServer(t, rawS3MockListHandler(nil, http.StatusInternalServerError))
	setRawUploadSettingsForTest(t, rawUploadTestSettings(server.URL))

	_, err := ReconcileRawS3(context.Background())
	require.Error(t, err)
}
