package conversationtrace

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRawAnalyticsEmpty(t *testing.T) {
	resp := aggregateRawAnalytics(rawAnalyticsInput{})
	assert.NotNil(t, resp.Models)
	assert.Empty(t, resp.Models)
	assert.Equal(t, RawAnalyticsTotals{}, resp.Totals)
	assert.NotNil(t, resp.Timeline)
	assert.Empty(t, resp.Timeline)
	assert.Empty(t, resp.Sources.S3Error)
	assert.Empty(t, resp.Sources.ArchiveError)
	assert.NotEmpty(t, resp.GeneratedAt)
}

func TestRawAnalyticsCollectsModelsWithoutDuplicatingChunksAndSummaries(t *testing.T) {
	day := "2026-01-01"
	input := rawAnalyticsInput{
		summaries: []rawAnalyticsSummaryInput{
			// Matches chunk c1: counted in the chunk, never again as summary.
			{model: "gpt-a", date: day, size: 100, chunkID: "c1", uploaded: true},
			// Unpacked: collected and unexported.
			{model: "gpt-a", date: day, size: 50, chunkID: "", uploaded: false},
			// Legacy uploaded: chunk record missing, collected but not unexported.
			{model: "gpt-b", date: "2026-01-02", size: 70, chunkID: "missing", uploaded: true},
			// Unpacked for gpt-b.
			{model: "gpt-b", date: "2026-01-02", size: 30, chunkID: "", uploaded: false},
		},
		chunks: []rawAnalyticsChunkInput{
			{
				id: "c1", date: day, model: "gpt-a", fileName: "gpt-a-2026-01-01.jsonl",
				objectKey: "2026-01-01/gpt-a/gpt-a-2026-01-01.jsonl",
				s3Key:     "2026-01-01/gpt-a/gpt-a-2026-01-01.jsonl",
				size:      1000, records: 20, status: RawUploadStatusUploaded,
			},
			// Deleted historical chunk still counts toward collected history.
			{
				id: "c2", date: "2026-01-02", model: "gpt-b", fileName: "gpt-b-2026-01-02.jsonl",
				size: 800, records: 15, status: RawUploadStatusDeleted,
			},
			// Ready chunk is pending: not uploaded, not deleted.
			{
				id: "c3", date: "2026-01-02", model: "gpt-b", fileName: "gpt-b-2026-01-02-1.jsonl",
				size: 200, records: 4, status: RawUploadStatusReady,
			},
		},
	}

	resp := aggregateRawAnalytics(input)
	require.Len(t, resp.Models, 2)

	// gpt-b sorts first (more collected bytes), gpt-a second.
	assert.Equal(t, "gpt-b", resp.Models[0].Model)
	assert.Equal(t, "gpt-a", resp.Models[1].Model)

	a := findRawAnalyticsModel(resp, "gpt-a")
	assert.Equal(t, int64(21), a.CollectedRecords)
	assert.Equal(t, int64(1050), a.CollectedBytes)
	assert.Equal(t, int64(2), a.CurrentRecords)
	assert.Equal(t, int64(150), a.CurrentBytes)
	assert.Equal(t, int64(1), a.UnexportedRecords)
	assert.Equal(t, int64(50), a.UnexportedBytes)
	assert.Equal(t, 0, a.PendingFiles)

	b := findRawAnalyticsModel(resp, "gpt-b")
	assert.Equal(t, int64(21), b.CollectedRecords)
	assert.Equal(t, int64(1100), b.CollectedBytes)
	assert.Equal(t, int64(2), b.CurrentRecords)
	assert.Equal(t, int64(100), b.CurrentBytes)
	assert.Equal(t, int64(1), b.UnexportedRecords)
	assert.Equal(t, int64(30), b.UnexportedBytes)
	assert.Equal(t, 1, b.PendingFiles)
	assert.Equal(t, int64(200), b.PendingBytes)
	assert.Equal(t, int64(4), b.PendingRecords)

	// Totals are sums; share is computed over collected bytes.
	assert.Equal(t, int64(42), resp.Totals.CollectedRecords)
	assert.Equal(t, int64(2150), resp.Totals.CollectedBytes)
	assert.Equal(t, int64(4), resp.Totals.CurrentRecords)
	assert.Equal(t, int64(250), resp.Totals.CurrentBytes)
	assert.Equal(t, int64(2), resp.Totals.UnexportedRecords)
	assert.Equal(t, int64(80), resp.Totals.UnexportedBytes)
	assert.Equal(t, 1, resp.Totals.PendingFiles)
	assert.Equal(t, int64(200), resp.Totals.PendingBytes)
	assert.Equal(t, int64(4), resp.Totals.PendingRecords)
	assert.Equal(t, 1.0, resp.Totals.Share)
	assert.InDelta(t, float64(1050)/2150, a.Share, 1e-9)
	assert.InDelta(t, float64(1100)/2150, b.Share, 1e-9)

	// Timeline carries collected totals on the two chunk dates.
	require.Len(t, resp.Timeline, 2)
	assert.Equal(t, "2026-01-01", resp.Timeline[0].Date)
	assert.Equal(t, int64(21), resp.Timeline[0].CollectedRecords)
	assert.Equal(t, int64(1050), resp.Timeline[0].CollectedBytes)
	assert.Equal(t, "2026-01-02", resp.Timeline[1].Date)
	assert.Equal(t, int64(21), resp.Timeline[1].CollectedRecords)
	assert.Equal(t, int64(1100), resp.Timeline[1].CollectedBytes)
}

