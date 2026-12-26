package conversationtrace

import (
	"archive/zip"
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
	Version           int                 `json:"version"`
	ID                string              `json:"id"`
	RequestID         string              `json:"request_id,omitempty"`
	UpstreamRequestID string              `json:"upstream_request_id,omitempty"`
	ResponseID        string              `json:"response_id,omitempty"`
	RequestStartedAt  time.Time           `json:"request_started_at"`
	CreatedAt         time.Time           `json:"created_at"`
	DurationMS        int64               `json:"duration_ms"`
	UserID            int                 `json:"user_id,omitempty"`
	Username          string              `json:"username,omitempty"`
	Group             string              `json:"group,omitempty"`
	Protocol          string              `json:"protocol,omitempty"`
	UpstreamProtocol  string              `json:"upstream_protocol,omitempty"`
	Model             string              `json:"model,omitempty"`
	UpstreamModel     string              `json:"upstream_model,omitempty"`
	ResponseModel     string              `json:"response_model,omitempty"`
	ChannelID         int                 `json:"channel_id,omitempty"`
	ChannelName       string              `json:"channel_name,omitempty"`
	ChannelType       int                 `json:"channel_type,omitempty"`
	RetryIndex        int                 `json:"retry_index,omitempty"`
	Stream            bool                `json:"stream"`
	StatusCode        int                 `json:"status_code"`
	ContentType       string              `json:"content_type,omitempty"`
	SessionID         string              `json:"session_id,omitempty"`
	PromptCacheKey    string              `json:"prompt_cache_key,omitempty"`
	Usage             json.RawMessage     `json:"usage,omitempty"`
	UsageEvents       []json.RawMessage   `json:"usage_events,omitempty"`
	RequestMethod     string              `json:"request_method,omitempty"`
	UpstreamURL       string              `json:"upstream_url,omitempty"`
	RequestHeaders    map[string][]string `json:"request_headers,omitempty"`
	ResponseHeaders   map[string][]string `json:"response_headers,omitempty"`
	Request           any                 `json:"request,omitempty"`
	Response          any                 `json:"response,omitempty"`
	StreamEvents      []string            `json:"stream_events,omitempty"`
	RequestEncoding   string              `json:"request_encoding,omitempty"`
	ResponseEncoding  string              `json:"response_encoding,omitempty"`
	Truncated         bool                `json:"truncated,omitempty"`
	Error             string              `json:"error,omitempty"`
}

type RawSummary struct {
	ID                string    `json:"id"`
	RequestID         string    `json:"request_id,omitempty"`
	UpstreamRequestID string    `json:"upstream_request_id,omitempty"`
	ResponseID        string    `json:"response_id,omitempty"`
	RequestStartedAt  time.Time `json:"request_started_at"`
	CreatedAt         time.Time `json:"created_at"`
	DurationMS        int64     `json:"duration_ms"`
	UserID            int       `json:"user_id,omitempty"`
	Username          string    `json:"username,omitempty"`
	Group             string    `json:"group,omitempty"`
	Protocol          string    `json:"protocol,omitempty"`
	UpstreamProtocol  string    `json:"upstream_protocol,omitempty"`
	Model             string    `json:"model,omitempty"`
	UpstreamModel     string    `json:"upstream_model,omitempty"`
	ResponseModel     string    `json:"response_model,omitempty"`
	ChannelID         int       `json:"channel_id,omitempty"`
	ChannelName       string    `json:"channel_name,omitempty"`
	ChannelType       int       `json:"channel_type,omitempty"`
	RetryIndex        int       `json:"retry_index,omitempty"`
	Stream            bool      `json:"stream"`
	StatusCode        int       `json:"status_code"`
	SessionID         string    `json:"session_id,omitempty"`
	PromptCacheKey    string    `json:"prompt_cache_key,omitempty"`
	Size              int64     `json:"size"`
	Truncated         bool      `json:"truncated,omitempty"`
	Error             string    `json:"error,omitempty"`
}

type RawQuery struct {
	Page       int
	PageSize   int
	UserID     int
	Group      string
	Protocol   string
	Model      string
	StatusCode int
}

type RawFilterOptions struct {
	Models    []string     `json:"models"`
	Groups    []string     `json:"groups"`
	Protocols []string     `json:"protocols"`
	Users     []UserOption `json:"users"`
}

var rawStore = struct {
	sync.Mutex
	loaded    bool
	summaries map[string]RawSummary
}{summaries: make(map[string]RawSummary)}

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
		UserID: record.UserID, Username: record.Username, Group: record.Group, Protocol: record.Protocol, UpstreamProtocol: record.UpstreamProtocol,
		Model: record.Model, UpstreamModel: record.UpstreamModel, ResponseModel: record.ResponseModel,
		ChannelID: record.ChannelID, ChannelName: record.ChannelName, ChannelType: record.ChannelType, RetryIndex: record.RetryIndex,
		Stream: record.Stream, StatusCode: record.StatusCode, SessionID: record.SessionID, PromptCacheKey: record.PromptCacheKey,
		Size: size, Truncated: record.Truncated, Error: record.Error,
	}
}

func storeRawRecord(record *RawRecord) error {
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
	rawStore.summaries[record.ID] = rawSummaryFromRecord(record, int64(len(payload)))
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
		if q.UserID > 0 && item.UserID != q.UserID ||
			q.Group != "" && item.Group != q.Group ||
			q.Protocol != "" && item.Protocol != q.Protocol ||
			q.Model != "" && item.Model != q.Model ||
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
	groups := make(map[string]struct{})
	protocols := make(map[string]struct{})
	users := make(map[int]UserOption)
	for _, item := range rawStore.summaries {
		if value := strings.TrimSpace(item.Model); value != "" {
			models[value] = struct{}{}
		}
		if value := strings.TrimSpace(item.Group); value != "" {
			groups[value] = struct{}{}
		}
		if value := strings.TrimSpace(item.Protocol); value != "" {
			protocols[value] = struct{}{}
		}
		if item.UserID > 0 {
			users[item.UserID] = UserOption{ID: item.UserID, Username: strings.TrimSpace(item.Username)}
		}
	}
	rawStore.Unlock()
	return RawFilterOptions{
		Models: sortedSetValues(models), Groups: sortedSetValues(groups), Protocols: sortedSetValues(protocols), Users: sortedUserOptions(users),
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

func sortedUserOptions(users map[int]UserOption) []UserOption {
	ids := make([]int, 0, len(users))
	for id := range users {
		ids = append(ids, id)
	}
	sort.Ints(ids)
	result := make([]UserOption, 0, len(ids))
	for _, id := range ids {
		result = append(result, users[id])
	}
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
