package conversationtrace

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

const (
	SettingsOptionKey = "conversation_trace_setting"
	traceIndexName    = "index.json"
	traceVersion      = 3
	MaxPageSize       = 50
	DefaultPageSize   = 20
	maxCachedBytes    = 64 << 20
	maxResponseBytes  = 64 << 20
)

// A stored conversation is rewritten atomically on every event. Keep one
// document bounded so long-running clients cannot grow a single JSON file
// indefinitely; the next event starts a new linked document instead.
var traceFileBytesLimit int64 = 64 << 20

const (
	ModeConversation = "conversation"
	ModeRawdata      = "rawdata"
	ModeBoth         = "both"
)

type Settings struct {
	Enabled       bool     `json:"enabled"`
	Mode          string   `json:"mode"`
	AllGroups     bool     `json:"all_groups"`
	Groups        []string `json:"groups"`
	Models        []string `json:"models"`
	AllowedUsers  []int    `json:"allowed_users"`
	ExcludedUsers []int    `json:"excluded_users"`
	RetentionDays int      `json:"retention_days"`
	MaxSizeMB     int      `json:"max_size_mb"`
}

type ResponseEvent struct {
	Event string          `json:"event,omitempty"`
	Data  json.RawMessage `json:"data,omitempty"`
	Raw   string          `json:"raw,omitempty"`
}

type TraceEvent struct {
	ID             string            `json:"id"`
	CreatedAt      time.Time         `json:"created_at"`
	RequestID      string            `json:"request_id,omitempty"`
	Request        json.RawMessage   `json:"request,omitempty"`
	AddedMessages  []json.RawMessage `json:"added_messages,omitempty"`
	Response       json.RawMessage   `json:"response,omitempty"`
	ResponseEvents []ResponseEvent   `json:"response_events,omitempty"`
	StatusCode     int               `json:"status_code,omitempty"`
	ContentType    string            `json:"content_type,omitempty"`
	Error          string            `json:"error,omitempty"`
}

type Conversation struct {
	Version      int               `json:"version"`
	ID           string            `json:"id"`
	UserID       int               `json:"user_id"`
	Username     string            `json:"username,omitempty"`
	Group        string            `json:"group,omitempty"`
	Protocol     string            `json:"protocol"`
	Model        string            `json:"model,omitempty"`
	CreatedAt    time.Time         `json:"created_at"`
	UpdatedAt    time.Time         `json:"updated_at"`
	Messages     []json.RawMessage `json:"messages,omitempty"`
	Events       []TraceEvent      `json:"events"`
	ResponseIDs  []string          `json:"response_ids,omitempty"`
	MessageKeys  []string          `json:"message_keys,omitempty"`
	ResponseKeys []string          `json:"response_keys,omitempty"`
}

type Summary struct {
	RepairFailed bool          `json:"repair_failed,omitempty"`
	Reconciled   bool          `json:"reconciled,omitempty"`
	ID           string        `json:"id"`
	UserID       int           `json:"user_id"`
	Username     string        `json:"username,omitempty"`
	Group        string        `json:"group,omitempty"`
	Protocol     string        `json:"protocol"`
	Model        string        `json:"model,omitempty"`
	CreatedAt    time.Time     `json:"created_at"`
	UpdatedAt    time.Time     `json:"updated_at"`
	Events       int           `json:"events"`
	Messages     int           `json:"messages"`
	Size         int64         `json:"size"`
	Turns        int           `json:"turns"`
	ToolCalls    int           `json:"tool_calls"`
	Counted      bool          `json:"counted"`
	History      *historyIndex `json:"history,omitempty"`
}

type Query struct {
	Page         int
	PageSize     int
	UserID       int
	Group        string
	Protocol     string
	Model        string
	MinTurns     int
	MaxTurns     int
	MinToolCalls int
	MaxToolCalls int
}

type Capture struct {
	userID    int
	username  string
	group     string
	protocol  string
	model     string
	body      []byte
	started   time.Time
	writer    *CaptureResponseWriter
	siteHosts []string
	thread    string
}

