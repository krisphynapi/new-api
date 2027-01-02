package conversationtrace

import (
	"context"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// rawAnalyticsMaxTimelineDays keeps the most recent 90 days with data in the
// timeline; returning the full series is also acceptable per the contract.
const rawAnalyticsMaxTimelineDays = 90

var (
	rawAnalyticsDateRe  = regexp.MustCompile(`(\d{4}-\d{2}-\d{2})`)
	rawAnalyticsStampRe = regexp.MustCompile(`-\d{6}(-\d+)?$`)
)

// RawAnalyticsMetrics is the shared per-model / totals metric block. The JSON
// tags must match the frontend contract field by field.
type RawAnalyticsMetrics struct {
	CollectedRecords          int64 `json:"collected_records"`
	CollectedBytes            int64 `json:"collected_bytes"`
	CurrentRecords            int64 `json:"current_records"`
	CurrentBytes              int64 `json:"current_bytes"`
	UnexportedRecords         int64 `json:"unexported_records"`
	UnexportedBytes           int64 `json:"unexported_bytes"`
	PendingFiles              int   `json:"pending_files"`
	PendingBytes              int64 `json:"pending_bytes"`
	PendingRecords            int64 `json:"pending_records"`
	S3Files                   int   `json:"s3_files"`
	S3Bytes                   int64 `json:"s3_bytes"`
	S3Records                 int64 `json:"s3_records"`
	S3UnknownRecordFiles      int   `json:"s3_unknown_record_files"`
	ArchiveFiles              int   `json:"archive_files"`
	ArchiveBytes              int64 `json:"archive_bytes"`
	ArchiveRecords            int64 `json:"archive_records"`
	ArchiveUnknownRecordFiles int   `json:"archive_unknown_record_files"`
}

// RawModelAnalytics aggregates one model, with collected_bytes share of the
// whole fleet.
type RawModelAnalytics struct {
	Model string `json:"model"`
	RawAnalyticsMetrics
	Share float64 `json:"share"`
}

// RawAnalyticsTotals is the fleet-wide metric block.
type RawAnalyticsTotals struct {
	RawAnalyticsMetrics
	Share float64 `json:"share"`
}

// RawAnalyticsDay is one timeline bucket keyed by a Beijing calendar date.
type RawAnalyticsDay struct {
	Date             string `json:"date"`
	CollectedRecords int64  `json:"collected_records"`
	CollectedBytes   int64  `json:"collected_bytes"`
	S3Files          int    `json:"s3_files"`
	S3Bytes          int64  `json:"s3_bytes"`
	ArchiveFiles     int    `json:"archive_files"`
	ArchiveBytes     int64  `json:"archive_bytes"`
}

// RawAnalyticsSources reports configuration and reachability of the two remote
// stores. Errors are redacted and never expose credentials or key paths.
type RawAnalyticsSources struct {
	S3Configured      bool   `json:"s3_configured"`
	S3Reachable       bool   `json:"s3_reachable"`
	S3Error           string `json:"s3_error"`
	ArchiveConfigured bool   `json:"archive_configured"`
	ArchiveReachable  bool   `json:"archive_reachable"`
	ArchiveError      string `json:"archive_error"`
}

// RawAnalyticsResponse is the GET /raw/analytics payload.
type RawAnalyticsResponse struct {
	Models                []RawModelAnalytics `json:"models"`
	Totals                RawAnalyticsTotals  `json:"totals"`
	Timeline              []RawAnalyticsDay   `json:"timeline"`
	Sources               RawAnalyticsSources `json:"sources"`
	ArchiveDiskTotalBytes int64               `json:"archive_disk_total_bytes"`
	ArchiveDiskUsedBytes  int64               `json:"archive_disk_used_bytes"`
	ArchiveDiskFreeBytes  int64               `json:"archive_disk_free_bytes"`
	GeneratedAt           string              `json:"generated_at"`
}

// rawAnalyticsSourceInfo is the internal configured/reachable/error snapshot
// for one remote store.
type rawAnalyticsSourceInfo struct {
	Configured bool
	Reachable  bool
	Error      string
	DiskTotal  int64
	DiskUsed   int64
	DiskFree   int64
}

type rawAnalyticsChunkInput struct {
	id          string
	date        string
	model       string
	fileName    string
	objectKey   string
	s3Key       string
	archivePath string
	size        int64
	archiveSize int64
	records     int
	status      string
}

type rawAnalyticsSummaryInput struct {
	model    string
	date     string
	size     int64
	chunkID  string
	uploaded bool
}

type rawAnalyticsS3Object struct {
	key          string
	fullKey      string
	size         int64
	lastModified time.Time
}

type rawAnalyticsArchiveEntry struct {
	path     string
	name     string
	size     int64
	modified time.Time
}

type rawAnalyticsHistoryRecord struct {
	fileName    string
	remotePath  string
	s3URI       string
	size        int64
	archiveSize int64
	records     int
}

// rawAnalyticsInput carries everything the pure aggregation step consumes.
// Keeping it dependency-free makes aggregateRawAnalytics testable without any
// real S3, archive server or local index.
type rawAnalyticsInput struct {
	summaries      []rawAnalyticsSummaryInput
	chunks         []rawAnalyticsChunkInput
	s3Objects      []rawAnalyticsS3Object
	s3Source       rawAnalyticsSourceInfo
	archiveEntries []rawAnalyticsArchiveEntry
	archiveSource  rawAnalyticsSourceInfo
	archiveHistory []rawAnalyticsHistoryRecord
}

// Injectable remote listing hooks. Production defaults read the live indexes
// and inventory; tests override them with fake data or httptest mocks.
var (
	rawAnalyticsListS3 = func(ctx context.Context, settings RawUploadSettings, rootPrefix string, refresh bool) ([]rawS3InventoryObject, time.Time, error) {
		return cachedRawS3Objects(ctx, settings, rootPrefix, refresh)
	}
	rawAnalyticsListArchive = func(ctx context.Context, refresh bool) rawArchiveInventory {
		return fetchRawArchiveInventory(ctx, rawArchiveAnalyticsOutputLimit)
	}
)

// GetRawAnalytics aggregates local raw summaries, upload chunks, the S3
// inventory and the archive inventory into the per-model analytics payload.
// S3/archive configuration or transport failures are reported inside sources;
// the response itself always returns HTTP 200 with the available local stats.
func GetRawAnalytics(ctx context.Context, refresh bool) (RawAnalyticsResponse, error) {
	input := collectRawAnalyticsInput(ctx, refresh)
	return aggregateRawAnalytics(input), nil
}

func collectRawAnalyticsInput(ctx context.Context, refresh bool) rawAnalyticsInput {
	var input rawAnalyticsInput

	// Local raw summaries under the raw index lock.
	rawStore.Lock()
	if err := loadRawIndexLocked(); err == nil {
		for _, summary := range rawStore.summaries {
			input.summaries = append(input.summaries, rawAnalyticsSummaryInput{
				model:    rawUploadModel(summary),
				date:     rawUploadDate(summary),
				size:     summary.Size,
				chunkID:  summary.UploadChunk,
				uploaded: summary.UploadedAt != nil,
			})
		}
	}
	rawStore.Unlock()

	// Upload chunks, including deleted historical entries.
	rawUploadStore.Lock()
	if err := loadRawUploadIndexLocked(); err == nil {
		settings := loadRawUploadSettings()
		for _, chunk := range rawUploadStore.chunks {
			input.chunks = append(input.chunks, rawAnalyticsChunkInput{
				id:          chunk.ID,
				date:        chunk.Date,
				model:       rawUploadModelName(chunk.Model),
				fileName:    chunk.FileName,
				objectKey:   rawUploadChunkObjectKey(settings, chunk),
				s3Key:       chunk.S3Key,
				archivePath: chunk.ArchivePath,
				size:        chunk.Size,
				archiveSize: chunk.ArchiveSize,
				records:     chunk.Records,
				status:      chunk.Status,
			})
		}
	}
	rawUploadStore.Unlock()

	input.s3Source, input.s3Objects = collectRawAnalyticsS3(ctx, refresh)
	input.archiveSource, input.archiveEntries = collectRawAnalyticsArchive(ctx, refresh)
	input.archiveHistory = collectRawAnalyticsHistory()
	return input
}

func collectRawAnalyticsS3(ctx context.Context, refresh bool) (rawAnalyticsSourceInfo, []rawAnalyticsS3Object) {
	settings := loadRawUploadSettings()
	view := rawUploadSettingsView(settings)
	source := rawAnalyticsSourceInfo{Configured: view.Configured}
	if !view.Configured {
		return source, nil
	}
	if validateErr := ValidateRawUploadSettings(settings); validateErr != nil {
		source.Configured = false
		source.Reachable = false
		source.Error = validateErr.Error()
		return source, nil
	}
	rootPrefix := normalizeRawS3RootPrefix(settings.Prefix)
	objects, _, err := rawAnalyticsListS3(ctx, settings, rootPrefix, refresh)
	if err != nil {
		source.Reachable = false
		source.Error = redactRawS3Error(settings, err)
		return source, nil
	}
	source.Reachable = true
	result := make([]rawAnalyticsS3Object, 0, len(objects))
	for _, obj := range objects {
		if strings.HasSuffix(obj.Key, "/") {
			// Skip S3 directory markers; only real objects are inventoried.
			continue
		}
		relative := strings.TrimPrefix(obj.Key, rootPrefix)
		result = append(result, rawAnalyticsS3Object{
			key:          relative,
			fullKey:      obj.Key,
			size:         obj.Size,
			lastModified: obj.LastModified,
		})
	}
	return source, result
}

func collectRawAnalyticsArchive(ctx context.Context, refresh bool) (rawAnalyticsSourceInfo, []rawAnalyticsArchiveEntry) {
	inventory := rawAnalyticsListArchive(ctx, refresh)
	source := rawAnalyticsSourceInfo{
		Configured: inventory.Configured,
		Reachable:  inventory.Reachable,
		Error:      inventory.Error,
	}
	if inventory.Reachable {
		source.DiskTotal = inventory.DiskTotalBytes
		source.DiskUsed = inventory.DiskUsedBytes
		source.DiskFree = inventory.DiskFreeBytes
	}
	if !inventory.Reachable {
		return source, nil
	}
	result := make([]rawAnalyticsArchiveEntry, 0, len(inventory.Entries))
	for _, entry := range inventory.Entries {
		result = append(result, rawAnalyticsArchiveEntry{
			path:     entry.path,
			name:     entry.name,
			size:     entry.size,
			modified: entry.modified,
		})
	}
	return source, result
}

func collectRawAnalyticsHistory() []rawAnalyticsHistoryRecord {
	history := loadRawArchiveHistory()
	result := make([]rawAnalyticsHistoryRecord, 0, len(history))
	for _, record := range history {
		result = append(result, rawAnalyticsHistoryRecord{
			fileName:    record.FileName,
			remotePath:  record.RemotePath,
			s3URI:       record.S3URI,
			size:        record.Size,
			archiveSize: record.ArchiveSize,
			records:     record.Records,
		})
	}
	return result
}

// aggregateRawAnalytics is the pure, side-effect-free aggregation over the
// injected input.
func aggregateRawAnalytics(input rawAnalyticsInput) RawAnalyticsResponse {
	chunkByID := make(map[string]*rawAnalyticsChunkInput, len(input.chunks))
	chunkByS3Key := make(map[string]*rawAnalyticsChunkInput)
	chunkByObjectKey := make(map[string]*rawAnalyticsChunkInput)
	chunkByArchivePath := make(map[string]*rawAnalyticsChunkInput)
	chunkByCoord := make(map[string]*rawAnalyticsChunkInput)
	chunkByNameSize := make(map[string]*rawAnalyticsChunkInput)
	knownModels := make(map[string]struct{})

	for index := range input.chunks {
		chunk := &input.chunks[index]
		chunkByID[chunk.id] = chunk
		if chunk.s3Key != "" {
			chunkByS3Key[chunk.s3Key] = chunk
		}
		if chunk.objectKey != "" {
			chunkByObjectKey[chunk.objectKey] = chunk
		}
		if chunk.archivePath != "" {
			chunkByArchivePath[chunk.archivePath] = chunk
		}
		coordKey := chunk.date + "\x00" + rawUploadSafeSegment(chunk.model) + "\x00" + chunk.fileName
		chunkByCoord[coordKey] = chunk
		chunkByNameSize[chunk.fileName+"\x00"+sizeKey(chunk.size)] = chunk
		if chunk.archiveSize > 0 && chunk.archiveSize != chunk.size {
			chunkByNameSize[chunk.fileName+"\x00"+sizeKey(chunk.archiveSize)] = chunk
		}
		if chunk.model != "" {
			knownModels[chunk.model] = struct{}{}
		}
	}

	historyByRemotePath := make(map[string]*rawAnalyticsHistoryRecord, len(input.archiveHistory))
	historyByNameSize := make(map[string]*rawAnalyticsHistoryRecord)
	historyByName := make(map[string]*rawAnalyticsHistoryRecord)
	for index := range input.archiveHistory {
		record := &input.archiveHistory[index]
		if record.remotePath != "" {
			historyByRemotePath[record.remotePath] = record
		}
		historyByNameSize[record.fileName+"\x00"+sizeKey(historyRecordSize(*record))] = record
		historyByName[record.fileName] = record
	}

	byModel := make(map[string]*RawAnalyticsMetrics)
	byDay := make(map[string]*RawAnalyticsDay)

	modelMetrics := func(model string) *RawAnalyticsMetrics {
		metrics := byModel[model]
		if metrics == nil {
			metrics = &RawAnalyticsMetrics{}
			byModel[model] = metrics
		}
		return metrics
	}
	dayBucket := func(date string) *RawAnalyticsDay {
		day := byDay[date]
		if day == nil {
			day = &RawAnalyticsDay{Date: date}
			byDay[date] = day
		}
		return day
	}

	// Summaries: every local entry counts toward current; unmatched entries
	// (no indexed chunk, including legacy uploaded and unpacked) count toward
	// collected so chunk and summary records are never double counted.
	for _, summary := range input.summaries {
		if summary.model == "" {
			summary.model = "unknown"
		}
		knownModels[summary.model] = struct{}{}
		metrics := modelMetrics(summary.model)
		metrics.CurrentRecords++
		metrics.CurrentBytes += summary.size
		if summary.chunkID == "" || chunkByID[summary.chunkID] == nil {
			metrics.CollectedRecords++
			metrics.CollectedBytes += summary.size
			if summary.date != "" {
				day := dayBucket(summary.date)
				day.CollectedRecords++
				day.CollectedBytes += summary.size
			}
		}
		if summary.chunkID == "" && !summary.uploaded {
			metrics.UnexportedRecords++
			metrics.UnexportedBytes += summary.size
		}
	}

	// Chunks: all statuses (including deleted) contribute historical collected
	// totals; non-uploaded, non-deleted chunks are pending.
	for _, chunk := range input.chunks {
		model := chunk.model
		if model == "" {
			model = "unknown"
		}
		metrics := modelMetrics(model)
		metrics.CollectedRecords += int64(chunk.records)
		metrics.CollectedBytes += chunk.size
		if chunk.date != "" {
			day := dayBucket(chunk.date)
			day.CollectedRecords += int64(chunk.records)
			day.CollectedBytes += chunk.size
		}
		if chunk.status != RawUploadStatusUploaded && chunk.status != RawUploadStatusDeleted {
			metrics.PendingFiles++
			metrics.PendingBytes += chunk.size
			metrics.PendingRecords += int64(chunk.records)
		}
	}

	// S3 inventory: match against chunks by stored key, recomputed key, or
	// date/model/file name; fall back to archive history for known records.
	now := time.Now()
	for _, object := range input.s3Objects {
		if strings.HasSuffix(object.key, "/") {
			continue
		}
		parts := parseRawS3KeyParts(object.key, "", fallbackS3Date(object.lastModified, now))
		metrics := modelMetrics(parts.Model)
		metrics.S3Files++
		metrics.S3Bytes += object.size
		day := dayBucket(parts.Date)
		day.S3Files++
		day.S3Bytes += object.size

		matchedChunk := chunkByS3Key[object.fullKey]
		if matchedChunk == nil {
			matchedChunk = chunkByS3Key[object.key]
		}
		if matchedChunk == nil {
			matchedChunk = chunkByObjectKey[object.fullKey]
		}
		if matchedChunk == nil {
			matchedChunk = chunkByObjectKey[object.key]
		}
		if matchedChunk == nil {
			coordKey := parts.Date + "\x00" + parts.Model + "\x00" + parts.FileName
			matchedChunk = chunkByCoord[coordKey]
		}
		knownRecords := 0
		if matchedChunk != nil && matchedChunk.records > 0 {
			knownRecords = matchedChunk.records
		} else if record := matchHistoryByName(historyByNameSize, historyByName, parts.FileName, object.size); record != nil && record.records > 0 {
			knownRecords = record.records
		}
		if knownRecords > 0 {
			metrics.S3Records += int64(knownRecords)
		} else if strings.HasSuffix(parts.FileName, ".jsonl") {
			metrics.S3UnknownRecordFiles++
		}
	}

	// Archive inventory: match chunks by remote path or file name + size;
	// fall back to history; resolve model/date from the file name when unmatched.
	knownModelList := sortedKnownModels(knownModels)
	for _, entry := range input.archiveEntries {
		matchedChunk := chunkByArchivePath[entry.path]
		if matchedChunk == nil {
			matchedChunk = chunkByNameSize[entry.name+"\x00"+sizeKey(entry.size)]
		}
		record := historyByRemotePath[entry.path]
		if record == nil {
			record = matchHistoryByName(historyByNameSize, historyByName, entry.name, entry.size)
		}

		model := "unknown"
		date := ""
		knownRecords := 0
		if matchedChunk != nil {
			model = modelName(matchedChunk.model)
			date = matchedChunk.date
			if matchedChunk.records > 0 {
				knownRecords = matchedChunk.records
			}
		} else if record != nil && record.records > 0 {
			knownRecords = record.records
		}
		if matchedChunk == nil || matchedChunk.model == "" {
			resolvedModel, resolvedDate := parseRawArchiveFileName(entry.name, knownModelList)
			if matchedChunk == nil {
				model = resolvedModel
			}
			if date == "" {
				date = resolvedDate
			}
		}
		if date == "" {
			date = archiveEntryDate(entry)
		}

		metrics := modelMetrics(model)
		metrics.ArchiveFiles++
		metrics.ArchiveBytes += entry.size
		if date != "" {
			day := dayBucket(date)
			day.ArchiveFiles++
			day.ArchiveBytes += entry.size
		}
		if knownRecords > 0 {
			metrics.ArchiveRecords += int64(knownRecords)
		} else if strings.HasSuffix(entry.name, ".jsonl") {
			metrics.ArchiveUnknownRecordFiles++
		}
	}

	// Totals: sum every per-model metric; share is computed separately.
	var totals RawAnalyticsTotals
	for _, metrics := range byModel {
		addRawAnalyticsMetrics(&totals.RawAnalyticsMetrics, metrics)
	}
	if totals.CollectedBytes > 0 {
		totals.Share = 1
	}

	models := make([]RawModelAnalytics, 0, len(byModel))
	for model, metrics := range byModel {
		entry := RawModelAnalytics{Model: model, RawAnalyticsMetrics: *metrics}
		if totals.CollectedBytes > 0 {
			entry.Share = float64(metrics.CollectedBytes) / float64(totals.CollectedBytes)
		}
		models = append(models, entry)
	}
	sort.Slice(models, func(i, j int) bool {
		if models[i].CollectedBytes != models[j].CollectedBytes {
			return models[i].CollectedBytes > models[j].CollectedBytes
		}
		return models[i].Model < models[j].Model
	})

	timeline := make([]RawAnalyticsDay, 0, len(byDay))
	for _, day := range byDay {
		timeline = append(timeline, *day)
	}
	sort.Slice(timeline, func(i, j int) bool { return timeline[i].Date < timeline[j].Date })
	if len(timeline) > rawAnalyticsMaxTimelineDays {
		timeline = timeline[len(timeline)-rawAnalyticsMaxTimelineDays:]
	}

	return RawAnalyticsResponse{
		Models:   models,
		Totals:   totals,
		Timeline: timeline,
		Sources: RawAnalyticsSources{
			S3Configured:      input.s3Source.Configured,
			S3Reachable:       input.s3Source.Reachable,
			S3Error:           input.s3Source.Error,
			ArchiveConfigured: input.archiveSource.Configured,
			ArchiveReachable:  input.archiveSource.Reachable,
			ArchiveError:      input.archiveSource.Error,
		},
		ArchiveDiskTotalBytes: input.archiveSource.DiskTotal,
		ArchiveDiskUsedBytes:  input.archiveSource.DiskUsed,
		ArchiveDiskFreeBytes:  input.archiveSource.DiskFree,
		GeneratedAt:           time.Now().UTC().Format(time.RFC3339),
	}
}

func addRawAnalyticsMetrics(target, source *RawAnalyticsMetrics) {
	target.CollectedRecords += source.CollectedRecords
	target.CollectedBytes += source.CollectedBytes
	target.CurrentRecords += source.CurrentRecords
	target.CurrentBytes += source.CurrentBytes
	target.UnexportedRecords += source.UnexportedRecords
	target.UnexportedBytes += source.UnexportedBytes
	target.PendingFiles += source.PendingFiles
	target.PendingBytes += source.PendingBytes
	target.PendingRecords += source.PendingRecords
	target.S3Files += source.S3Files
	target.S3Bytes += source.S3Bytes
	target.S3Records += source.S3Records
	target.S3UnknownRecordFiles += source.S3UnknownRecordFiles
	target.ArchiveFiles += source.ArchiveFiles
	target.ArchiveBytes += source.ArchiveBytes
	target.ArchiveRecords += source.ArchiveRecords
	target.ArchiveUnknownRecordFiles += source.ArchiveUnknownRecordFiles
}

func rawUploadModelName(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return "unknown"
	}
	return value
}

