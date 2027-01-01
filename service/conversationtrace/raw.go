package conversationtrace

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/google/uuid"
)

const (
	rawDirEnv      = "CONVERSATION_RAW_DIR"
	rawIndexName   = "index.json"
	rawVersion     = 1
	rawMaxBodySize = 64 << 20

	// rawIndexFlushInterval is the background pending-summary merge cadence.
	rawIndexFlushInterval = time.Second
	// rawPendingFlushThreshold triggers an immediate index flush once the
	// pending summary set reaches this size.
	rawPendingFlushThreshold = 200
)

// RawRecord is one gateway-to-upstream call. Request and Response keep the
// original upstream fields; only site hosts and credentials are redacted.
type RawRecord struct {
	Version                 int                 `json:"version"`
	ID                      string              `json:"id"`
	RequestID               string              `json:"request_id,omitempty"`
	UpstreamRequestID       string              `json:"upstream_request_id,omitempty"`
	ResponseID              string              `json:"response_id,omitempty"`
	RequestStartedAt        time.Time           `json:"request_started_at"`
	CreatedAt               time.Time           `json:"created_at"`
	DurationMS              int64               `json:"duration_ms"`
	Protocol                string              `json:"protocol,omitempty"`
	UpstreamProtocol        string              `json:"upstream_protocol,omitempty"`
	Model                   string              `json:"model,omitempty"`
	UpstreamModel           string              `json:"upstream_model,omitempty"`
	ResponseModel           string              `json:"response_model,omitempty"`
	ChannelID               int                 `json:"channel_id,omitempty"`
	ChannelName             string              `json:"channel_name,omitempty"`
	ChannelType             int                 `json:"channel_type,omitempty"`
	RequestMethod           string              `json:"request_method,omitempty"`
	UpstreamURL             string              `json:"upstream_url,omitempty"`
	RequestHeaders          map[string][]string `json:"request_headers,omitempty"`
	ResponseHeaders         map[string][]string `json:"response_headers,omitempty"`
	RetryIndex              int                 `json:"retry_index,omitempty"`
	Stream                  bool                `json:"stream"`
	StatusCode              int                 `json:"status_code"`
	ContentType             string              `json:"content_type,omitempty"`
	RequestContentEncoding  string              `json:"request_content_encoding,omitempty"`
	ResponseContentEncoding string              `json:"response_content_encoding,omitempty"`
	SessionID               string              `json:"session_id,omitempty"`
	PromptCacheKey          string              `json:"prompt_cache_key,omitempty"`
	Usage                   json.RawMessage     `json:"usage,omitempty"`
	UsageEvents             []json.RawMessage   `json:"usage_events,omitempty"`
	Request                 json.RawMessage     `json:"request,omitempty"`
	Response                json.RawMessage     `json:"response,omitempty"`
	StreamEvents            []string            `json:"stream_events,omitempty"`
	RequestEncoding         string              `json:"request_encoding,omitempty"`
	ResponseEncoding        string              `json:"response_encoding,omitempty"`
	Truncated               bool                `json:"truncated,omitempty"`
	Error                   string              `json:"error,omitempty"`
}

type RawSummary struct {
	ID                string          `json:"id"`
	RequestID         string          `json:"request_id,omitempty"`
	UpstreamRequestID string          `json:"upstream_request_id,omitempty"`
	ResponseID        string          `json:"response_id,omitempty"`
	RequestStartedAt  time.Time       `json:"request_started_at"`
	CreatedAt         time.Time       `json:"created_at"`
	DurationMS        int64           `json:"duration_ms"`
	Username          string          `json:"username,omitempty"`
	Protocol          string          `json:"protocol,omitempty"`
	UpstreamProtocol  string          `json:"upstream_protocol,omitempty"`
	Model             string          `json:"model,omitempty"`
	UpstreamModel     string          `json:"upstream_model,omitempty"`
	ResponseModel     string          `json:"response_model,omitempty"`
	ChannelID         int             `json:"channel_id,omitempty"`
	ChannelName       string          `json:"channel_name,omitempty"`
	ChannelType       int             `json:"channel_type,omitempty"`
	RetryIndex        int             `json:"retry_index,omitempty"`
	Stream            bool            `json:"stream"`
	StatusCode        int             `json:"status_code"`
	Usage             json.RawMessage `json:"usage,omitempty"`
	InputTokens       int64           `json:"input_tokens,omitempty"`
	OutputTokens      int64           `json:"output_tokens,omitempty"`
	TotalTokens       int64           `json:"total_tokens,omitempty"`
	UsageReported     bool            `json:"usage_reported,omitempty"`
	SessionID         string          `json:"session_id,omitempty"`
	PromptCacheKey    string          `json:"prompt_cache_key,omitempty"`
	Size              int64           `json:"size"`
	Truncated         bool            `json:"truncated,omitempty"`
	Error             string          `json:"error,omitempty"`
	Reconciled        bool            `json:"reconciled,omitempty"`
	RepairFailed      bool            `json:"repair_failed,omitempty"`
	UploadChunk       string          `json:"upload_chunk,omitempty"`
	UploadedAt        *time.Time      `json:"uploaded_at,omitempty"`
	UploadFile        string          `json:"uploaded_file,omitempty"`
}