func TestRawAnalyticsS3MatchesChunksHistoryAndUnknown(t *testing.T) {
	modified := time.Date(2026, 1, 2, 9, 0, 0, 0, time.UTC)
	input := rawAnalyticsInput{
		chunks: []rawAnalyticsChunkInput{
			{
				id: "c1", date: "2026-01-01", model: "gpt-a", fileName: "gpt-a-2026-01-01.jsonl",
				objectKey: "2026-01-01/gpt-a/gpt-a-2026-01-01.jsonl",
				s3Key:     "2026-01-01/gpt-a/gpt-a-2026-01-01.jsonl",
				size:      1000, records: 20, status: RawUploadStatusUploaded,
			},
		},
		archiveHistory: []rawAnalyticsHistoryRecord{
			{fileName: "backfill.jsonl", remotePath: "/data/archive/backfill.jsonl", archiveSize: 700, records: 9},
		},
		s3Objects: []rawAnalyticsS3Object{
			// Matches c1 by stored/recomputed key.
			{key: "2026-01-01/gpt-a/gpt-a-2026-01-01.jsonl", size: 1000, lastModified: modified},
			// History-matched file: records known from archive history.
			{key: "2026-01-02/gpt-b/backfill.jsonl", size: 700, lastModified: modified},
			// Unmatched jsonl: unknown record count.
			{key: "2026-01-02/unknown/weird.jsonl", size: 50, lastModified: modified},
			// Directory marker must be skipped.
			{key: "2026-01-02/", size: 0, lastModified: modified},
			// Malformed key: model and date fall back to unknown / LastModified.
			{key: "strange/file.jsonl", size: 20, lastModified: time.Date(2026, 3, 4, 5, 6, 0, 0, time.UTC)},
		},
	}

	resp := aggregateRawAnalytics(input)
	a := findRawAnalyticsModel(resp, "gpt-a")
	assert.Equal(t, 1, a.S3Files)
	assert.Equal(t, int64(1000), a.S3Bytes)
	assert.Equal(t, int64(20), a.S3Records)
	assert.Equal(t, 0, a.S3UnknownRecordFiles)

	backfill := findRawAnalyticsModel(resp, "gpt-b")
	assert.Equal(t, 1, backfill.S3Files)
	assert.Equal(t, int64(700), backfill.S3Bytes)
	assert.Equal(t, int64(9), backfill.S3Records)

	unknown := findRawAnalyticsModel(resp, "unknown")
	assert.Equal(t, 1, unknown.S3Files)
	assert.Equal(t, int64(50), unknown.S3Bytes)
	assert.Zero(t, unknown.S3Records)
	assert.Equal(t, 1, unknown.S3UnknownRecordFiles)

	// The two-segment malformed key keeps its middle segment as model; only a
	// single-segment key would fall back to unknown.
	strange := findRawAnalyticsModel(resp, "strange")
	assert.Equal(t, 1, strange.S3Files)
	assert.Equal(t, int64(20), strange.S3Bytes)
	assert.Zero(t, strange.S3Records)
	assert.Equal(t, 1, strange.S3UnknownRecordFiles)

	// The malformed key falls back to the LastModified date in Beijing.
	day := time.Date(2026, 3, 4, 5, 6, 0, 0, time.UTC).In(beijingLocation).Format("2006-01-02")
	var fallbackDay *RawAnalyticsDay
	for index := range resp.Timeline {
		if resp.Timeline[index].Date == day {
			fallbackDay = &resp.Timeline[index]
		}
	}
	require.NotNil(t, fallbackDay)
	assert.Equal(t, 1, fallbackDay.S3Files)
	assert.Equal(t, int64(20), fallbackDay.S3Bytes)

	assert.Equal(t, 4, resp.Totals.S3Files)
	assert.Equal(t, int64(1770), resp.Totals.S3Bytes)
	assert.Equal(t, int64(29), resp.Totals.S3Records)
	assert.Equal(t, 2, resp.Totals.S3UnknownRecordFiles)
}

