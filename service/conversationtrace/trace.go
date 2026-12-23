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
	"net/http"
	"os"
	"path/filepath"
	"reflect"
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
	traceVersion      = 1
	maxCandidateCount = 64
	maxResponseBytes  = 64 << 20
)

type Settings struct {
	Enabled       bool     `json:"enabled"`
	AllGroups     bool     `json:"all_groups"`
	Groups        []string `json:"groups"`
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
	Version         int               `json:"version"`
	ID              string            `json:"id"`
	UserID          int               `json:"user_id"`
	Username        string            `json:"username,omitempty"`
	Group           string            `json:"group,omitempty"`
	Protocol        string            `json:"protocol"`
	Model           string            `json:"model,omitempty"`
	CreatedAt       time.Time         `json:"created_at"`
	UpdatedAt       time.Time         `json:"updated_at"`
	Messages        []json.RawMessage `json:"messages,omitempty"`
	Events          []TraceEvent      `json:"events"`
	ResponseIDs     []string          `json:"response_ids,omitempty"`
	LastRequestHash string            `json:"-"`
}

type Summary struct {
	ID        string    `json:"id"`
	UserID    int       `json:"user_id"`
	Username  string    `json:"username,omitempty"`
	Group     string    `json:"group,omitempty"`
	Protocol  string    `json:"protocol"`
	Model     string    `json:"model,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
	Events    int       `json:"events"`
	Messages  int       `json:"messages"`
	Size      int64     `json:"size"`
}

type Query struct {
	Page     int
	PageSize int
	UserID   int
	Group    string
	Protocol string
	Model    string
}

type Capture struct {
	userID   int
	username string
	group    string
	protocol string
	model    string
	body     []byte
	started  time.Time
	writer   *CaptureResponseWriter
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
	settings := Settings{AllGroups: true, RetentionDays: 30, MaxSizeMB: 1024}
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[SettingsOptionKey]
	common.OptionMapRWMutex.RUnlock()
	if raw == "" || common.UnmarshalJsonStr(raw, &settings) != nil {
		return settings
	}
	return normalizeSettings(settings)
}

func NormalizeSettings(settings Settings) Settings {
	return normalizeSettings(settings)
}

func normalizeSettings(settings Settings) Settings {
	settings.Groups = uniqueStrings(settings.Groups)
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

func ShouldCapture(userID int, group string) bool {
	settings := GetSettings()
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
	if !ShouldCapture(userID, group) {
		return nil
	}
	capture := &Capture{
		userID:   userID,
		username: username,
		group:    group,
		protocol: protocol,
		model:    model,
		body:     append([]byte(nil), body...),
		started:  time.Now().UTC(),
		writer:   NewCaptureResponseWriter(c.Writer),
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

func Finalize(c *gin.Context, capture *Capture, requestID string, relayErr error) {
	if capture == nil {
		return
	}
	response := capture.writer.CapturedBytes()
	if capture.writer.Truncated() {
		response = append(response, []byte("\n[conversation trace response truncated]\n")...)
	}
	if err := appendCapture(capture, requestID, response, capture.writer.Status(), capture.writer.Header().Get("Content-Type"), relayErr); err != nil {
		logger.LogError(c, common.LogText("failed to save conversation trace: %v", err))
	}
}

func appendCapture(capture *Capture, requestID string, response []byte, statusCode int, contentType string, relayErr error) error {
	if err := ensureTraceDir(); err != nil {
		return err
	}

	traceStore.Lock()
	defer traceStore.Unlock()
	if err := loadIndexLocked(); err != nil {
		return err
	}

	body := make(map[string]json.RawMessage)
	if len(capture.body) > 0 && common.Unmarshal(capture.body, &body) != nil {
		body = nil
	}
	messages := extractMessages(body)
	responseIDs := extractResponseIDs(response, contentType)
	conversation := findConversationLocked(capture.userID, capture.protocol, body, messages, responseIDs, capture.started)
	if conversation == nil {
		conversation = &Conversation{
			Version:   traceVersion,
			ID:        uuid.NewString(),
			UserID:    capture.userID,
			Username:  capture.username,
			Group:     capture.group,
			Protocol:  capture.protocol,
			Model:     capture.model,
			CreatedAt: capture.started,
			Events:    make([]TraceEvent, 0, 1),
		}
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
	previousMessages := cloneRawMessages(conversation.Messages)
	added := addedMessages(previousMessages, messages)
	if len(messages) > 0 {
		conversation.Messages = cloneRawMessages(messages)
	}

	event := TraceEvent{
		ID:            uuid.NewString(),
		CreatedAt:     capture.started,
		RequestID:     requestID,
		StatusCode:    statusCode,
		ContentType:   contentType,
		AddedMessages: added,
	}
	if len(body) > 0 {
		event.Request = buildRequestDelta(body, event.AddedMessages)
	}
	if len(response) > 0 {
		if events := parseResponseEvents(response, contentType); len(events) > 0 {
			event.ResponseEvents = events
		} else {
			event.Response = json.RawMessage(append([]byte(nil), response...))
		}
	}
	if assistant := buildChatAssistant(response, contentType); len(assistant) > 0 && len(messages) > 0 {
		conversation.Messages = append(conversation.Messages, assistant)
	}
	if relayErr != nil {
		event.Error = relayErr.Error()
	}
	conversation.Events = append(conversation.Events, event)
	conversation.ResponseIDs = appendUniqueStrings(conversation.ResponseIDs, responseIDs...)
	conversation.UpdatedAt = time.Now().UTC()
	conversation.LastRequestHash = hashBytes(capture.body)

	payload, err := common.Marshal(conversation)
	if err != nil {
		return err
	}
	path := filepath.Join(traceDir(), conversation.ID+".json")
	if err := writeAtomic(path, payload, 0o600); err != nil {
		return err
	}
	traceStore.conversations[conversation.ID] = conversation
	traceStore.summaries[conversation.ID] = Summary{
		ID: conversation.ID, UserID: conversation.UserID, Username: conversation.Username,
		Group: conversation.Group, Protocol: conversation.Protocol, Model: conversation.Model,
		CreatedAt: conversation.CreatedAt, UpdatedAt: conversation.UpdatedAt,
		Events: len(conversation.Events), Messages: len(conversation.Messages), Size: int64(len(payload)),
	}
	if err := pruneLocked(time.Now().UTC()); err != nil {
		return err
	}
	return saveIndexLocked()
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
	sort.Slice(items, func(i, j int) bool { return items[i].UpdatedAt.After(items[j].UpdatedAt) })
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

func List(q Query) ([]Summary, int, error) {
	traceStore.Lock()
	defer traceStore.Unlock()
	if err := loadIndexLocked(); err != nil {
		return nil, 0, err
	}
	items := make([]Summary, 0, len(traceStore.summaries))
	for _, item := range traceStore.summaries {
		if q.UserID > 0 && item.UserID != q.UserID || q.Group != "" && item.Group != q.Group || q.Protocol != "" && item.Protocol != q.Protocol || q.Model != "" && !strings.Contains(strings.ToLower(item.Model), strings.ToLower(q.Model)) {
			continue
		}
		items = append(items, item)
	}
	sort.Slice(items, func(i, j int) bool { return items[i].UpdatedAt.After(items[j].UpdatedAt) })
	total := len(items)
	page := max(q.Page, 1)
	pageSize := q.PageSize
	if pageSize <= 0 || pageSize > 100 {
		pageSize = 20
	}
	start := (page - 1) * pageSize
	if start >= len(items) {
		return []Summary{}, total, nil
	}
	end := min(start+pageSize, len(items))
	return items[start:end], total, nil
}

func Get(id string) (*Conversation, error) {
	if !validTraceID(id) {
		return nil, os.ErrNotExist
	}
	traceStore.Lock()
	defer traceStore.Unlock()
	if err := loadIndexLocked(); err != nil {
		return nil, err
	}
	if conversation, ok := traceStore.conversations[id]; ok {
		return cloneConversation(conversation), nil
	}
	path := filepath.Join(traceDir(), id+".json")
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var conversation Conversation
	if err := common.Unmarshal(data, &conversation); err != nil {
		return nil, err
	}
	traceStore.conversations[id] = &conversation
	return cloneConversation(&conversation), nil
}

func ReadJSON(id string) ([]byte, error) {
	if !validTraceID(id) {
		return nil, os.ErrNotExist
	}
	return os.ReadFile(filepath.Join(traceDir(), id+".json"))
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
	traceStore.loaded = true
	data, err := os.ReadFile(filepath.Join(traceDir(), traceIndexName))
	if errors.Is(err, os.ErrNotExist) {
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
		if validTraceID(id) {
			traceStore.summaries[id] = summary
		}
	}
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

func findConversationLocked(userID int, protocol string, body map[string]json.RawMessage, messages []json.RawMessage, responseIDs []string, now time.Time) *Conversation {
	ids := make([]string, 0, len(traceStore.summaries))
	for id, summary := range traceStore.summaries {
		if summary.UserID == userID && summary.Protocol == protocol {
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(i, j int) bool {
		return traceStore.summaries[ids[i]].UpdatedAt.After(traceStore.summaries[ids[j]].UpdatedAt)
	})
	if len(ids) > maxCandidateCount {
		ids = ids[:maxCandidateCount]
	}
	candidates := make([]*Conversation, 0, len(ids))
	for _, id := range ids {
		if conversation := traceStore.conversations[id]; conversation != nil {
			candidates = append(candidates, conversation)
			continue
		}
		data, err := os.ReadFile(filepath.Join(traceDir(), id+".json"))
		if err != nil {
			continue
		}
		var conversation Conversation
		if common.Unmarshal(data, &conversation) == nil {
			candidates = append(candidates, &conversation)
		}
	}

	previousResponseID := rawString(body["previous_response_id"])
	if previousResponseID != "" {
		for _, candidate := range candidates {
			if containsString(candidate.ResponseIDs, previousResponseID) {
				return candidate
			}
		}
	}
	if len(messages) == 0 {
		return nil
	}
	var best *Conversation
	bestLength := -1
	for _, candidate := range candidates {
		if len(candidate.Messages) > len(messages) && !reflect.DeepEqual(candidate.Messages[:len(messages)], messages) {
			continue
		}
		if len(candidate.Messages) <= len(messages) && !rawMessagePrefix(candidate.Messages, messages) {
			continue
		}
		if len(candidate.Messages) == len(messages) || len(candidate.Messages) < len(messages) {
			if len(candidate.Messages) > bestLength && candidate.UpdatedAt.Add(24*time.Hour).After(now) {
				best = candidate
				bestLength = len(candidate.Messages)
			}
		}
	}
	return best
}

func extractMessages(body map[string]json.RawMessage) []json.RawMessage {
	var messages []json.RawMessage
	if raw := body["messages"]; len(raw) > 0 {
		_ = common.Unmarshal(raw, &messages)
	}
	return messages
}

func buildRequestDelta(body map[string]json.RawMessage, added []json.RawMessage) json.RawMessage {
	if len(body) == 0 {
		return nil
	}
	copyBody := make(map[string]json.RawMessage, len(body)+1)
	for key, value := range body {
		copyBody[key] = value
	}
	if _, ok := body["messages"]; ok {
		copyBody["messages"], _ = common.Marshal(added)
	}
	data, err := common.Marshal(copyBody)
	if err != nil {
		return nil
	}
	return data
}

func addedMessages(previous, current []json.RawMessage) []json.RawMessage {
	if len(current) == 0 {
		return nil
	}
	if len(previous) == 0 {
		return cloneRawMessages(current)
	}
	prefix := commonPrefixLength(previous, current)
	if prefix == len(previous) {
		return cloneRawMessages(current[prefix:])
	}
	return cloneRawMessages(current)
}

func commonPrefixLength(left, right []json.RawMessage) int {
	limit := min(len(left), len(right))
	for i := 0; i < limit; i++ {
		if !jsonEqual(left[i], right[i]) {
			return i
		}
	}
	return limit
}

func rawMessagePrefix(left, right []json.RawMessage) bool {
	return commonPrefixLength(left, right) == len(left)
}

func jsonEqual(left, right json.RawMessage) bool {
	if bytes.Equal(bytes.TrimSpace(left), bytes.TrimSpace(right)) {
		return true
	}
	var leftValue, rightValue any
	if common.Unmarshal(left, &leftValue) != nil || common.Unmarshal(right, &rightValue) != nil {
		return false
	}
	return reflect.DeepEqual(leftValue, rightValue)
}

func parseResponseEvents(response []byte, contentType string) []ResponseEvent {
	if !strings.Contains(strings.ToLower(contentType), "text/event-stream") && !bytes.Contains(response, []byte("data:")) {
		return nil
	}
	scanner := bufio.NewScanner(bytes.NewReader(response))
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
			dataLines = append(dataLines, strings.TrimPrefix(line, "data:"))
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

func buildChatAssistant(response []byte, contentType string) json.RawMessage {
	if strings.Contains(strings.ToLower(contentType), "text/event-stream") || bytes.Contains(response, []byte("data:")) {
		events := parseResponseEvents(response, contentType)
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
	copy.ResponseIDs = append([]string(nil), conversation.ResponseIDs...)
	return &copy
}

func hashBytes(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func validTraceID(id string) bool {
	_, err := uuid.Parse(id)
	return err == nil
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