type CaptureResponseWriter struct {
	gin.ResponseWriter
	buffer    bytes.Buffer
	maxBytes  int
	truncated bool
}

func NewCaptureResponseWriter(writer gin.ResponseWriter) *CaptureResponseWriter {
	return &CaptureResponseWriter{ResponseWriter: writer, maxBytes: maxResponseBytes}
}

func (w *CaptureResponseWriter) Write(data []byte) (int, error) {
	n, err := w.ResponseWriter.Write(data)
	w.capture(data[:n])
	return n, err
}

func (w *CaptureResponseWriter) WriteString(data string) (int, error) {
	n, err := w.ResponseWriter.WriteString(data)
	w.capture([]byte(data[:n]))
	return n, err
}

func (w *CaptureResponseWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (w *CaptureResponseWriter) capture(data []byte) {
	if len(data) == 0 || w.truncated {
		return
	}
	remaining := w.maxBytes - w.buffer.Len()
	if remaining <= 0 {
		w.truncated = true
		return
	}
	if len(data) > remaining {
		_, _ = w.buffer.Write(data[:remaining])
		w.truncated = true
		return
	}
	_, _ = w.buffer.Write(data)
}

func (w *CaptureResponseWriter) CapturedBytes() []byte {
	return append([]byte(nil), w.buffer.Bytes()...)
}

func (w *CaptureResponseWriter) Truncated() bool {
	return w.truncated
}

var traceStore = struct {
	sync.Mutex
	loaded        bool
	conversations map[string]*Conversation
	summaries     map[string]Summary
}{
	conversations: make(map[string]*Conversation),
	summaries:     make(map[string]Summary),
}

func GetSettings() Settings {
	defaults := Settings{Mode: ModeConversation, AllGroups: true}
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[SettingsOptionKey]
	common.OptionMapRWMutex.RUnlock()
	settings := defaults
	if raw != "" && common.UnmarshalJsonStr(raw, &settings) != nil {
		settings = defaults
	}
	return normalizeSettings(settings)
}

func NormalizeSettings(settings Settings) Settings {
	return normalizeSettings(settings)
}

func normalizeMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case ModeRawdata, "raw", "raw_data":
		return ModeRawdata
	case ModeBoth:
		return ModeBoth
	default:
		return ModeConversation
	}
}

func normalizeSettings(settings Settings) Settings {
	settings.Mode = normalizeMode(settings.Mode)
	settings.Groups = uniqueStrings(settings.Groups)
	settings.Models = uniqueStrings(settings.Models)
	settings.AllowedUsers = uniquePositiveInts(settings.AllowedUsers)
	settings.ExcludedUsers = uniquePositiveInts(settings.ExcludedUsers)
	if settings.RetentionDays < 1 {
		settings.RetentionDays = 30
	}
	if settings.RetentionDays > 3650 {
		settings.RetentionDays = 3650
	}
	if settings.MaxSizeMB < 64 {
		settings.MaxSizeMB = 1024
	}
	if settings.MaxSizeMB > 1_048_576 {
		settings.MaxSizeMB = 1_048_576
	}
	return settings
}

func ShouldCapture(userID int, group, model string) bool {
	return shouldCaptureWithSettings(GetSettings(), userID, group, model)
}

func ShouldCaptureConversation(userID int, group, model string) bool {
	settings := GetSettings()
	return settings.Mode != ModeRawdata && shouldCaptureWithSettings(settings, userID, group, model)
}

func ShouldCaptureRaw(userID int, group, model string) bool {
	settings := GetSettings()
	return (settings.Mode == ModeRawdata || settings.Mode == ModeBoth) && shouldCaptureWithSettings(settings, userID, group, model)
}

