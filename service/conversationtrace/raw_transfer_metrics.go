package conversationtrace

import (
	"sync"
	"time"
)

// RawTransferMetrics carries live transfer speeds and persistent upload/archive
// totals for GET /raw/upload. Speeds are derived from consecutive status polls;
// totals are aggregated from the local upload index and archive history.
type RawTransferMetrics struct {
	S3UploadBytesPerSecond       float64 `json:"s3_upload_bytes_per_second"`
	ArchiveBytesPerSecond        float64 `json:"archive_bytes_per_second"`
	PrepareBytesPerSecond        float64 `json:"prepare_bytes_per_second"`
	SampledAt                    string  `json:"sampled_at,omitempty"`
	S3UploadedFilesTotal         int     `json:"s3_uploaded_files_total"`
	S3UploadedBytesTotal         int64   `json:"s3_uploaded_bytes_total"`
	ArchiveTransferredFilesTotal int     `json:"archive_transferred_files_total"`
	ArchiveTransferredBytesTotal int64   `json:"archive_transferred_bytes_total"`
}

// rawTransferSample is one snapshot of the active transfer counters used to
// derive speeds between consecutive polls.
type rawTransferSample struct {
	at             time.Time
	s3ChunkID      string
	s3Bytes        int64
	archiveChunkID string
	archiveStage   string
	archiveBytes   int64
	prepareRunning bool
	prepareBytes   int64
}

var rawTransferSampler = struct {
	sync.Mutex
	last rawTransferSample
	has  bool
}{}

// computeRawTransferSpeeds derives per-second rates from two consecutive
// samples. Speeds are clamped at zero: a missing identity, a changed chunk or
// stage, or a non-positive time delta yields zero. The function is pure so
// tests can assert deterministic speeds without sleeping.
func computeRawTransferSpeeds(prev, next rawTransferSample) (s3Speed, archiveSpeed, prepareSpeed float64) {
	if prev.at.IsZero() || next.at.IsZero() {
		return 0, 0, 0
	}
	deltaSeconds := next.at.Sub(prev.at).Seconds()
	if deltaSeconds <= 0 {
		return 0, 0, 0
	}

	if next.s3ChunkID != "" && next.s3ChunkID == prev.s3ChunkID {
		if delta := next.s3Bytes - prev.s3Bytes; delta > 0 {
			s3Speed = float64(delta) / deltaSeconds
		}
	}
	if next.archiveChunkID != "" && next.archiveChunkID == prev.archiveChunkID &&
		next.archiveStage == prev.archiveStage {
		if delta := next.archiveBytes - prev.archiveBytes; delta > 0 {
			archiveSpeed = float64(delta) / deltaSeconds
		}
	}
	if next.prepareRunning {
		if delta := next.prepareBytes - prev.prepareBytes; delta > 0 {
			prepareSpeed = float64(delta) / deltaSeconds
		}
	}
	return s3Speed, archiveSpeed, prepareSpeed
}

// observeRawTransferMetrics records the latest sample, compares it with the
// previous poll, and fills in the persistent historical totals.
func observeRawTransferMetrics(now time.Time, sample rawTransferSample) RawTransferMetrics {
	rawTransferSampler.Lock()
	prev := rawTransferSampler.last
	has := rawTransferSampler.has
	rawTransferSampler.last = sample
	rawTransferSampler.has = true
	rawTransferSampler.Unlock()

	metrics := RawTransferMetrics{SampledAt: now.UTC().Format(time.RFC3339)}
	if has {
		metrics.S3UploadBytesPerSecond, metrics.ArchiveBytesPerSecond, metrics.PrepareBytesPerSecond =
			computeRawTransferSpeeds(prev, sample)
	}
	// Callers such as GetRawUploadStatus already hold the upload index lock, so
	// the locked-internal variants must not re-take it.
	metrics.S3UploadedFilesTotal, metrics.S3UploadedBytesTotal = rawUploadedTotalsLocked()
	metrics.ArchiveTransferredFilesTotal, metrics.ArchiveTransferredBytesTotal = rawArchiveTransferredTotalsLocked()
	return metrics
}

// buildRawTransferMetrics snapshots the active prepare, S3 upload and archive
// transfers from the current upload status and returns the metrics payload.
func buildRawTransferMetrics(prepare RawUploadPrepareStatus, chunks []RawUploadChunk, archive RawUploadArchiveStatus) RawTransferMetrics {
	sample := rawTransferSample{at: time.Now()}
	for _, chunk := range chunks {
		if chunk.Status == RawUploadStatusUploading {
			sample.s3ChunkID = chunk.ID
			sample.s3Bytes = chunk.UploadedBytes
			break
		}
	}
	if archive.Running {
		sample.archiveChunkID = archive.ChunkID
		sample.archiveStage = archive.Stage
		sample.archiveBytes = archive.ProgressBytes
	}
	if prepare.Running {
		sample.prepareRunning = true
		sample.prepareBytes = prepare.ProcessedBytes
	}
	return observeRawTransferMetrics(time.Now(), sample)
}

// rawUploadedTotalsLocked sums non-deleted chunks already uploaded to S3.
// Chunks archived before their local file was deleted are still counted toward
// the historical S3 totals. The caller must hold rawUploadStore.Lock().
func rawUploadedTotalsLocked() (files int, bytes int64) {
	for _, chunk := range rawUploadStore.chunks {
		uploaded := chunk.Status == RawUploadStatusUploaded
		archivedAfterDelete := chunk.Status == RawUploadStatusDeleted &&
			chunk.ArchiveStatus == rawArchiveStatusVerified
		if !uploaded && !archivedAfterDelete {
			continue
		}
		files++
		bytes += chunk.Size
	}
	return files, bytes
}

func rawUploadedTotals() (files int, bytes int64) {
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return 0, 0
	}
	return rawUploadedTotalsLocked()
}

// rawArchiveTransferredTotalsLocked sums the archive history records. When the
// history file is empty it falls back to chunks that reached archive status
// uploaded or archived-and-deleted. The caller must hold rawUploadStore.Lock().
func rawArchiveTransferredTotalsLocked() (files int, bytes int64) {
	history := loadRawArchiveHistory()
	if len(history) > 0 {
		for _, record := range history {
			files++
			bytes += record.ArchiveSize
		}
		return files, bytes
	}

	for _, chunk := range rawUploadStore.chunks {
		if chunk.ArchiveStatus != "uploaded" && chunk.ArchiveStatus != rawArchiveStatusVerified {
			continue
		}
		files++
		if chunk.ArchiveSize > 0 {
			bytes += chunk.ArchiveSize
		} else {
			bytes += chunk.Size
		}
	}
	return files, bytes
}

func rawArchiveTransferredTotals() (files int, bytes int64) {
	rawUploadStore.Lock()
	defer rawUploadStore.Unlock()
	if err := loadRawUploadIndexLocked(); err != nil {
		return 0, 0
	}
	return rawArchiveTransferredTotalsLocked()
}