func TestRawAnalyticsArchiveMatchesChunksHistoryAndFallsBackToFileName(t *testing.T) {
	modified := time.Date(2026, 1, 3, 8, 0, 0, 0, time.UTC)
	input := rawAnalyticsInput{
		summaries: []rawAnalyticsSummaryInput{
			// Keeps gpt-mini in the known model set for filename fallback.
			{model: "gpt-mini", date: "2026-01-04", size: 10, chunkID: "", uploaded: false},
		},
		chunks: []rawAnalyticsChunkInput{
			{
				id: "c1", date: "2026-01-01", model: "gpt-a", fileName: "gpt-a-2026-01-01.jsonl",
				archivePath: "/data/archive/gpt-a-2026-01-01.jsonl",
				size:        1000, archiveSize: 1000, records: 20, status: RawUploadStatusDeleted,
			},
		},
		archiveHistory: []rawAnalyticsHistoryRecord{
			{fileName: "legacy.jsonl", remotePath: "/data/archive/legacy.jsonl", archiveSize: 300, records: 7},
		},
		archiveEntries: []rawAnalyticsArchiveEntry{
			// Matches c1 by remote path and name + size.
			{path: "/data/archive/gpt-a-2026-01-01.jsonl", name: "gpt-a-2026-01-01.jsonl", size: 1000, modified: modified},
			// History-matched by file name.
			{path: "/data/archive/legacy.jsonl", name: "legacy.jsonl", size: 300, modified: modified},
			// Unmatched, no date in file name: model unknown, date from mtime.
			{path: "/data/archive/odd.jsonl", name: "odd.jsonl", size: 60, modified: time.Date(2026, 1, 5, 3, 0, 0, 0, time.UTC)},
			// Unmatched, but file name carries a known model and date.
			{path: "/data/archive/gpt-mini-2026-01-04.jsonl", name: "gpt-mini-2026-01-04.jsonl", size: 40, modified: modified},
		},
	}

	resp := aggregateRawAnalytics(input)
	a := findRawAnalyticsModel(resp, "gpt-a")
	assert.Equal(t, 1, a.ArchiveFiles)
	assert.Equal(t, int64(1000), a.ArchiveBytes)
	assert.Equal(t, int64(20), a.ArchiveRecords)
	assert.Equal(t, 0, a.ArchiveUnknownRecordFiles)

	// legacy.jsonl matches history (records known) but history carries no
	// model, so it lands in unknown alongside the unmatched odd.jsonl.
	unknown := findRawAnalyticsModel(resp, "unknown")
	assert.Equal(t, 2, unknown.ArchiveFiles)
	assert.Equal(t, int64(360), unknown.ArchiveBytes)
	assert.Equal(t, int64(7), unknown.ArchiveRecords)
	assert.Equal(t, 1, unknown.ArchiveUnknownRecordFiles)

	mini := findRawAnalyticsModel(resp, "gpt-mini")
	assert.Equal(t, 1, mini.ArchiveFiles)
	assert.Equal(t, int64(40), mini.ArchiveBytes)
	assert.Zero(t, mini.ArchiveRecords)
	assert.Equal(t, 1, mini.ArchiveUnknownRecordFiles)

	// odd.jsonl: unknown model, date from mtime (Beijing).
	oddDay := time.Date(2026, 1, 5, 3, 0, 0, 0, time.UTC).In(beijingLocation).Format("2006-01-02")
	var odd *RawAnalyticsDay
	for index := range resp.Timeline {
		if resp.Timeline[index].Date == oddDay {
			odd = &resp.Timeline[index]
		}
	}
	require.NotNil(t, odd)
	assert.Equal(t, 1, odd.ArchiveFiles)
	assert.Equal(t, int64(60), odd.ArchiveBytes)

	assert.Equal(t, 4, resp.Totals.ArchiveFiles)
	assert.Equal(t, int64(1400), resp.Totals.ArchiveBytes)
	assert.Equal(t, int64(27), resp.Totals.ArchiveRecords)
	assert.Equal(t, 2, resp.Totals.ArchiveUnknownRecordFiles)
}