func shouldCaptureWithSettings(settings Settings, userID int, group, model string) bool {
	if len(settings.Models) > 0 && !containsString(settings.Models, model) {
		return false
	}
	if containsInt(settings.ExcludedUsers, userID) {
		return false
	}
	if containsInt(settings.AllowedUsers, userID) {
		return true
	}
	if !settings.Enabled {
		return false
	}
	if settings.AllGroups {
		return true
	}
	return containsString(settings.Groups, group)
}

func Start(c *gin.Context, userID int, username, group, protocol, model string, body []byte) *Capture {
	request, _, _ := conversationShapes(protocol)
	if request == exportScalar || !ShouldCaptureConversation(userID, group, model) {
		return nil
	}
	capture := &Capture{
		userID:    userID,
		username:  username,
		group:     group,
		protocol:  protocol,
		model:     model,
		body:      append([]byte(nil), body...),
		started:   time.Now().UTC(),
		writer:    NewCaptureResponseWriter(c.Writer),
		siteHosts: SiteHosts(c.Request.Host),
	}
	for _, header := range []string{"X-New-API-Conversation-ID", "Conversation-Id", "Session-Id", "Session_id"} {
		if value := strings.TrimSpace(c.GetHeader(header)); value != "" && len(value) <= 256 {
			capture.thread = matchKey([]byte(header + ":" + value))
			break
		}
	}
	c.Writer = capture.writer
	return capture
}

func (capture *Capture) SetMetadata(group, model string) {
	if capture == nil {
		return
	}
	if group != "" {
		capture.group = group
	}
	if model != "" {
		capture.model = model
	}
}

func Finalize(c *gin.Context, capture *Capture) {
	if capture == nil {
		return
	}
	if err := appendCapture(capture, capture.writer.CapturedBytes(), capture.writer.Header().Get("Content-Type")); err != nil {
		logger.LogError(c, common.LogText("failed to save conversation trace: %v", err))
	}
}

func appendCapture(capture *Capture, response []byte, contentType string) error {
	var body map[string]json.RawMessage
	if common.UnmarshalNoCopy(capture.body, &body) != nil || body == nil {
		return nil
	}
	in := inputHistory(body, capture.protocol, capture.thread)
	event := TraceEvent{ID: uuid.NewString(), CreatedAt: capture.started, ResponseEvents: parseResponseEvents(response, contentType)}
	if len(event.ResponseEvents) == 0 {
		event.Response = response
	}
	output, responseKey := outputHistory(event, in.chat)
	redactor := newSiteRedactor(capture.siteHosts)
	_, shape, _ := conversationShapes(capture.protocol)
	event.Response = redactor.encode(projectExportValue(event.Response, shape))
	event.ResponseEvents = redactor.stream(event.ResponseEvents, in.chat)
	if err := ensureTraceDir(); err != nil {
		return err
	}
	traceStore.Lock()
	defer traceStore.Unlock()
	if err := loadIndexLocked(); err != nil {
		return err
	}
	id := in.match(capture.userID, capture.protocol, capture.model, capture.group, capture.started, "")
	var conversation *Conversation
	var err error
	summary := traceStore.summaries[id]
	if id != "" {
		conversation, err = readConversationLocked(id)
		if err != nil {
			return err
		}
	} else {
		conversation = &Conversation{Version: traceVersion, ID: uuid.NewString(), UserID: capture.userID, Protocol: capture.protocol, CreatedAt: capture.started}
	}
	if capture.username != "" {
		conversation.Username = capture.username
	}
	if capture.group != "" {
		conversation.Group = capture.group
	}
	if capture.model != "" {
		conversation.Model = capture.model
	}
	beforeEvents := len(conversation.Events)
	beforeConversation := cloneConversation(conversation)
	beforeSummary := summary
	summary.Reconciled = false
	in.addEvent(conversation, &summary, event, body, output, responseKey, redactor)
	if len(conversation.Events) == beforeEvents {
		return nil
	}
	conversation.UpdatedAt = time.Now().UTC()
	// Avoid rewriting an unbounded single JSON document. Preserve the prior
	// document as-is and store the newest event in a fresh document when the
	// combined payload exceeds the cap.
	if beforeEvents > 0 {
		if payload, marshalErr := common.Marshal(conversation); marshalErr == nil && int64(len(payload)) > traceFileBytesLimit {
			fresh := &Conversation{
				Version: traceVersion, ID: uuid.NewString(), UserID: capture.userID,
				Username: conversation.Username, Group: conversation.Group,
				Protocol: conversation.Protocol, Model: conversation.Model,
				CreatedAt: capture.started, UpdatedAt: time.Now().UTC(),
			}
			freshSummary := Summary{ID: fresh.ID, UserID: fresh.UserID, Protocol: fresh.Protocol, CreatedAt: fresh.CreatedAt}
			freshInput := in
			freshInput.thread = capture.thread
			freshInput.addEvent(fresh, &freshSummary, event, cloneRawBody(body), output, responseKey, redactor)
			if err := storeConversationLocked(fresh, freshSummary); err != nil {
				conversation = beforeConversation
				summary = beforeSummary
				return err
			}
			// Keep the original document and its index entry intact. The new
			// document is independently bounded (unless a single event alone
			// exceeds the cap, which cannot be split without losing data).
			if beforeConversation.ID != "" {
				traceStore.conversations[beforeConversation.ID] = beforeConversation
			}
			if err := pruneLocked(time.Now().UTC()); err != nil {
				return err
			}
			return saveIndexLocked()
		}
	}
	if err := storeConversationLocked(conversation, summary); err != nil {
		return err
	}
	if err := pruneLocked(time.Now().UTC()); err != nil {
		return err
	}
	return saveIndexLocked()
}