type RawQuery struct {
	Page        int
	PageSize    int
	Protocol    string
	Model       string
	ChannelName string
	StatusCode  int
}

type RawStats struct {
	Calls        int             `json:"calls"`
	Size         int64           `json:"size"`
	Success      int             `json:"success"`
	Failed       int             `json:"failed"`
	Streaming    int             `json:"streaming"`
	Truncated    int             `json:"truncated"`
	DurationMS   int64           `json:"duration_ms"`
	InputTokens  int64           `json:"input_tokens"`
	OutputTokens int64           `json:"output_tokens"`
	TotalTokens  int64           `json:"total_tokens"`
	UsageCalls   int             `json:"usage_calls"`
	ByModel      []RawModelStats `json:"by_model,omitempty"`
}

type RawModelStats struct {
	Model             string `json:"model"`
	Calls             int    `json:"calls"`
	Size              int64  `json:"size"`
	Success           int    `json:"success"`
	Failed            int    `json:"failed"`
	Streaming         int    `json:"streaming"`
	Truncated         int    `json:"truncated"`
	DurationMS        int64  `json:"duration_ms"`
	InputTokens       int64  `json:"input_tokens"`
	OutputTokens      int64  `json:"output_tokens"`
	TotalTokens       int64  `json:"total_tokens"`
	UsageCalls        int    `json:"usage_calls"`
	UploadedRecords   int    `json:"uploaded_records"`
	UploadedSize      int64  `json:"uploaded_size"`
	UnexportedRecords int    `json:"unexported_records"`
	UnexportedSize    int64  `json:"unexported_size"`
}

type rawStatsCounters struct {
	Calls        int
	Size         int64
	Success      int
	Failed       int
	Streaming    int
	Truncated    int
	DurationMS   int64
	InputTokens  int64
	OutputTokens int64
	TotalTokens  int64
	UsageCalls   int
}

func (counters *rawStatsCounters) add(item RawSummary) {
	counters.Calls++
	counters.Size += item.Size
	counters.DurationMS += item.DurationMS
	if item.Stream {
		counters.Streaming++
	}
	if item.Truncated {
		counters.Truncated++
	}
	if item.StatusCode >= 200 && item.StatusCode < 300 {
		counters.Success++
	} else if item.StatusCode >= 400 || item.Error != "" {
		counters.Failed++
	}
	input, output, total, reported := item.InputTokens, item.OutputTokens, item.TotalTokens, item.UsageReported
	if !reported && len(item.Usage) > 0 {
		input, output, total, reported = rawUsageTotals(item.Usage)
	}
	if reported {
		counters.UsageCalls++
	}
	counters.InputTokens += input
	counters.OutputTokens += output
	counters.TotalTokens += total
}

func (stats *RawStats) add(item RawSummary) {
	var counters rawStatsCounters
	counters.add(item)
	stats.Calls += counters.Calls
	stats.Size += counters.Size
	stats.Success += counters.Success
	stats.Failed += counters.Failed
	stats.Streaming += counters.Streaming
	stats.Truncated += counters.Truncated
	stats.DurationMS += counters.DurationMS
	stats.InputTokens += counters.InputTokens
	stats.OutputTokens += counters.OutputTokens
	stats.TotalTokens += counters.TotalTokens
	stats.UsageCalls += counters.UsageCalls
}

func (stats *RawModelStats) add(item RawSummary) {
	var counters rawStatsCounters
	counters.add(item)
	stats.Calls += counters.Calls
	stats.Size += counters.Size
	stats.Success += counters.Success
	stats.Failed += counters.Failed
	stats.Streaming += counters.Streaming
	stats.Truncated += counters.Truncated
	stats.DurationMS += counters.DurationMS
	stats.InputTokens += counters.InputTokens
	stats.OutputTokens += counters.OutputTokens
	stats.TotalTokens += counters.TotalTokens
	stats.UsageCalls += counters.UsageCalls
	if item.UploadedAt != nil {
		stats.UploadedRecords++
		stats.UploadedSize += item.Size
	} else if item.UploadChunk == "" {
		stats.UnexportedRecords++
		stats.UnexportedSize += item.Size
	}
}

func rawStatsModel(item RawSummary) string {
	if model := strings.TrimSpace(item.Model); model != "" {
		return model
	}
	if model := strings.TrimSpace(item.UpstreamModel); model != "" {
		return model
	}
	return "unknown"
}

func addRawModelStats(target map[string]*RawModelStats, item RawSummary) {
	model := rawStatsModel(item)
	stats := target[model]
	if stats == nil {
		stats = &RawModelStats{Model: model}
		target[model] = stats
	}
	stats.add(item)
}