func modelName(value string) string {
	if value = strings.TrimSpace(value); value == "" {
		return "unknown"
	}
	return value
}

func sizeKey(value int64) string {
	return strconv.FormatInt(value, 10)
}

func historyRecordSize(record rawAnalyticsHistoryRecord) int64 {
	if record.archiveSize > 0 {
		return record.archiveSize
	}
	return record.size
}

func matchHistoryByName(bySize map[string]*rawAnalyticsHistoryRecord, byName map[string]*rawAnalyticsHistoryRecord, fileName string, size int64) *rawAnalyticsHistoryRecord {
	if record := bySize[fileName+"\x00"+sizeKey(size)]; record != nil {
		return record
	}
	// Size may differ between chunk metadata and the archived copy; match by
	// file name alone when the size key misses.
	if record := byName[fileName]; record != nil {
		return record
	}
	return nil
}

func fallbackS3Date(lastModified time.Time, now time.Time) time.Time {
	if lastModified.IsZero() {
		return now
	}
	return lastModified
}

func archiveEntryDate(entry rawAnalyticsArchiveEntry) string {
	if !entry.modified.IsZero() {
		return entry.modified.In(beijingLocation).Format("2006-01-02")
	}
	return ""
}

// parseRawArchiveFileName extracts the model segment and date from an archived
// file name of the form `<modelSegment>-<YYYY-MM-DD>[-<stamp>].jsonl`. The
// model is resolved against the known model list, longest prefix first; an
// unknown file falls back to "unknown".
func parseRawArchiveFileName(fileName string, knownModels []string) (model, date string) {
	base := strings.TrimSuffix(filepath.Base(fileName), ".jsonl")
	if match := rawAnalyticsDateRe.FindStringSubmatch(base); match != nil {
		date = match[1]
		base = strings.Replace(base, "-"+date, "", 1)
	}
	base = rawAnalyticsStampRe.ReplaceAllString(base, "")
	base = strings.Trim(base, "- ")

	model = "unknown"
	for _, candidate := range knownModels {
		if base == candidate || strings.HasPrefix(base, candidate+"-") {
			model = candidate
			break
		}
	}
	return model, date
}

func sortedKnownModels(known map[string]struct{}) []string {
	models := make([]string, 0, len(known))
	for model := range known {
		if model == "" {
			continue
		}
		models = append(models, model)
	}
	sort.Slice(models, func(i, j int) bool {
		if len(models[i]) != len(models[j]) {
			return len(models[i]) > len(models[j])
		}
		return models[i] < models[j]
	})
	return models
}