func storeConversationLocked(conversation *Conversation, summary Summary) error {
	payload, err := common.Marshal(conversation)
	if err != nil {
		return err
	}
	if err := writeAtomic(filepath.Join(traceDir(), conversation.ID+".json"), payload, 0600); err != nil {
		return err
	}
	summary.ID, summary.UserID, summary.Username = conversation.ID, conversation.UserID, conversation.Username
	summary.Model, summary.Group, summary.Protocol = conversation.Model, conversation.Group, conversation.Protocol
	summary.UpdatedAt, summary.CreatedAt = conversation.UpdatedAt, conversation.CreatedAt
	summary.Size, summary.Events, summary.Counted = int64(len(payload)), len(conversation.Events), true
	traceStore.summaries[conversation.ID] = summary
	// Keep only a bounded hot set. Matching older sessions needs just the index.
	delete(traceStore.conversations, conversation.ID)
	if summary.Size <= maxCachedBytes {
		var total int64
		for id := range traceStore.conversations {
			total += traceStore.summaries[id].Size
		}
		if total+summary.Size > maxCachedBytes {
			clear(traceStore.conversations)
		}
		traceStore.conversations[conversation.ID] = conversation
	}
	return nil
}

func pruneLocked(now time.Time) error {
	settings := GetSettings()
	cutoff := now.AddDate(0, 0, -settings.RetentionDays)
	items := make([]Summary, 0, len(traceStore.summaries))
	var totalBytes int64
	for _, summary := range traceStore.summaries {
		items = append(items, summary)
		totalBytes += summary.Size
	}
	sort.Slice(items, func(i, j int) bool { return items[i].UpdatedAt.Before(items[j].UpdatedAt) })
	maxBytes := int64(settings.MaxSizeMB) << 20
	for _, item := range items {
		if item.UpdatedAt.After(cutoff) && totalBytes <= maxBytes {
			continue
		}
		if err := os.Remove(filepath.Join(traceDir(), item.ID+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		delete(traceStore.summaries, item.ID)
		delete(traceStore.conversations, item.ID)
		totalBytes -= item.Size
	}
	return nil
}

type Stats struct {
	Conversations int   `json:"conversations"`
	Events        int   `json:"events"`
	Turns         int   `json:"turns"`
	Messages      int   `json:"messages"`
	ToolCalls     int   `json:"tool_calls"`
	Size          int64 `json:"size"`
	Pending       int   `json:"pending"`
}

func (stats *Stats) add(item Summary) {
	stats.Conversations++
	stats.Events += item.Events
	stats.Size += item.Size
	if !item.Counted {
		stats.Pending++
		return
	}
	stats.Turns += item.Turns
	stats.Messages += item.Messages
	stats.ToolCalls += item.ToolCalls
}

func List(q Query) ([]Summary, int, error) {
	items, _, filtered, err := ListWithStats(q)
	return items, filtered.Conversations, err
}

func traceMatchesQuery(item Summary, q Query) bool {
	return !(q.UserID > 0 && item.UserID != q.UserID ||
		q.Group != "" && item.Group != q.Group ||
		q.Protocol != "" && item.Protocol != q.Protocol ||
		q.Model != "" && item.Model != q.Model ||
		q.MinTurns > 0 && item.Turns < q.MinTurns ||
		q.MaxTurns > 0 && item.Turns > q.MaxTurns ||
		q.MinToolCalls > 0 && item.ToolCalls < q.MinToolCalls ||
		q.MaxToolCalls > 0 && item.ToolCalls > q.MaxToolCalls)
}

func QueryIDs(q Query) ([]string, error) {
	traceStore.Lock()
	if err := loadIndexLocked(); err != nil {
		traceStore.Unlock()
		return nil, err
	}
	ids := make([]string, 0)
	for id, item := range traceStore.summaries {
		if traceMatchesQuery(item, q) {
			ids = append(ids, id)
		}
	}
	traceStore.Unlock()
	sort.Strings(ids)
	return ids, nil
}

func ListWithStats(q Query) ([]Summary, Stats, Stats, error) {
	var all, filtered Stats
	traceStore.Lock()

	if err := loadIndexLocked(); err != nil {
		traceStore.Unlock()
		return nil, all, filtered, err
	}
	items := make([]Summary, 0, len(traceStore.summaries))
	for _, item := range traceStore.summaries {
		all.add(item)
		if !traceMatchesQuery(item, q) {
			continue
		}
		filtered.add(item)
		item.History = nil
		item.RepairFailed = false
		items = append(items, item)
	}
	traceStore.Unlock()
	sort.Slice(items, func(i, j int) bool {
		if items[i].UpdatedAt.Equal(items[j].UpdatedAt) {
			return items[i].ID < items[j].ID
		}
		return items[i].UpdatedAt.After(items[j].UpdatedAt)
	})
	total := len(items)
	page := max(q.Page, 1)
	pageSize := q.PageSize
	if pageSize <= 0 || pageSize > MaxPageSize {
		pageSize = DefaultPageSize
	}
	if total == 0 || page-1 > (total-1)/pageSize {
		return []Summary{}, all, filtered, nil
	}
	start := (page - 1) * pageSize
	end := min(start+pageSize, len(items))
	return items[start:end], all, filtered, nil
}

func Get(id string) (*Conversation, error) {
	if !validTraceID(id) {
		return nil, os.ErrNotExist
	}
	traceStore.Lock()
	if err := loadIndexLocked(); err != nil {
		traceStore.Unlock()
		return nil, err
	}
	if _, ok := traceStore.summaries[id]; !ok {
		traceStore.Unlock()
		return nil, os.ErrNotExist
	}
	if conversation, ok := traceStore.conversations[id]; ok {
		traceStore.Unlock()
		return cloneConversation(conversation), nil
	}
	// Atomic rename keeps an open file a consistent snapshot through concurrent updates.
	file, err := os.Open(filepath.Join(traceDir(), id+".json"))
	traceStore.Unlock()
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return decodeConversation(file, id)
}

func readConversationLocked(id string) (*Conversation, error) {
	if conversation, ok := traceStore.conversations[id]; ok {
		return cloneConversation(conversation), nil
	}
	f, err := os.Open(filepath.Join(traceDir(), id+".json"))
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return decodeConversation(f, id)
}

func decodeConversation(file *os.File, id string) (*Conversation, error) {
	var conversation Conversation
	if err := common.DecodeJsonBody(file, &conversation); err != nil {
		return nil, err
	}
	if conversation.ID != id {
		return nil, errors.New("conversation ID mismatch")
	}
	return &conversation, nil
}

// Delete removes validated traces from disk, the index and the in-memory cache.
// Deleting a trace already removed by retention or another operator is a success.
func Delete(ids []string) (deleted, failed []string, err error) {
	if ids, err = ValidateBatch(ids); err != nil {
		return nil, nil, err
	}
	traceStore.Lock()
	defer traceStore.Unlock()
	if err := loadIndexLocked(); err != nil {
		return nil, nil, err
	}
	return deleteIDsLocked(ids)
}

func DeleteQuery(q Query) (deleted, failed []string, err error) {
	traceStore.Lock()
	defer traceStore.Unlock()
	if err := loadIndexLocked(); err != nil {
		return nil, nil, err
	}
	ids := make([]string, 0)
	for id, item := range traceStore.summaries {
		if traceMatchesQuery(item, q) {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	return deleteIDsLocked(ids)
}

func deleteIDsLocked(ids []string) (deleted, failed []string, err error) {
	deleted, failed = []string{}, []string{}
	indexChanged := false
	for _, id := range ids {
		if err := os.Remove(filepath.Join(traceDir(), id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
			failed = append(failed, id)
			continue
		}
		if _, indexed := traceStore.summaries[id]; indexed {
			indexChanged = true
		}
		delete(traceStore.summaries, id)
		delete(traceStore.conversations, id)
		deleted = append(deleted, id)
	}
	if indexChanged {
		err = saveIndexLocked()
	}
	return deleted, failed, err
}

func TraceDirectory() string {
	return traceDir()
}

func traceDir() string {
	if value := strings.TrimSpace(os.Getenv("CONVERSATION_TRACE_DIR")); value != "" {
		return value
	}
	return "/data/conversation-traces"
}

func ensureTraceDir() error {
	return os.MkdirAll(traceDir(), 0o700)
}

func loadIndexLocked() error {
	if traceStore.loaded {
		return nil
	}
	data, err := os.ReadFile(filepath.Join(traceDir(), traceIndexName))
	if errors.Is(err, os.ErrNotExist) {
		traceStore.loaded = true
		return nil
	}
	if err != nil {
		return err
	}
	var summaries map[string]Summary
	if err := common.Unmarshal(data, &summaries); err != nil {
		return fmt.Errorf("decode conversation trace index: %w", err)
	}
	for id, summary := range summaries {
		if validTraceID(id) && id == summary.ID {
			traceStore.summaries[id] = summary
		}
	}
	traceStore.loaded = true
	return nil
}

func saveIndexLocked() error {
	data, err := common.Marshal(traceStore.summaries)
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(traceDir(), traceIndexName), data, 0o600)
}

func writeAtomic(path string, data []byte, mode os.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".conversation-trace-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, path)
}

func cloneRawBody(body map[string]json.RawMessage) map[string]json.RawMessage {
	if body == nil {
		return nil
	}
	cloned := make(map[string]json.RawMessage, len(body))
	for key, value := range body {
		cloned[key] = append(json.RawMessage(nil), value...)
	}
	return cloned
}

func extractMessages(body map[string]json.RawMessage) []json.RawMessage {
	var messages []json.RawMessage
	if raw := body["messages"]; len(raw) > 0 {
		_ = common.Unmarshal(raw, &messages)
	}
	return messages
}

// canonicalMatchJSON sorts object keys and normalizes JSON string escapes
// without rounding application numbers through float64.
func canonicalMatchJSON(raw json.RawMessage) []byte {
	switch common.GetJsonType(raw) {
	case "object":
		var object map[string]json.RawMessage
		if common.UnmarshalNoCopy(raw, &object) == nil {
			var result bytes.Buffer
			result.WriteByte('{')
			for i, key := range slices.Sorted(maps.Keys(object)) {
				if i > 0 {
					result.WriteByte(',')
				}
				label, _ := common.Marshal(key)
				result.Write(label)
				result.WriteByte(':')
				result.Write(canonicalMatchJSON(object[key]))
			}
			result.WriteByte('}')
			return result.Bytes()
		}
	case "array":
		var items []json.RawMessage
		if common.UnmarshalNoCopy(raw, &items) == nil {
			var result bytes.Buffer
			result.WriteByte('[')
			for i, item := range items {
				if i > 0 {
					result.WriteByte(',')
				}
				result.Write(canonicalMatchJSON(item))
			}
			result.WriteByte(']')
			return result.Bytes()
		}
	case "string":
		if normalized, err := common.Marshal(rawString(raw)); err == nil {
			return normalized
		}
	}
	return bytes.TrimSpace(raw)
}

func matchKey(value []byte) string {
	sum := sha256.Sum256(value)
	return hex.EncodeToString(sum[:])
}

func parseResponseEvents(response []byte, contentType string) []ResponseEvent {
	if !strings.Contains(strings.ToLower(contentType), "text/event-stream") && !bytes.HasPrefix(bytes.TrimSpace(response), []byte("data:")) && !bytes.HasPrefix(bytes.TrimSpace(response), []byte("event:")) {
		return nil
	}
	scanner := bufio.NewScanner(bytes.NewReader(response))
	scanner.Buffer(make([]byte, 4096), maxResponseBytes)
	var eventName string
	var dataLines []string
	result := make([]ResponseEvent, 0)
	flush := func() {
		if len(dataLines) == 0 {
			return
		}
		data := strings.Join(dataLines, "\n")
		event := ResponseEvent{Event: eventName}
		if data == "[DONE]" {
			event.Raw = data
		} else if common.GetJsonType(json.RawMessage(data)) != "" {
			var value any
			if common.Unmarshal([]byte(data), &value) == nil {
				event.Data = json.RawMessage([]byte(data))
			} else {
				event.Raw = data
			}
		} else {
			event.Raw = data
		}
		result = append(result, event)
		eventName = ""
		dataLines = nil
	}
	for scanner.Scan() {
		line := strings.TrimSuffix(scanner.Text(), "\r")
		if line == "" {
			flush()
			continue
		}
		if strings.HasPrefix(line, "event:") {
			eventName = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			continue
		}
		if strings.HasPrefix(line, "data:") {
			dataLines = append(dataLines, strings.TrimPrefix(strings.TrimPrefix(line, "data:"), " "))
		}
	}
	flush()
	return result
}

type chatResponse struct {
	Choices []struct {
		Message json.RawMessage `json:"message"`
	} `json:"choices"`
}

type chatChunk struct {
	Choices []struct {
		Delta struct {
			Role      string `json:"role"`
			Content   string `json:"content"`
			ToolCalls []struct {
				Index    int    `json:"index"`
				ID       string `json:"id"`
				Type     string `json:"type"`
				Function struct {
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
		} `json:"delta"`
	} `json:"choices"`
}

type accumulatedToolCall struct {
	ID       string `json:"id,omitempty"`
	Type     string `json:"type,omitempty"`
	Function struct {
		Name      string `json:"name,omitempty"`
		Arguments string `json:"arguments,omitempty"`
	} `json:"function"`
}

func buildChatAssistant(response []byte, events []ResponseEvent) json.RawMessage {
	if len(events) > 0 {
		role := "assistant"
		var content strings.Builder
		tools := make(map[int]*accumulatedToolCall)
		for _, event := range events {
			if len(event.Data) == 0 {
				continue
			}
			var chunk chatChunk
			if common.Unmarshal(event.Data, &chunk) != nil {
				continue
			}
			for _, choice := range chunk.Choices {
				if choice.Delta.Role != "" {
					role = choice.Delta.Role
				}
				content.WriteString(choice.Delta.Content)
				for _, call := range choice.Delta.ToolCalls {
					item := tools[call.Index]
					if item == nil {
						item = &accumulatedToolCall{}
						tools[call.Index] = item
					}
					if call.ID != "" {
						item.ID = call.ID
					}
					if call.Type != "" {
						item.Type = call.Type
					}
					item.Function.Name += call.Function.Name
					item.Function.Arguments += call.Function.Arguments
				}
			}
		}
		if content.Len() == 0 && len(tools) == 0 {
			return nil
		}
		message := map[string]any{"role": role, "content": content.String()}
		if len(tools) > 0 {
			indices := make([]int, 0, len(tools))
			for index := range tools {
				indices = append(indices, index)
			}
			sort.Ints(indices)
			calls := make([]*accumulatedToolCall, 0, len(indices))
			for _, index := range indices {
				calls = append(calls, tools[index])
			}
			message["tool_calls"] = calls
		}
		data, _ := common.Marshal(message)
		return data
	}
	var parsed chatResponse
	if common.Unmarshal(response, &parsed) != nil || len(parsed.Choices) == 0 {
		return nil
	}
	return parsed.Choices[0].Message
}

func extractResponseIDs(response []byte, contentType string) []string {
	ids := make([]string, 0)
	if events := parseResponseEvents(response, contentType); len(events) > 0 {
		for _, event := range events {
			if len(event.Data) == 0 {
				continue
			}
			var value map[string]json.RawMessage
			if common.Unmarshal(event.Data, &value) != nil {
				continue
			}
			if id := rawString(value["id"]); id != "" {
				ids = appendUniqueStrings(ids, id)
			}
			if nested, ok := value["response"]; ok {
				var nestedValue map[string]json.RawMessage
				if common.Unmarshal(nested, &nestedValue) == nil {
					if id := rawString(nestedValue["id"]); id != "" {
						ids = appendUniqueStrings(ids, id)
					}
				}
			}
		}
		return ids
	}
	var value map[string]json.RawMessage
	if common.Unmarshal(response, &value) == nil {
		if id := rawString(value["id"]); id != "" {
			ids = append(ids, id)
		}
	}
	return ids
}

func rawString(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var value string
	if common.Unmarshal(raw, &value) == nil {
		return value
	}
	return ""
}

func cloneRawMessages(messages []json.RawMessage) []json.RawMessage {
	result := make([]json.RawMessage, len(messages))
	for i := range messages {
		result[i] = append([]byte(nil), messages[i]...)
	}
	return result
}

func cloneConversation(conversation *Conversation) *Conversation {
	copy := *conversation
	copy.Messages = cloneRawMessages(conversation.Messages)
	copy.Events = append([]TraceEvent(nil), conversation.Events...)
	copy.ResponseIDs = slices.Clone(conversation.ResponseIDs)
	copy.ResponseKeys = slices.Clone(conversation.ResponseKeys)
	copy.MessageKeys = slices.Clone(conversation.MessageKeys)
	return &copy
}

func validTraceID(id string) bool {
	parsed, err := uuid.Parse(id)
	return err == nil && parsed.String() == id
}

func uniqueStrings(values []string) []string {
	result := make([]string, 0, len(values))
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	sort.Strings(result)
	return result
}

func uniquePositiveInts(values []int) []int {
	result := make([]int, 0, len(values))
	seen := make(map[int]struct{}, len(values))
	for _, value := range values {
		if value <= 0 {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	sort.Ints(result)
	return result
}

func containsString(values []string, target string) bool {
	return slicesContains(values, strings.TrimSpace(target))
}

func slicesContains(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func containsInt(values []int, target int) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func appendUniqueStrings(values []string, additions ...string) []string {
	for _, addition := range additions {
		if addition != "" && !containsString(values, addition) {
			values = append(values, addition)
		}
	}
	return values
}

var _ io.Writer = (*CaptureResponseWriter)(nil)
var _ http.ResponseWriter = (*CaptureResponseWriter)(nil)