func sortedRawModelStats(target map[string]*RawModelStats) []RawModelStats {
	if len(target) == 0 {
		return nil
	}
	result := make([]RawModelStats, 0, len(target))
	for _, stats := range target {
		result = append(result, *stats)
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].Size != result[j].Size {
			return result[i].Size > result[j].Size
		}
		if result[i].Calls != result[j].Calls {
			return result[i].Calls > result[j].Calls
		}
		return result[i].Model < result[j].Model
	})
	return result
}

func rawUsageTotals(raw json.RawMessage) (input, output, total int64, reported bool) {
	input, output, total, reported, _ = rawUsageCounts(raw)
	return input, output, total, reported
}

func rawUsageCounts(raw json.RawMessage) (input, output, total int64, reported, totalReported bool) {
	if len(raw) == 0 {
		return 0, 0, 0, false, false
	}
	var object map[string]json.RawMessage
	if common.UnmarshalNoCopy(raw, &object) != nil {
		return 0, 0, 0, false, false
	}
	values := make(map[string]int64, len(object))
	for key, child := range object {
		value, ok := rawInteger(child)
		if !ok {
			continue
		}
		normalized := strings.ToLower(strings.ReplaceAll(strings.ReplaceAll(key, "_", ""), "-", ""))
		values[normalized] = value
	}
	pick := func(keys ...string) (int64, bool) {
		for _, key := range keys {
			if value, ok := values[key]; ok {
				return value, true
			}
		}
		return 0, false
	}
	input, inputFound := pick("prompttokens", "inputtokens", "prompttokencount", "inputtokencount", "inputtokenstotal")
	output, outputFound := pick("completiontokens", "outputtokens", "candidatestokencount", "outputtokencount", "outputtokenstotal")
	total, totalFound := pick("totaltokens", "totaltokencount", "totaltokentotal")
	// Anthropic reports cache input tokens separately from input_tokens.
	if cache, ok := values["cachecreationinputtokens"]; ok {
		input += cache
		inputFound = true
	}
	if cache, ok := values["cachereadinputtokens"]; ok {
		input += cache
		inputFound = true
	}
	reported = inputFound || outputFound || totalFound
	if !totalFound && (inputFound || outputFound) {
		total = input + output
	}
	return input, output, total, reported, totalFound
}

func rawRecordUsageTotals(record *RawRecord) (input, output, total int64, reported bool) {
	if len(record.UsageEvents) == 0 {
		return rawUsageTotals(record.Usage)
	}
	totalReported := false
	for _, event := range record.UsageEvents {
		nextInput, nextOutput, nextTotal, ok, nextTotalReported := rawUsageCounts(event)
		if !ok {
			continue
		}
		reported = true
		input = max(input, nextInput)
		output = max(output, nextOutput)
		if nextTotalReported {
			totalReported = true
			total = max(total, nextTotal)
		}
	}
	if !reported {
		return rawUsageTotals(record.Usage)
	}
	if !totalReported && (input > 0 || output > 0) {
		total = input + output
	}
	return input, output, total, true
}

func rawInteger(raw json.RawMessage) (int64, bool) {
	if common.GetJsonType(raw) != "number" {
		return 0, false
	}
	value, err := strconv.ParseInt(strings.TrimSpace(string(raw)), 10, 64)
	return value, err == nil && value >= 0
}

type RawFilterOptions struct {
	Models    []string `json:"models"`
	Protocols []string `json:"protocols"`
	Channels  []string `json:"channels"`
}

var (
	rawReconcileMu sync.Mutex
	rawStore       = struct {
		*rawDataMutex
		loaded    bool
		indexPath string
		stamp     rawIndexStamp
		summaries map[string]RawSummary
		// mergedPendingIDs are the pending summary IDs overlaid during the
		// last loadRawIndexLocked call. A successful save persists the whole
		// summaries map, so exactly these pending entries can be cleared.
		mergedPendingIDs []string
	}{rawDataMutex: newRawDataMutex("raw-index.lock"), summaries: make(map[string]RawSummary)}
)

// rawCaptureJob is one finished capture waiting for background processing.
// It carries an immutable deep-copied snapshot; all heavy building happens
// on the worker.
type rawCaptureJob struct {
	snapshot *rawCaptureSnapshot
}

// rawAsync holds the unbounded in-process capture queue and the pending index
// summaries. The single worker is started with sync.Once on the first enqueue
// (or when legacy index compaction is requested).
//
// Lock ordering is fixed: rawStore.Lock() (which owns the cross-process flock)
// may be taken before rawAsync.mu, but rawAsync.mu is never held while waiting
// for rawStore.Lock(). Enqueue only takes rawAsync.mu and never the store lock.
type rawAsyncState struct {
	startOnce sync.Once
	stopOnce  sync.Once
	wg        sync.WaitGroup

	mu               sync.Mutex
	queue            []rawCaptureJob
	pending          map[string]RawSummary
	compactRequested bool
	stopCh           chan struct{}
	wake             chan struct{}
}

var rawAsync = rawAsyncState{
	pending: make(map[string]RawSummary),
	stopCh:  make(chan struct{}),
	wake:    make(chan struct{}, 1),
}

