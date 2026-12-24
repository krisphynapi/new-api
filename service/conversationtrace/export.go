package conversationtrace

import (
	"encoding/json"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

const ExportVersion = 1

type ExportedConversation struct {
	Version  int             `json:"version"`
	Protocol string          `json:"protocol"`
	Events   []ExportedEvent `json:"events"`
}

type ExportedEvent struct {
	Messages []json.RawMessage `json:"messages,omitempty"`
	Request  json.RawMessage   `json:"request,omitempty"`
	Response json.RawMessage   `json:"response,omitempty"`
	Stream   []ResponseEvent   `json:"stream,omitempty"`
}

// SiteHosts uses the configured public address, optional deployment aliases,
// and the current authority. Forwarded host headers are not trusted here.
func SiteHosts(requestHost string) []string {
	common.OptionMapRWMutex.RLock()
	publicAddress := common.OptionMap["ServerAddress"]
	common.OptionMapRWMutex.RUnlock()
	hosts := append([]string{publicAddress, requestHost}, common.SessionCookieTrustedURLs...)
	return append(hosts, strings.Split(os.Getenv("CONVERSATION_TRACE_SITE_HOSTS"), ",")...)
}

// Export returns conversation content, without trace metadata or the configured
// site hosts. It is not a general anonymizer.
func Export(id string, siteHosts []string) (ExportedConversation, error) {
	conversation, err := Get(id)
	if err != nil {
		return ExportedConversation{}, err
	}
	return ProjectExport(conversation, siteHosts), nil
}

// ProjectExport leaves the source conversation and its matching keys untouched.
func ProjectExport(conversation *Conversation, siteHosts []string) ExportedConversation {
	exported := ExportedConversation{Version: ExportVersion, Events: []ExportedEvent{}}
	if conversation == nil {
		return exported
	}
	redactor := newSiteRedactor(siteHosts)
	exported.Protocol = redactor.text(conversation.Protocol)
	request, response, message := conversationShapes(conversation.Protocol)
	for _, event := range conversation.Events {
		projected := redactor.event(event, request, response, message)
		if len(projected.Messages)+len(projected.Request)+len(projected.Response)+len(projected.Stream) > 0 {
			exported.Events = append(exported.Events, projected)
		}
	}
	return exported
}

func conversationShapes(protocol string) (request, response, message exportShape) {
	switch protocol {
	case "openai", "chat", "openai_chat":
		return exportChatRequest, exportChatResponse, exportChatMessage
	case "openai_responses", "openai_responses_compaction":
		return exportResponsesRequest, exportResponsesResponse, exportResponsesItem
	default:
		return exportScalar, exportScalar, exportScalar
	}
}

func (r siteRedactor) event(event TraceEvent, request, response, message exportShape) ExportedEvent {
	if request == exportScalar {
		return ExportedEvent{}
	}
	projected := ExportedEvent{
		Request:  r.encode(projectExportValue(event.Request, request)),
		Response: r.encode(projectExportValue(event.Response, response)),
		Stream:   r.stream(event.ResponseEvents, response == exportChatResponse),
	}
	for _, raw := range event.AddedMessages {
		if data := r.encode(projectExportValue(raw, message)); len(data) > 0 {
			projected.Messages = append(projected.Messages, data)
		}
	}
	return projected
}

type exportShape uint16

const (
	exportScalar exportShape = iota
	exportOpaque
	exportChatRequest
	exportChatResponse
	exportChatChoice
	exportChatMessage
	exportResponsesRequest
	exportResponsesResponse
	exportResponsesItem
	exportResponsesFrame
	exportContentPart
	exportMedia
	exportAnnotation
	exportTool
	exportFunction
	exportToolCall

	exportArray  exportShape = 1 << 8
	exportString exportShape = 1 << 9
)

type exportObject map[string]any

// These are protocol field boundaries, not a recursive list of allowed keys.
// Tool schemas, arguments and results are application data, even when their
// keys happen to be named model, usage or metadata.
var exportShapes = map[exportShape]map[string]exportShape{
	exportChatRequest: fields("", "", map[string]exportShape{
		"messages": exportChatMessage | exportArray, "tools": exportTool | exportArray, "functions": exportFunction | exportArray,
	}),
	exportChatResponse: fields("id", "", map[string]exportShape{"choices": exportChatChoice | exportArray}),
	exportChatChoice:   fields("index finish_reason", "", map[string]exportShape{"message": exportChatMessage, "delta": exportChatMessage}),
	exportChatMessage: fields("role name refusal reasoning reasoning_content tool_call_id", "", map[string]exportShape{
		"content": exportContentPart | exportArray | exportString, "tool_calls": exportToolCall | exportArray,
		"function_call": exportFunction, "annotations": exportAnnotation | exportArray, "audio": exportMedia,
	}),
	exportResponsesRequest: fields("instructions previous_response_id", "", map[string]exportShape{
		"input": exportResponsesItem | exportArray | exportString, "tools": exportTool | exportArray,
	}),
	exportResponsesResponse: fields("id status previous_response_id output_text", "", map[string]exportShape{"output": exportResponsesItem | exportArray}),
	exportResponsesItem: fields("type id status role call_id name namespace server_label approval_request_id approve encrypted_content",
		"arguments input output action queries results sources code outputs result input_schema", map[string]exportShape{
			"content": exportContentPart | exportArray | exportString, "summary": exportContentPart | exportArray,
			"tools": exportTool | exportArray,
		}),
	exportResponsesFrame: fields("type sequence_number item_id output_index content_index summary_index annotation_index delta name text refusal partial_image_b64 partial_image_index",
		"arguments input", map[string]exportShape{"response": exportResponsesResponse, "item": exportResponsesItem, "part": exportContentPart, "annotation": exportAnnotation}),
	exportContentPart: fields("type text refusal detail image_url video_url audio_url file_id file_url file_data filename", "", map[string]exportShape{
		"image_url": exportMedia | exportString, "video_url": exportMedia | exportString, "audio_url": exportMedia | exportString,
		"input_audio": exportMedia, "file": exportMedia, "annotations": exportAnnotation | exportArray,
	}),
	exportMedia:      fields("id url detail format data transcript file_id file_data filename", "", nil),
	exportAnnotation: fields("type url title filename file_id index start_index end_index text container_id", "", map[string]exportShape{"url_citation": exportAnnotation}),
	exportTool: fields("type name description namespace strict server_label server_url server_description", "parameters input_schema format", map[string]exportShape{
		"function": exportFunction, "custom": exportFunction, "tools": exportTool | exportArray,
	}),
	exportFunction: fields("name description strict", "arguments input input_schema parameters format", nil),
	exportToolCall: fields("id index type", "", map[string]exportShape{"function": exportFunction, "custom": exportFunction}),
}

func fields(scalars, opaque string, nested map[string]exportShape) map[string]exportShape {
	if nested == nil {
		nested = make(map[string]exportShape)
	}
	for field := range strings.FieldsSeq(scalars) {
		nested[field] = exportScalar
	}
	for field := range strings.FieldsSeq(opaque) {
		nested[field] = exportOpaque
	}
	return nested
}

func projectExportValue(raw json.RawMessage, shape exportShape) any {
	switch kind := common.GetJsonType(raw); {
	case kind == "unknown":
		return nil
	case shape == exportOpaque:
		return raw
	case shape == exportScalar && kind != "object" && kind != "array", kind == "string" && shape&exportString != 0:
		return raw
	case kind == "array" && shape&exportArray != 0:
		var entries []json.RawMessage
		if common.Unmarshal(raw, &entries) != nil {
			return nil
		}
		projected := make([]any, 0, len(entries))
		for _, entry := range entries {
			if value := projectExportValue(entry, shape&^exportArray); value != nil {
				projected = append(projected, value)
			}
		}
		return projected
	case kind == "object" && shape&exportArray == 0:
		var source map[string]json.RawMessage
		if common.Unmarshal(raw, &source) != nil {
			return nil
		}
		shape &^= exportString
		result := make(exportObject)
		for key, field := range exportShapes[shape] {
			if shape == exportChatMessage && key == "content" {
				if role := rawString(source["role"]); role == "tool" || role == "function" {
					field = exportOpaque
				}
			}
			if value := projectExportValue(source[key], field); value != nil {
				result[key] = value
			}
		}
		if len(result) != 0 {
			return result
		}
	}
	return nil
}

type exportFrame struct {
	event string
	data  exportObject
	done  bool
}

type streamText struct {
	object exportObject
	field  string
	text   string
}

type streamPath struct {
	kind, item, member, part string
}

type streamTexts map[streamPath][]streamText

func (texts streamTexts) add(path streamPath, obj exportObject, field string) {
	if raw, ok := obj[field].(json.RawMessage); ok && common.GetJsonType(raw) == "string" {
		texts[path] = append(texts[path], streamText{object: obj, field: field, text: rawString(raw)})
	}
}

func (r siteRedactor) stream(events []ResponseEvent, chat bool) []ResponseEvent {
	frames := make([]exportFrame, 0, len(events))
	texts := make(streamTexts)
	for _, event := range events {
		name := event.Event
		if strings.TrimSpace(event.Raw) == "[DONE]" {
			frames = append(frames, exportFrame{event: name, done: true})
			continue
		}
		shape := exportResponsesFrame
		if chat {
			shape = exportChatResponse
		}
		obj, ok := projectExportValue(event.Data, shape).(exportObject)
		if !ok {
			continue
		}
		if chat {
			choices, _ := obj["choices"].([]any)
			if len(choices) == 0 {
				continue // Usage-only and other non-conversation chunks.
			}
			if len(r) > 0 {
				texts.addChat(choices)
			}
		} else {
			kind := exportStringField(obj, "type")
			if kind == "" {
				kind = name
			}
			if !strings.HasPrefix(kind, "response.") {
				continue
			}
			if len(r) > 0 && strings.HasSuffix(kind, ".delta") {
				item := exportIndexField(obj, "output_index", "")
				if item == "" {
					item = exportStringField(obj, "item_id")
				}
				texts.add(streamPath{kind: kind, item: item, member: exportIndexField(obj, "content_index", "0"), part: exportIndexField(obj, "summary_index", "0")}, obj, "delta")
			}
		}
		frames = append(frames, exportFrame{event: name, data: obj})
	}
	for _, fragments := range texts {
		r.maskStreamText(fragments)
	}

	var projected []ResponseEvent
	for _, frame := range frames {
		event := ResponseEvent{Event: r.text(frame.event)}
		if frame.done {
			event.Raw = "[DONE]"
		} else {
			event.Data = r.encode(frame.data)
			if len(event.Data) == 0 {
				continue
			}
		}
		projected = append(projected, event)
	}
	return projected
}

func (texts streamTexts) addChat(choices []any) {
	for i, entry := range choices {
		choice := entry.(exportObject)
		delta, ok := choice["delta"].(exportObject)
		if !ok {
			continue
		}
		index := exportIndexField(choice, "index", strconv.Itoa(i))
		for _, field := range []string{"content", "refusal", "reasoning", "reasoning_content"} {
			texts.add(streamPath{kind: field, item: index}, delta, field)
		}
		if parts, ok := delta["content"].([]any); ok {
			for j, part := range parts {
				texts.add(streamPath{kind: "content.part.text", item: index, part: strconv.Itoa(j)}, part.(exportObject), "text")
			}
		}
		if audio, ok := delta["audio"].(exportObject); ok {
			texts.add(streamPath{kind: "audio.transcript", item: index}, audio, "transcript")
		}
		if function, ok := delta["function_call"].(exportObject); ok {
			for _, field := range []string{"name", "arguments"} {
				texts.add(streamPath{kind: "function_call." + field, item: index}, function, field)
			}
		}
		if calls, ok := delta["tool_calls"].([]any); ok {
			for j, entry := range calls {
				call := entry.(exportObject)
				member := exportIndexField(call, "index", strconv.Itoa(j))
				for _, wrapper := range []string{"function", "custom"} {
					if function, ok := call[wrapper].(exportObject); ok {
						for _, field := range []string{"name", "arguments", "input"} {
							texts.add(streamPath{kind: wrapper + "." + field, item: index, member: member}, function, field)
						}
					}
				}
			}
		}
	}
}

func exportStringField(obj exportObject, field string) string {
	raw, _ := obj[field].(json.RawMessage)
	return rawString(raw)
}

func exportIndexField(obj exportObject, field, fallback string) string {
	if raw, ok := obj[field].(json.RawMessage); ok && common.GetJsonType(raw) == "number" {
		return strings.TrimSpace(string(raw))
	}
	return fallback
}

type siteRedactor map[string]struct{}

func newSiteRedactor(hosts []string) siteRedactor {
	result := make(siteRedactor)
	for _, host := range hosts {
		host = strings.TrimSpace(host)
		if addr, err := netip.ParseAddr(host); err == nil {
			result[addr.String()] = struct{}{}
			continue
		}
		if !strings.Contains(host, "://") && !strings.HasPrefix(host, "//") {
			host = "//" + host
		}
		if endpoint, err := url.Parse(host); err == nil && endpoint.Hostname() != "" {
			host = strings.ToLower(strings.TrimRight(endpoint.Hostname(), "."))
			if addr, err := netip.ParseAddr(host); err == nil {
				host = addr.String()
			}
			if host != "" {
				result[host] = struct{}{}
			}
		}
	}
	return result
}

var hostToken = regexp.MustCompile(`\[[A-Fa-f0-9:.]+\]|(?:[A-Fa-f0-9]{0,4}:){2,}[A-Fa-f0-9:.]+|[\pL\pN-]+(?:\.[\pL\pN-]+)*`)

const siteReplacement = "[site]"

type hostSpan struct{ start, end int }

func (r siteRedactor) spans(text string) []hostSpan {
	if len(r) == 0 {
		return nil
	}
	// Stringified tool JSON (including SSE arguments) may encode the same
	// hostname with Unicode escapes. Keep source offsets so only the host is
	// rewritten and the original JSON string and frame boundaries survive.
	decoded := text
	var offsets []int
	if strings.Contains(text, `\u00`) {
		var b strings.Builder
		for i := 0; i < len(text); {
			if strings.HasPrefix(text[i:], `\u00`) && i+6 <= len(text) {
				if n, err := strconv.ParseUint(text[i+4:i+6], 16, 8); err == nil && n < 128 {
					offsets = append(offsets, i)
					b.WriteByte(byte(n))
					i += 6
					continue
				}
			}
			offsets = append(offsets, i)
			b.WriteByte(text[i])
			i++
		}
		offsets = append(offsets, len(text))
		decoded = b.String()
	}

	var matches []hostSpan
	for _, loc := range hostToken.FindAllStringIndex(decoded, -1) {
		candidate := strings.ToLower(decoded[loc[0]:loc[1]])
		if addr, err := netip.ParseAddr(strings.Trim(candidate, "[]")); err == nil {
			candidate = addr.String()
		}
		for {
			if _, ok := r[candidate]; ok {
				start, end := loc[0], loc[1]
				if offsets != nil {
					start, end = offsets[start], offsets[end]
				}
				matches = append(matches, hostSpan{start, end})
				break
			}
			_, suffix, hasDot := strings.Cut(candidate, ".")
			if !hasDot {
				break
			}
			candidate = suffix
		}
	}
	return matches
}

func (r siteRedactor) text(text string) string {
	spans := r.spans(text)
	if len(spans) == 0 {
		return text
	}
	var result strings.Builder
	start := 0
	for _, span := range spans {
		result.WriteString(text[start:span.start])
		result.WriteString(siteReplacement)
		start = span.end
	}
	result.WriteString(text[start:])
	return result.String()
}

type maskedStreamText string

func (r siteRedactor) maskStreamText(fragments []streamText) {
	var joined strings.Builder
	for _, fragment := range fragments {
		joined.WriteString(fragment.text)
	}
	spans := r.spans(joined.String())
	offset := 0
	for _, fragment := range fragments {
		end := offset + len(fragment.text)
		cursor := offset
		var result strings.Builder
		for len(spans) > 0 && spans[0].start < end {
			span := spans[0]
			if span.start >= cursor {
				result.WriteString(fragment.text[cursor-offset : span.start-offset])
				result.WriteString(siteReplacement)
			}
			cursor = min(span.end, end)
			if end < span.end {
				break
			}
			spans = spans[1:]
		}
		result.WriteString(fragment.text[cursor-offset:])
		fragment.object[fragment.field] = maskedStreamText(result.String())
		offset = end
	}
}

func (r siteRedactor) encode(value any) json.RawMessage {
	if value == nil {
		return nil
	}
	data, err := common.Marshal(r.value(value))
	if err != nil {
		return nil
	}
	return data
}

func (r siteRedactor) value(value any) any {
	switch value := value.(type) {
	case exportObject:
		for key, child := range value {
			value[key] = r.value(child)
		}
	case []any:
		for i, child := range value {
			value[i] = r.value(child)
		}
	case json.RawMessage:
		if len(r) == 0 {
			return value
		}
		switch common.GetJsonType(value) {
		case "string":
			return r.text(rawString(value))
		case "array":
			var items []json.RawMessage
			if common.Unmarshal(value, &items) == nil {
				projected := make([]any, len(items))
				for i, child := range items {
					projected[i] = r.value(child)
				}
				return projected
			}
		case "object":
			var obj map[string]json.RawMessage
			if common.Unmarshal(value, &obj) == nil {
				// Keep both values if two distinct application keys redact to the
				// same label. Unchanged keys take priority over masked keys.
				projected := make(exportObject, len(obj))
				var maskedKeys []string
				for key, child := range obj {
					if r.text(key) == key {
						projected[key] = r.value(child)
					} else {
						maskedKeys = append(maskedKeys, key)
					}
				}
				slices.Sort(maskedKeys)
				for _, key := range maskedKeys {
					base := r.text(key)
					label := base
					for n := 2; ; n++ {
						if _, exists := projected[label]; !exists {
							break
						}
						label = base + "#" + strconv.Itoa(n)
					}
					projected[label] = r.value(obj[key])
				}
				return projected
			}
		}
	}
	return value
}