func TestRawAnalyticsUnreachableSourcesKeepZeroRemoteMetrics(t *testing.T) {
	input := rawAnalyticsInput{
		summaries: []rawAnalyticsSummaryInput{
			{model: "gpt-a", date: "2026-01-01", size: 100, chunkID: "", uploaded: false},
		},
		s3Source:      rawAnalyticsSourceInfo{Configured: true, Reachable: false, Error: "failed to list S3 objects: access denied"},
		archiveSource: rawAnalyticsSourceInfo{Configured: true, Reachable: false, Error: "archive server unreachable: <ssh-key>"},
	}

	resp := aggregateRawAnalytics(input)
	assert.False(t, resp.Sources.S3Reachable)
	assert.Contains(t, resp.Sources.S3Error, "access denied")
	assert.False(t, resp.Sources.ArchiveReachable)
	assert.Contains(t, resp.Sources.ArchiveError, "archive server unreachable")
	assert.Equal(t, 0, resp.Totals.S3Files)
	assert.Equal(t, 0, resp.Totals.ArchiveFiles)
	assert.Equal(t, int64(1), resp.Totals.CollectedRecords)
	assert.Zero(t, resp.ArchiveDiskTotalBytes)
	assert.Zero(t, resp.ArchiveDiskUsedBytes)
	assert.Zero(t, resp.ArchiveDiskFreeBytes)
}

func TestRawAnalyticsArchiveDiskCapacityPassThrough(t *testing.T) {
	input := rawAnalyticsInput{
		archiveEntries: []rawAnalyticsArchiveEntry{
			{path: "/data/archive/gpt-a-2026-01-01.jsonl", name: "gpt-a-2026-01-01.jsonl", size: 200 << 30},
		},
		archiveSource: rawAnalyticsSourceInfo{
			Configured: true,
			Reachable:  true,
			DiskTotal:  1000 << 30,
			DiskUsed:   350 << 30,
			DiskFree:   650 << 30,
		},
	}
	resp := aggregateRawAnalytics(input)
	assert.Equal(t, int64(1000<<30), resp.ArchiveDiskTotalBytes)
	assert.Equal(t, int64(350<<30), resp.ArchiveDiskUsedBytes)
	assert.Equal(t, int64(650<<30), resp.ArchiveDiskFreeBytes)
	assert.Equal(t, int64(200<<30), resp.Totals.ArchiveBytes)
}