func (a *rawAsyncState) setCompactRequested(needed bool) {
	a.mu.Lock()
	a.compactRequested = needed
	a.mu.Unlock()
}

func enqueueRawCaptureJob(job rawCaptureJob) {
	rawAsync.mu.Lock()
	rawAsync.queue = append(rawAsync.queue, job)
	rawAsync.mu.Unlock()
	startRawCaptureWorker()
	signalRawCaptureWorker()
}

func startRawCaptureWorker() {
	rawAsync.startOnce.Do(func() {
		rawAsync.wg.Add(1)
		go func() {
			defer rawAsync.wg.Done()
			rawCaptureWorkerLoop()
		}()
	})
}

func signalRawCaptureWorker() {
	rawAsync.mu.Lock()
	wake := rawAsync.wake
	rawAsync.mu.Unlock()
	select {
	case wake <- struct{}{}:
	default:
	}
}

// requestRawIndexCompaction marks the index for a one-shot rewrite and wakes
// the worker even when no capture has been enqueued yet.
func requestRawIndexCompaction() {
	rawAsync.mu.Lock()
	rawAsync.compactRequested = true
	wake := rawAsync.wake
	rawAsync.mu.Unlock()
	startRawCaptureWorker()
	select {
	case wake <- struct{}{}:
	default:
	}
}

func rawCaptureWorkerLoop() {
	ticker := time.NewTicker(rawIndexFlushInterval)
	defer ticker.Stop()
	for {
		// Wakeups only drain newly enqueued work. Index writes stay batched:
		// the ticker flushes on a fixed cadence and the drain path flushes
		// immediately once the pending set reaches the threshold.
		rawDrainCaptureQueue()
		select {
		case <-rawAsync.stopCh:
			return
		case <-rawAsync.wake:
		case <-ticker.C:
			rawFlushPendingIndex()
		}
	}
}

// rawDrainCaptureQueue builds and persists queued records in order. A write
// failure keeps the job at the head of the queue and retries on the next
// wake/tick; a deterministic build failure drops the job to avoid blocking
// the queue head forever.
func rawDrainCaptureQueue() {
	for {
		rawAsync.mu.Lock()
		if len(rawAsync.queue) == 0 {
			rawAsync.mu.Unlock()
			return
		}
		job := rawAsync.queue[0]
		rawAsync.queue = rawAsync.queue[1:]
		rawAsync.mu.Unlock()

		record, username, buildErr := buildRawRecordFromSnapshot(job.snapshot)
		if buildErr != nil {
			common.SysError(common.LogText("failed to build raw gateway record: %v", buildErr))
			continue
		}
		if err := rawPersistPreparedRecord(record, username); err != nil {
			common.SysError(common.LogText("failed to save raw gateway record %s: %v", record.ID, err))
			rawAsync.mu.Lock()
			rawAsync.queue = append([]rawCaptureJob{job}, rawAsync.queue...)
			rawAsync.mu.Unlock()
			return
		}

		rawAsync.mu.Lock()
		thresholdReached := len(rawAsync.pending) >= rawPendingFlushThreshold
		rawAsync.mu.Unlock()
		if thresholdReached {
			rawFlushPendingIndex()
		}
	}
}

// rawPersistPreparedRecord writes the record file and stages its summary in
// the pending set. It is shared by the worker and deterministic tests.
func rawPersistPreparedRecord(record *RawRecord, username string) error {
	size, err := persistRawRecordFile(record)
	if err != nil {
		return err
	}
	summary := rawSummaryFromRecord(record, size)
	summary.Username = username
	rawAsync.mu.Lock()
	rawAsync.pending[record.ID] = summary
	rawAsync.mu.Unlock()
	return nil
}

// rawFlushPendingIndex merges pending summaries into the locked index,
// prunes and rewrites it once. The disk stamp is always rechecked inside the
// lock so a reload picks up writes from other slot processes. Pending entries
// are cleared only after a successful save; failures keep them for retry.
func rawFlushPendingIndex() {
	rawAsync.mu.Lock()
	if len(rawAsync.pending) == 0 && !rawAsync.compactRequested {
		rawAsync.mu.Unlock()
		return
	}
	rawAsync.mu.Unlock()

	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		common.SysError(common.LogText("failed to load raw index before flush: %v", err))
		return
	}
	if err := pruneRawLocked(time.Now().UTC()); err != nil {
		common.SysError(common.LogText("failed to prune raw index before flush: %v", err))
		return
	}
	if err := saveRawIndexLocked(); err != nil {
		common.SysError(common.LogText("failed to flush raw index: %v", err))
	}
}

func RawDirectory() string {
	if value := strings.TrimSpace(os.Getenv(rawDirEnv)); value != "" {
		return value
	}
	return "/data/conversation-rawdata"
}

func ensureRawDir() error {
	return os.MkdirAll(RawDirectory(), 0o700)
}

