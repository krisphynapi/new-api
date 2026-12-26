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
	SessionID         string          `json:"session_id,omitempty"`
	PromptCacheKey    string          `json:"prompt_cache_key,omitempty"`
	Size              int64           `json:"size"`
	Truncated         bool            `json:"truncated,omitempty"`
	Error             string          `json:"error,omitempty"`
	Reconciled        bool            `json:"reconciled,omitempty"`
	RepairFailed      bool            `json:"repair_failed,omitempty"`
}

type RawQuery struct {
	Page        int
	PageSize    int
	Protocol    string
	Model       string
	ChannelName string
	StatusCode  int
}

type RawFilterOptions struct {
	Models    []string `json:"models"`
	Protocols []string `json:"protocols"`
	Channels  []string `json:"channels"`
}

var (
	rawReconcileMu sync.Mutex
	rawStore       = struct {
		sync.Mutex
		loaded    bool
		summaries map[string]RawSummary
	}{summaries: make(map[string]RawSummary)}
)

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
	if rawStore.loaded {
		return nil
	}
	data, err := os.ReadFile(filepath.Join(RawDirectory(), rawIndexName))
	if errors.Is(err, os.ErrNotExist) {
		rawStore.loaded = true
		return nil
	}
	if err != nil {
		return err
	}
	var summaries map[string]RawSummary
	if err := common.Unmarshal(data, &summaries); err != nil {
		return err
	}
	for id, summary := range summaries {
		if validTraceID(id) && id == summary.ID {
			rawStore.summaries[id] = summary
		}
	}
	rawStore.loaded = true
	return nil
}

func saveRawIndexLocked() error {
	data, err := common.Marshal(rawStore.summaries)
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(RawDirectory(), rawIndexName), data, 0o600)
}

func rawSummaryFromRecord(record *RawRecord, size int64) RawSummary {
	return RawSummary{
		ID: record.ID, RequestID: record.RequestID, UpstreamRequestID: record.UpstreamRequestID, ResponseID: record.ResponseID,
		RequestStartedAt: record.RequestStartedAt, CreatedAt: record.CreatedAt, DurationMS: record.DurationMS,
		Protocol: record.Protocol, UpstreamProtocol: record.UpstreamProtocol,
		Model: record.Model, UpstreamModel: record.UpstreamModel, ResponseModel: record.ResponseModel,
		ChannelID: record.ChannelID, ChannelName: record.ChannelName, ChannelType: record.ChannelType,
		RetryIndex: record.RetryIndex,
		Stream:     record.Stream, StatusCode: record.StatusCode, Usage: append(json.RawMessage(nil), record.Usage...),
		SessionID: record.SessionID, PromptCacheKey: record.PromptCacheKey,
		Size: size, Truncated: record.Truncated, Error: record.Error, Reconciled: true,
	}
}

func storeRawRecord(record *RawRecord, listUsername string) error {
	if record == nil || !validTraceID(record.ID) {
		return errors.New("invalid raw record")
	}
	if err := ensureRawDir(); err != nil {
		return err
	}
	payload, err := common.Marshal(record)
	if err != nil {
		return err
	}
	if err := writeAtomic(filepath.Join(RawDirectory(), record.ID+".json"), payload, 0o600); err != nil {
		return err
	}
	rawStore.Lock()
	defer rawStore.Unlock()
	if err := loadRawIndexLocked(); err != nil {
		return err
	}
	summary := rawSummaryFromRecord(record, int64(len(payload)))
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

func ListRaw(q RawQuery) ([]RawSummary, int, error) {
	rawStore.Lock()
	if err := loadRawIndexLocked(); err != nil {
		rawStore.Unlock()
		return nil, 0, err
	}
	items := make([]RawSummary, 0, len(rawStore.summaries))
	for _, item := range rawStore.summaries {
		if q.Protocol != "" && item.Protocol != q.Protocol ||
			q.Model != "" && item.Model != q.Model ||
			q.ChannelName != "" && item.ChannelName != q.ChannelName ||
			q.StatusCode > 0 && item.StatusCode != q.StatusCode {
			continue
		}
		items = append(items, item)
	}
	rawStore.Unlock()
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
		return []RawSummary{}, total, nil
	}
	start := (page - 1) * pageSize
	return items[start:min(start+pageSize, len(items))], total, nil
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