func TestGetRawAnalyticsWiresHooksAndRedactsS3Error(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawArchiveBrowseCache(t)
	t.Setenv(rawDirEnv, t.TempDir())

	setRawUploadSettingsForTest(t, rawUploadTestSettings("https://s3.example.test"))

	originalS3 := rawAnalyticsListS3
	originalArchive := rawAnalyticsListArchive
	t.Cleanup(func() {
		rawAnalyticsListS3 = originalS3
		rawAnalyticsListArchive = originalArchive
	})

	var s3Refresh, archiveRefresh bool
	rawAnalyticsListS3 = func(ctx context.Context, settings RawUploadSettings, rootPrefix string, refresh bool) ([]rawS3InventoryObject, time.Time, error) {
		s3Refresh = refresh
		return nil, time.Time{}, errors.New("denied: " + settings.SecretKey + " " + settings.AccessKey)
	}
	rawAnalyticsListArchive = func(ctx context.Context, refresh bool) rawArchiveInventory {
		archiveRefresh = refresh
		return rawArchiveInventory{Configured: true, Reachable: false, Error: "archive server unreachable: <ssh-key>"}
	}

	resp, err := GetRawAnalytics(context.Background(), true)
	require.NoError(t, err)
	assert.True(t, s3Refresh)
	assert.True(t, archiveRefresh)

	assert.False(t, resp.Sources.S3Reachable)
	assert.True(t, resp.Sources.S3Configured)
	assert.Contains(t, resp.Sources.S3Error, "failed to list S3 objects")
	assert.NotContains(t, resp.Sources.S3Error, "test-secret")
	assert.NotContains(t, resp.Sources.S3Error, "test-access")

	assert.False(t, resp.Sources.ArchiveReachable)
	assert.True(t, resp.Sources.ArchiveConfigured)
	assert.Contains(t, resp.Sources.ArchiveError, "archive server unreachable")

	assert.Equal(t, 0, resp.Totals.S3Files)
	assert.Equal(t, 0, resp.Totals.ArchiveFiles)
	assert.NotEmpty(t, resp.GeneratedAt)
}

func findRawAnalyticsModel(resp RawAnalyticsResponse, model string) RawModelAnalytics {
	for _, entry := range resp.Models {
		if entry.Model == model {
			return entry
		}
	}
	return RawModelAnalytics{Model: model}
}

func TestRawAnalyticsModelNameFallback(t *testing.T) {
	assert.Equal(t, "unknown", modelName(""))
	assert.Equal(t, "gpt-a", modelName(" gpt-a "))
	assert.Equal(t, "unknown", rawUploadModelName(""))

	known := sortedKnownModels(map[string]struct{}{"gpt-mini": {}, "gpt-mini-x": {}})
	model, date := parseRawArchiveFileName("gpt-mini-2026-01-04.jsonl", known)
	assert.Equal(t, "gpt-mini", model)
	assert.Equal(t, "2026-01-04", date)

	model, date = parseRawArchiveFileName("gpt-mini-x-2026-01-04-150405.jsonl", known)
	assert.Equal(t, "gpt-mini-x", model)
	assert.Equal(t, "2026-01-04", date)

	model, date = parseRawArchiveFileName("other-2026-01-04.jsonl", known)
	assert.Equal(t, "unknown", model)
	assert.Equal(t, "2026-01-04", date)

	assert.True(t, strings.HasPrefix(known[0], "gpt-mini-x"))
}