func loadRawIndexLocked() error {
	path := filepath.Join(RawDirectory(), rawIndexName)
	stamp, err := readRawIndexStamp(path)
	if err != nil {
		return err
	}
	// The stamp is always rechecked: another slot process may have rewritten
	// the index while this process held only pending summaries in memory.
	if rawStore.loaded && rawStore.indexPath == path && rawStore.stamp.matches(stamp) {
		rawMergePendingLocked()
		return nil
	}
	if !stamp.exists {
		rawStore.summaries = make(map[string]RawSummary)
		rawStore.loaded = true
		rawStore.indexPath = path
		rawStore.stamp = stamp
		rawAsync.setCompactRequested(false)
		rawMergePendingLocked()
		return nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var summaries map[string]RawSummary
	if err := common.Unmarshal(data, &summaries); err != nil {
		return err
	}
	next := make(map[string]RawSummary, len(summaries))
	needsCompact := false
	for id, summary := range summaries {
		if !validTraceID(id) || id != summary.ID {
			continue
		}
		if len(summary.Usage) > 0 {
			// Derive token counters from legacy usage before compacting, so
			// old usage_reported:false entries never lose their statistics.
			if !summary.UsageReported {
				summary.InputTokens, summary.OutputTokens, summary.TotalTokens, summary.UsageReported = rawUsageTotals(summary.Usage)
			}
			// Usage payloads can be hundreds of KiB per record (provider
			// attribution breakdowns). Keep only top-level scalar counters in
			// the shared index; full usage stays in the per-record JSON file.
			original := len(summary.Usage)
			summary.Usage = compactRawUsage(summary.Usage)
			if len(summary.Usage) != original {
				needsCompact = true
			}
		}
		next[id] = summary
	}
	rawStore.summaries = next
	rawStore.loaded = true
	rawStore.indexPath = path
	rawStore.stamp = stamp
	rawAsync.setCompactRequested(needsCompact)
	if needsCompact {
		// The background worker performs one load->prune->save rewrite to
		// persist the compacted index; read paths never write it inline.
		requestRawIndexCompaction()
	}
	rawMergePendingLocked()
	return nil
}

// rawMergePendingLocked overlays summaries waiting for a batched flush on
// top of the loaded disk index. The caller must hold rawStore.Lock(); the
// fixed lock order allows taking rawAsync.mu here.
func rawMergePendingLocked() {
	rawAsync.mu.Lock()
	defer rawAsync.mu.Unlock()
	merged := make([]string, 0, len(rawAsync.pending))
	for id, summary := range rawAsync.pending {
		rawStore.summaries[id] = summary
		merged = append(merged, id)
	}
	rawStore.mergedPendingIDs = merged
}

// normalizeRawSummariesForSaveLocked is a defensive backstop for every save
// path (async flush, synchronous store, upload marking, deletion,
// reconciliation, pruning): derive missing token counters and compact any
// oversized usage before marshalling so large usage can never be written back
// to index.json. The caller must hold rawStore.Lock().
func normalizeRawSummariesForSaveLocked() {
	for id, summary := range rawStore.summaries {
		if len(summary.Usage) > 0 {
			if !summary.UsageReported {
				summary.InputTokens, summary.OutputTokens, summary.TotalTokens, summary.UsageReported = rawUsageTotals(summary.Usage)
			}
			summary.Usage = compactRawUsage(summary.Usage)
		}
		rawStore.summaries[id] = summary
	}
}

func saveRawIndexLocked() error {
	normalizeRawSummariesForSaveLocked()
	path := filepath.Join(RawDirectory(), rawIndexName)
	data, err := common.Marshal(rawStore.summaries)
	if err != nil {
		return err
	}
	if err := writeAtomic(path, data, 0o600); err != nil {
		return err
	}
	stamp, err := readRawIndexStamp(path)
	if err != nil {
		return err
	}
	rawStore.indexPath = path
	rawStore.stamp = stamp
	rawStore.loaded = true

	// The whole summaries map was just persisted, so every pending entry
	// merged by the preceding load is now on disk. Entries enqueued after
	// that load are absent from mergedPendingIDs and survive for the next
	// flush. The full rewrite also satisfies any compaction request because
	// all in-memory summaries were normalized before marshalling.
	rawAsync.mu.Lock()
	for _, id := range rawStore.mergedPendingIDs {
		delete(rawAsync.pending, id)
	}
	rawStore.mergedPendingIDs = nil
	rawAsync.compactRequested = false
	rawAsync.mu.Unlock()
	return nil
}

func compactRawUsage(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 || len(raw) > 2048 {
		return nil
	}
	var fields map[string]json.RawMessage
	if err := common.Unmarshal(raw, &fields); err != nil {
		return nil
	}
	compact := make(map[string]any, len(fields))
	for key, value := range fields {
		var scalar any
		if err := common.Unmarshal(value, &scalar); err != nil {
			continue
		}
		switch typed := scalar.(type) {
		case float64, bool:
			compact[key] = typed
		case string:
			if len(typed) > 128 {
				typed = typed[:128]
			}
			compact[key] = typed
		}
	}
	if len(compact) == 0 {
		return nil
	}
	data, err := common.Marshal(compact)
	if err != nil || len(data) > 2048 {
		return nil
	}
	return json.RawMessage(data)
}

func rawSummaryFromRecord(record *RawRecord, size int64) RawSummary {
	inputTokens, outputTokens, totalTokens, usageReported := rawRecordUsageTotals(record)
	return RawSummary{
		ID: record.ID, RequestID: record.RequestID, UpstreamRequestID: record.UpstreamRequestID, ResponseID: record.ResponseID,
		RequestStartedAt: record.RequestStartedAt, CreatedAt: record.CreatedAt, DurationMS: record.DurationMS,
		Protocol: record.Protocol, UpstreamProtocol: record.UpstreamProtocol,
		Model: record.Model, UpstreamModel: record.UpstreamModel, ResponseModel: record.ResponseModel,
		ChannelID: record.ChannelID, ChannelName: record.ChannelName, ChannelType: record.ChannelType,
		RetryIndex: record.RetryIndex,
		Stream:     record.Stream, StatusCode: record.StatusCode, Usage: compactRawUsage(record.Usage),
		InputTokens: inputTokens, OutputTokens: outputTokens, TotalTokens: totalTokens, UsageReported: usageReported,
		SessionID: record.SessionID, PromptCacheKey: record.PromptCacheKey,
		Size: size, Truncated: record.Truncated, Error: record.Error, Reconciled: true,
	}
}

func persistRawRecordFile(record *RawRecord) (int64, error) {
	payload, err := common.Marshal(record)
	if err != nil {
		return 0, err
	}
	if err := ensureRawDir(); err != nil {
		return 0, err
	}
	if err := writeAtomic(filepath.Join(RawDirectory(), record.ID+".json"), payload, 0o600); err != nil {
		return 0, err
	}
	return int64(len(payload)), nil
}

// storeRawRecord persists a record and its index entry synchronously. It is
// used by direct callers and tests that rely on immediate visibility; the
// capture request path uses the asynchronous worker instead. The locked load
// reloads the latest disk index and merges pending summaries, and the save
// clears the pending entries it persisted, so the two paths never overwrite
// each other.
func storeRawRecord(record *RawRecord, listUsername string) error {
	if record == nil || !validTraceID(record.ID) {
		return errors.New("invalid raw record")
	}
	size, err := persistRawRecordFile(record)
	if err != nil {
		return err
	}
	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		return err
	}
	summary := rawSummaryFromRecord(record, size)
	summary.Username = listUsername
	rawStore.summaries[record.ID] = summary
	if err := pruneRawLocked(time.Now().UTC()); err != nil {
		return err
	}
	return saveRawIndexLocked()
}

