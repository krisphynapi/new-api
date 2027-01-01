package conversationtrace

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetRawTransferSampler(t *testing.T) {
	t.Helper()
	reset := func() {
		rawTransferSampler.Lock()
		rawTransferSampler.last = rawTransferSample{}
		rawTransferSampler.has = false
		rawTransferSampler.Unlock()
	}
	reset()
	t.Cleanup(reset)
}

func TestComputeRawTransferSpeedsDeterministic(t *testing.T) {
	base := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	prev := rawTransferSample{
		at:             base,
		s3ChunkID:      "c1",
		s3Bytes:        1000,
		archiveChunkID: "a1",
		archiveStage:   "transferring",
		archiveBytes:   2000,
		prepareRunning: true,
		prepareBytes:   3000,
	}
	next := rawTransferSample{
		at:             base.Add(2 * time.Second),
		s3ChunkID:      "c1",
		s3Bytes:        3000,
		archiveChunkID: "a1",
		archiveStage:   "transferring",
		archiveBytes:   2600,
		prepareRunning: true,
		prepareBytes:   3600,
	}

	s3Speed, archiveSpeed, prepareSpeed := computeRawTransferSpeeds(prev, next)
	assert.InDelta(t, 1000.0, s3Speed, 1e-9)
	assert.InDelta(t, 300.0, archiveSpeed, 1e-9)
	assert.InDelta(t, 300.0, prepareSpeed, 1e-9)

	// S3 chunk identity changed -> S3 speed falls back to zero.
	otherChunk := next
	otherChunk.s3ChunkID = "c2"
	s3Speed, _, _ = computeRawTransferSpeeds(prev, otherChunk)
	assert.Zero(t, s3Speed)

	// Archive stage changed -> archive speed falls back to zero.
	otherStage := next
	otherStage.archiveStage = "verifying"
	_, archiveSpeed, _ = computeRawTransferSpeeds(prev, otherStage)
	assert.Zero(t, archiveSpeed)

	// Non-positive time delta -> all speeds zero.
	s3Speed, archiveSpeed, prepareSpeed = computeRawTransferSpeeds(next, prev)
	assert.Zero(t, s3Speed)
	assert.Zero(t, archiveSpeed)
	assert.Zero(t, prepareSpeed)

	// First sample has no previous snapshot -> zero speeds.
	s3Speed, archiveSpeed, prepareSpeed = computeRawTransferSpeeds(rawTransferSample{}, next)
	assert.Zero(t, s3Speed)
	assert.Zero(t, archiveSpeed)
	assert.Zero(t, prepareSpeed)
}

func TestRawTransferSamplerFirstPollHasZeroSpeed(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawArchiveState(t)
	resetRawTransferSampler(t)
	require.NoError(t, ensureRawUploadDir())

	first := observeRawTransferMetrics(time.Now(), rawTransferSample{
		s3ChunkID:      "c1",
		s3Bytes:        100,
		archiveChunkID: "a1",
		archiveStage:   "transferring",
		archiveBytes:   200,
		prepareRunning: true,
		prepareBytes:   300,
	})
	assert.Zero(t, first.S3UploadBytesPerSecond)
	assert.Zero(t, first.ArchiveBytesPerSecond)
	assert.Zero(t, first.PrepareBytesPerSecond)
	assert.NotEmpty(t, first.SampledAt)
}

func TestRawTransferPersistentTotals(t *testing.T) {
	resetRawStore(t)
	resetRawUploadStore(t)
	resetRawArchiveState(t)
	resetRawTransferSampler(t)
	require.NoError(t, ensureRawUploadDir())

	rawUploadStore.Lock()
	rawUploadStore.chunks["u1"] = RawUploadChunk{ID: "u1", Status: RawUploadStatusUploaded, Size: 100}
	rawUploadStore.chunks["u2"] = RawUploadChunk{ID: "u2", Status: RawUploadStatusUploaded, Size: 200}
	rawUploadStore.chunks["d1"] = RawUploadChunk{ID: "d1", Status: RawUploadStatusDeleted, Size: 50}
	rawUploadStore.chunks["ad1"] = RawUploadChunk{ID: "ad1", Status: RawUploadStatusDeleted, ArchiveStatus: rawArchiveStatusVerified, Size: 80, ArchiveSize: 80}
	rawUploadStore.chunks["r1"] = RawUploadChunk{ID: "r1", Status: RawUploadStatusReady, Size: 30}
	require.NoError(t, saveRawUploadIndexLocked())
	rawUploadStore.Unlock()

	files, bytes := rawUploadedTotals()
	assert.Equal(t, 3, files)
	assert.Equal(t, int64(380), bytes)

	// History empty: fall back to chunks carrying an archive status.
	archFiles, archBytes := rawArchiveTransferredTotals()
	assert.Equal(t, 1, archFiles)
	assert.Equal(t, int64(80), archBytes)

	// Once history records exist, history wins over the chunk fallback.
	appendRawArchiveHistory(RawUploadArchiveRecord{ArchiveSize: 120})
	appendRawArchiveHistory(RawUploadArchiveRecord{ArchiveSize: 60})
	archFiles, archBytes = rawArchiveTransferredTotals()
	assert.Equal(t, 2, archFiles)
	assert.Equal(t, int64(180), archBytes)
}