func pruneRawLocked(now time.Time) error {
	settings := GetSettings()
	cutoff := now.AddDate(0, 0, -settings.RetentionDays)
	items := make([]RawSummary, 0, len(rawStore.summaries))
	var totalBytes int64
	for _, summary := range rawStore.summaries {
		items = append(items, summary)
		totalBytes += summary.Size
	}
	sort.Slice(items, func(i, j int) bool { return items[i].CreatedAt.Before(items[j].CreatedAt) })
	maxBytes := int64(settings.MaxSizeMB) << 20
	for _, item := range items {
		if item.CreatedAt.After(cutoff) && totalBytes <= maxBytes {
			continue
		}
		if err := os.Remove(filepath.Join(RawDirectory(), item.ID+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		delete(rawStore.summaries, item.ID)
		totalBytes -= item.Size
	}
	return nil
}

func rawMatchesQuery(item RawSummary, q RawQuery) bool {
	return (q.Protocol == "" || item.Protocol == q.Protocol) &&
		(q.Model == "" || item.Model == q.Model) &&
		(q.ChannelName == "" || item.ChannelName == q.ChannelName) &&
		(q.StatusCode == 0 || item.StatusCode == q.StatusCode)
}

func RawIDs(q RawQuery) ([]string, error) {
	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return nil, err
	}
	ids := make([]string, 0)
	for id, item := range rawStore.summaries {
		if rawMatchesQuery(item, q) {
			ids = append(ids, id)
		}
	}
	rawStore.Unlock()
	sort.Strings(ids)
	return ids, nil
}

func ListRaw(q RawQuery) ([]RawSummary, int, error) {
	items, total, _, _, err := ListRawWithStats(q)
	return items, total, err
}

func ListRawWithStats(q RawQuery) ([]RawSummary, int, RawStats, RawStats, error) {
	var allStats, filteredStats RawStats
	allByModel := make(map[string]*RawModelStats)
	filteredByModel := make(map[string]*RawModelStats)
	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return nil, 0, allStats, filteredStats, err
	}
	items := make([]RawSummary, 0, len(rawStore.summaries))
	for _, item := range rawStore.summaries {
		allStats.add(item)
		addRawModelStats(allByModel, item)
		if !rawMatchesQuery(item, q) {
			continue
		}
		filteredStats.add(item)
		addRawModelStats(filteredByModel, item)
		items = append(items, item)
	}
	rawStore.Unlock()
	allStats.ByModel = sortedRawModelStats(allByModel)
	filteredStats.ByModel = sortedRawModelStats(filteredByModel)
	sort.Slice(items, func(i, j int) bool {
		if items[i].CreatedAt.Equal(items[j].CreatedAt) {
			return items[i].ID < items[j].ID
		}
		return items[i].CreatedAt.After(items[j].CreatedAt)
	})
	total := len(items)
	page := max(q.Page, 1)
	pageSize := q.PageSize
	if pageSize <= 0 || pageSize > MaxPageSize {
		pageSize = DefaultPageSize
	}
	if total == 0 || page-1 > (total-1)/pageSize {
		return []RawSummary{}, total, allStats, filteredStats, nil
	}
	start := (page - 1) * pageSize
	pageItems := items[start:min(start+pageSize, len(items))]
	return pageItems, total, allStats, filteredStats, nil
}

func RawFilters() (RawFilterOptions, error) {
	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return RawFilterOptions{}, err
	}
	models := make(map[string]struct{})
	protocols := make(map[string]struct{})
	channels := make(map[string]struct{})
	for _, item := range rawStore.summaries {
		if value := strings.TrimSpace(item.Model); value != "" {
			models[value] = struct{}{}
		}
		if value := strings.TrimSpace(item.Protocol); value != "" {
			protocols[value] = struct{}{}
		}
		if value := strings.TrimSpace(item.ChannelName); value != "" {
			channels[value] = struct{}{}
		}
	}
	rawStore.Unlock()
	return RawFilterOptions{
		Models: sortedSetValues(models), Protocols: sortedSetValues(protocols), Channels: sortedSetValues(channels),
	}, nil
}

func sortedSetValues(values map[string]struct{}) []string {
	delete(values, "")
	result := make([]string, 0, len(values))
	for value := range values {
		result = append(result, value)
	}
	sort.Strings(result)
	return result
}

func GetRaw(id string) (*RawRecord, error) {
	if !validTraceID(id) {
		return nil, os.ErrNotExist
	}
	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return nil, err
	}
	if _, ok := rawStore.summaries[id]; !ok {
		rawStore.Unlock()
		return nil, os.ErrNotExist
	}
	rawStore.Unlock()
	file, err := os.Open(filepath.Join(RawDirectory(), id+".json"))
	if err != nil {
		return nil, err
	}
	defer file.Close()
	var record RawRecord
	if err := common.DecodeJsonBody(file, &record); err != nil {
		return nil, err
	}
	if record.ID != id {
		return nil, errors.New("raw record ID mismatch")
	}
	return &record, nil
}

type RawReconcileResult struct {
	Scanned   int `json:"scanned"`
	Updated   int `json:"updated"`
	Failed    int `json:"failed"`
	Skipped   int `json:"skipped"`
	Remaining int `json:"remaining"`
}

// ReconcileRaw checks every raw record and atomically rewrites legacy files
// with the current site/credential redaction and metadata privacy rules.
func ReconcileRaw(ctx context.Context, siteHosts []string) (RawReconcileResult, error) {
	rawReconcileMu.Lock()
	defer rawReconcileMu.Unlock()
	var result RawReconcileResult

	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return result, err
	}
	pending := make([]RawSummary, 0, len(rawStore.summaries))
	for _, summary := range rawStore.summaries {
		if !summary.Reconciled {
			pending = append(pending, summary)
		}
	}
	rawStore.Unlock()
	sort.Slice(pending, func(i, j int) bool {
		if pending[i].CreatedAt.Equal(pending[j].CreatedAt) {
			return pending[i].ID < pending[j].ID
		}
		return pending[i].CreatedAt.Before(pending[j].CreatedAt)
	})

	for _, snapshot := range pending {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		result.Scanned++
		if err := reconcileRawRecord(snapshot, siteHosts); err != nil {
			if errors.Is(err, os.ErrNotExist) {
				result.Skipped++
			} else {
				result.Failed++
			}
			continue
		}
		result.Updated++
	}

	rawStore.Lock()
	defer rawStore.Unlock()
	for _, summary := range rawStore.summaries {
		if !summary.Reconciled {
			result.Remaining++
		}
	}
	return result, nil
}

func reconcileRawRecord(snapshot RawSummary, siteHosts []string) error {
	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		return err
	}
	current, ok := rawStore.summaries[snapshot.ID]
	if !ok {
		return os.ErrNotExist
	}
	if current.Reconciled {
		return nil
	}
	if !current.CreatedAt.Equal(snapshot.CreatedAt) || current.Size != snapshot.Size {
		return errors.New("raw record changed during reconciliation")
	}
	path := filepath.Join(RawDirectory(), snapshot.ID+".json")
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() != snapshot.Size {
		return errors.New("raw record changed during reconciliation")
	}
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	var record RawRecord
	if err := common.DecodeJsonBody(file, &record); err != nil {
		_ = file.Close()
		return err
	}
	if record.ID != snapshot.ID {
		_ = file.Close()
		return errors.New("raw record ID mismatch")
	}
	legacyUsername := current.Username
	if legacyUsername == "" {
		if _, err := file.Seek(0, io.SeekStart); err != nil {
			_ = file.Close()
			return err
		}
		var legacyIdentity struct {
			Username string `json:"username"`
		}
		if err := common.DecodeJsonBody(file, &legacyIdentity); err != nil {
			_ = file.Close()
			return err
		}
		legacyUsername = strings.TrimSpace(legacyIdentity.Username)
	}
	if err := file.Close(); err != nil {
		return err
	}

	redactor := newRawRedactor(siteHosts, nil)
	if len(record.Request) > 0 {
		data, err := common.Marshal(redactor.value(record.Request))
		if err != nil {
			return err
		}
		record.Request = data
	}
	if len(record.Response) > 0 {
		data, err := common.Marshal(redactor.value(record.Response))
		if err != nil {
			return err
		}
		record.Response = data
	}
	if len(record.Usage) > 0 {
		data, err := common.Marshal(redactor.value(record.Usage))
		if err != nil {
			return err
		}
		record.Usage = data
	}
	for i, usage := range record.UsageEvents {
		data, err := common.Marshal(redactor.value(usage))
		if err != nil {
			return err
		}
		record.UsageEvents[i] = data
	}
	for i, event := range record.StreamEvents {
		record.StreamEvents[i] = redactor.text(event)
	}
	record.RequestID = redactor.text(record.RequestID)
	record.UpstreamRequestID = redactor.text(record.UpstreamRequestID)
	record.ResponseID = redactor.text(record.ResponseID)
	record.Protocol = redactor.text(record.Protocol)
	record.UpstreamProtocol = redactor.text(record.UpstreamProtocol)
	record.Model = redactor.text(record.Model)
	record.UpstreamModel = redactor.text(record.UpstreamModel)
	record.ResponseModel = redactor.text(record.ResponseModel)
	record.ChannelName = redactor.text(record.ChannelName)
	record.UpstreamURL = sanitizeRawURL(record.UpstreamURL, redactor)
	record.RequestHeaders = sanitizeRawHeaders(record.RequestHeaders, redactor)
	record.ResponseHeaders = sanitizeRawHeaders(record.ResponseHeaders, redactor)
	record.ContentType = redactor.text(record.ContentType)
	record.SessionID = redactor.text(record.SessionID)
	record.PromptCacheKey = redactor.text(record.PromptCacheKey)
	record.Error = redactor.text(record.Error)

	payload, err := common.Marshal(&record)
	if err != nil {
		return err
	}
	if err := writeAtomic(path, payload, 0o600); err != nil {
		return err
	}
	current = rawSummaryFromRecord(&record, int64(len(payload)))
	current.Username = legacyUsername
	current.UploadChunk = snapshot.UploadChunk
	current.UploadedAt = snapshot.UploadedAt
	current.UploadFile = snapshot.UploadFile
	current.Reconciled = true
	rawStore.summaries[record.ID] = current
	return saveRawIndexLocked()
}

func DeleteRaw(ids []string) (deleted, failed []string, err error) {
	ids, err = ValidateBatch(ids)
	if err != nil {
		return nil, nil, err
	}
	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		return nil, nil, err
	}
	return deleteRawIDsLocked(ids)
}

func DeleteRawQuery(q RawQuery) (deleted, failed []string, err error) {
	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		return nil, nil, err
	}
	ids := make([]string, 0)
	for id, item := range rawStore.summaries {
		if rawMatchesQuery(item, q) {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	return deleteRawIDsLocked(ids)
}

func deleteRawIDsLocked(ids []string) (deleted, failed []string, err error) {
	deleted, failed = []string{}, []string{}
	changed := false
	for _, id := range ids {
		if err := os.Remove(filepath.Join(RawDirectory(), id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
			failed = append(failed, id)
			continue
		}
		if _, ok := rawStore.summaries[id]; ok {
			changed = true
		}
		delete(rawStore.summaries, id)
		deleted = append(deleted, id)
	}
	if changed {
		err = saveRawIndexLocked()
	}
	return deleted, failed, err
}

func WriteRawZIP(w io.Writer, ids []string) error {
	ids, err := ValidateBatch(ids)
	if err != nil {
		return err
	}
	return writeRawZIPIDs(w, ids)
}

func WriteRawZIPQuery(w io.Writer, q RawQuery) error {
	ids, err := RawIDs(q)
	if err != nil {
		return err
	}
	return writeRawZIPIDs(w, ids)
}

func writeRawZIPIDs(w io.Writer, ids []string) error {
	archive := zip.NewWriter(w)
	for _, id := range ids {
		record, err := GetRaw(id)
		if err != nil {
			return err
		}
		data, err := common.Marshal(record)
		if err != nil {
			return err
		}
		entry, err := archive.Create("rawdata-" + id + ".json")
		if err != nil {
			return err
		}
		if _, err := entry.Write(data); err != nil {
			return err
		}
	}
	return archive.Close()
}

func newRawRecordID() string {
	return uuid.NewString()
}
