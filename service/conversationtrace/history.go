package conversationtrace

import (
	"encoding/json"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// Only fingerprints are indexed. Keep the full conversation and provider IDs
// out of the list response, even when the caller can read the document.
type historyIndex struct {
	Thread    string   `json:"thread,omitempty"`
	Response  string   `json:"response,omitempty"`
	Calls     []string `json:"calls,omitempty"`
	Length    int      `json:"length,omitempty"`
	Digest    string   `json:"digest,omitempty"`
	HasOutput bool     `json:"has_output,omitempty"`
	Recent    []string `json:"recent,omitempty"`
}

type historyItem struct {
	key    string
	role   string
	calls  []string
	result string
}

type traceInput struct {
	items    []json.RawMessage
	parts    []historyItem
	prefixes []string
	ends     []int
	previous string
	thread   string
	compact  bool
	chat     bool
}

func inputHistory(body map[string]json.RawMessage, protocol, thread string) traceInput {
	request, _, _ := conversationShapes(protocol)
	in := traceInput{thread: thread, compact: protocol == "openai_responses_compaction", chat: request == exportChatRequest}
	if previous := rawString(body["previous_response_id"]); previous != "" {
		in.previous = matchKey([]byte(previous))
	}
	if conversation := body["conversation"]; len(conversation) != 0 {
		id := rawString(conversation)
		if common.GetJsonType(conversation) == "object" {
			var ref struct {
				ID string `json:"id"`
			}
			if common.Unmarshal(conversation, &ref) == nil {
				id = ref.ID
			}
		}
		if id != "" {
			in.thread = matchKey([]byte("conversation:" + id))
		}
	}
	if in.chat {
		in.items = extractMessages(body)
	} else if raw := body["input"]; common.GetJsonType(raw) == "string" {
		in.items = []json.RawMessage{raw}
	} else {
		_ = common.UnmarshalNoCopy(raw, &in.items)
	}
	var digest string
	for i, raw := range in.items {
		part := describeItem(raw)
		in.parts = append(in.parts, part)
		if part.key == "" {
			continue
		}
		digest = matchKey([]byte(digest + part.key))
		in.prefixes = append(in.prefixes, digest)
		in.ends = append(in.ends, i+1)
	}
	return in
}

// Clients often return a message as plain text instead of a one-element
// content array, and omit the provider's status, item ID and annotations.
func contentKey(raw json.RawMessage) []byte {
	if common.GetJsonType(raw) == "array" {
		var parts []struct {
			Type string          `json:"type"`
			Text json.RawMessage `json:"text"`
		}
		if common.UnmarshalNoCopy(raw, &parts) == nil && len(parts) == 1 && (parts[0].Type == "text" || parts[0].Type == "input_text" || parts[0].Type == "output_text") && len(parts[0].Text) > 0 {
			raw = parts[0].Text
		}
	}
	return canonicalMatchJSON(raw)
}

func describeItem(raw json.RawMessage) historyItem {
	if common.GetJsonType(raw) == "string" {
		return historyItem{role: "user", key: matchKey(append([]byte("user:"), contentKey(raw)...))}
	}
	var item struct {
		Type       string          `json:"type"`
		Role       string          `json:"role"`
		ID         string          `json:"id"`
		CallID     string          `json:"call_id"`
		ToolCallID string          `json:"tool_call_id"`
		Content    json.RawMessage `json:"content"`
		Text       json.RawMessage `json:"text"`
		Tools      []struct {
			ID string `json:"id"`
		} `json:"tool_calls"`
		Function json.RawMessage `json:"function_call"`
	}
	if common.UnmarshalNoCopy(raw, &item) != nil {
		return historyItem{key: matchKey(raw)}
	}
	p := historyItem{role: item.Role}
	switch {
	case item.Type == "reasoning":
		// Reasoning can be absent from a replay. Retain the original content in
		// the event, but never use it as the sole evidence for a continuation.
		return p
	case item.Type == "input_text" && item.Role == "":
		p.role = "user"
		item.Content = item.Text
	case strings.HasSuffix(item.Type, "_call_output") || item.Role == "tool":
		id := item.CallID
		if id == "" {
			id = item.ToolCallID
		}
		if id != "" {
			p.result = matchKey([]byte(id))
		}
	case strings.HasSuffix(item.Type, "_call"):
		id := item.CallID
		if id == "" {
			id = item.ID
		}
		if id != "" {
			p.calls = []string{matchKey([]byte(id))}
			p.key = matchKey([]byte(item.Type + ":" + id))
		} else {
			p.calls = []string{""}
		}
	}
	if item.Role == "assistant" {
		for _, tool := range item.Tools {
			id := ""
			if tool.ID != "" {
				id = matchKey([]byte(tool.ID))
			}
			p.calls = append(p.calls, id)
		}
		if len(item.Function) > 0 && string(item.Function) != "null" {
			p.calls = append(p.calls, "")
		}
	}
	if p.role != "" && p.role != "tool" && len(p.calls) == 0 && len(item.Content) > 0 {
		p.key = matchKey(append([]byte(p.role+":"), contentKey(item.Content)...))
	}
	if p.key == "" {
		p.key = matchKey(canonicalMatchJSON(raw))
	}
	return p
}

// outputHistory prefers a final snapshot, then item completions, then deltas.
// A streaming response can carry all three representations of one reply.
func outputHistory(event TraceEvent, chat bool) ([]historyItem, string) {
	if chat {
		message := buildChatAssistant(event.Response, event.ResponseEvents)
		if len(message) == 0 {
			return nil, ""
		}
		return []historyItem{describeItem(message)}, ""
	}
	var response struct {
		ID     string            `json:"id"`
		Output []json.RawMessage `json:"output"`
		Text   string            `json:"output_text"`
	}
	if len(event.Response) > 0 {
		_ = common.UnmarshalNoCopy(event.Response, &response)
	}
	var done map[int]json.RawMessage
	var deltas map[int]*strings.Builder
	var started map[int]json.RawMessage
	for _, frame := range event.ResponseEvents {
		if len(frame.Data) == 0 {
			continue
		}
		var f struct {
			Type     string          `json:"type"`
			Index    int             `json:"output_index"`
			Item     json.RawMessage `json:"item"`
			Delta    json.RawMessage `json:"delta"`
			Response json.RawMessage `json:"response"`
		}
		if common.UnmarshalNoCopy(frame.Data, &f) != nil {
			continue
		}
		if f.Type == "" {
			f.Type = frame.Event
		}
		if len(f.Response) > 0 {
			var snapshot struct {
				ID     string            `json:"id"`
				Output []json.RawMessage `json:"output"`
				Text   string            `json:"output_text"`
			}
			if common.UnmarshalNoCopy(f.Response, &snapshot) == nil {
				if snapshot.ID != "" {
					response.ID = snapshot.ID
				}
				if len(snapshot.Output) > 0 {
					response.Output = snapshot.Output
				}
				if snapshot.Text != "" {
					response.Text = snapshot.Text
				}
			}
		}
		switch f.Type {
		case "response.output_item.done":
			if done == nil {
				done = make(map[int]json.RawMessage)
			}
			done[f.Index] = f.Item
		case "response.output_item.added":
			if started == nil {
				started = make(map[int]json.RawMessage)
			}
			started[f.Index] = f.Item
		case "response.output_text.delta":
			if deltas == nil {
				deltas = make(map[int]*strings.Builder)
			}
			if deltas[f.Index] == nil {
				deltas[f.Index] = new(strings.Builder)
			}
			deltas[f.Index].WriteString(rawString(f.Delta))
		}
	}
	if len(response.Output) == 0 {
		if done == nil {
			done = make(map[int]json.RawMessage)
		}
		for i, text := range deltas {
			if len(done[i]) == 0 {
				done[i], _ = common.Marshal(map[string]string{"role": "assistant", "content": text.String()})
			}
		}
		for i, item := range started {
			if len(done[i]) == 0 {
				done[i] = item
			}
		}
		for _, i := range slices.Sorted(maps.Keys(done)) {
			response.Output = append(response.Output, done[i])
		}
	}
	if len(response.Output) == 0 && response.Text != "" {
		message, _ := common.Marshal(map[string]string{"role": "assistant", "content": response.Text})
		response.Output = []json.RawMessage{message}
	}
	var output []historyItem
	for _, raw := range response.Output {
		output = append(output, describeItem(raw))
	}
	key := ""
	if response.ID != "" {
		key = matchKey([]byte(response.ID))
	}
	return output, key
}

func (in traceInput) overlap(h *historyIndex) (offset, matched int) {
	if h == nil || h.Length == 0 {
		return 0, 0
	}
	if h.Length <= len(in.prefixes) && h.Digest == in.prefixes[h.Length-1] {
		return in.ends[h.Length-1], h.Length
	}
	// A request can append new messages after the previous assistant reply.
	// Search the stored bounded suffix anywhere in the input, ending before
	// the new messages, rather than requiring it to be the input's final items.
	if len(h.Recent) == 0 || len(in.parts) == 0 {
		return 0, 0
	}
	limit := min(len(h.Recent), len(in.parts), h.Length)
	for n := limit; n >= 2; n-- {
		foundOffset := 0
		matches := 0
		for end := n - 1; end < len(in.parts); end++ {
			start := end - n + 1
			if !slices.Equal(h.Recent[len(h.Recent)-n:], itemKeys(in.parts[start:end+1])) {
				continue
			}
			foundOffset = end + 1
			matches++
			if matches > 1 {
				break
			}
		}
		if matches == 1 {
			return foundOffset, n
		}
		if matches > 1 {
			return 0, 0
		}
	}
	return 0, 0
}

func itemKeys(items []historyItem) []string {
	keys := make([]string, len(items))
	for i, item := range items {
		keys[i] = item.key
	}
	return keys
}

// A shared cache key, model, first prompt or nearby timestamp is not a
// conversation ID. Refuse equally plausible matches instead of guessing.
func (in traceInput) match(userID int, protocol, model, group string, at time.Time, exclude string) string {
	best, score, tie := "", 0, false
	for id, s := range traceStore.summaries {
		h := s.History
		if id == exclude || s.UserID != userID || h == nil || s.CreatedAt.After(at) {
			continue
		}
		if s.Protocol != protocol && !(isResponses(protocol) && isResponses(s.Protocol)) {
			continue
		}
		if in.thread != "" && h.Thread != "" && in.thread != h.Thread {
			continue
		}
		if s.Group != group || s.Model != model {
			// Strong response/thread IDs can legitimately continue across a
			// model change. Content-based inference must stay within the same
			// captured group and model to avoid joining unrelated sessions.
			if in.previous == "" && (in.thread == "" || in.thread != h.Thread) {
				continue
			}
		}
		rank := 0
		_, overlap := in.overlap(h)
		switch {
		case in.previous != "":
			if h.Response != in.previous {
				continue
			}
			rank = 5
		case in.thread != "" && in.thread == h.Thread:
			rank = 4
		case len(in.parts) > 0 && in.parts[0].result != "" && slices.Contains(h.Calls, in.parts[0].result):
			rank = 3
		case overlap >= 2:
			rank = 2 + overlap
		case at.After(s.UpdatedAt.Add(24 * time.Hour)):
			continue
		default:
			continue
		}
		if rank > score {
			best, score, tie = id, rank, false
		} else if rank == score {
			tie = true
		}
	}
	if tie {
		return ""
	}
	return best
}

func isResponses(protocol string) bool {
	return protocol == "openai_responses" || protocol == "openai_responses_compaction"
}

func (in traceInput) advance(s *Summary, added []historyItem, output []historyItem, response string) {
	var state historyIndex
	if s.History != nil {
		state = *s.History
	}
	if in.thread != "" {
		state.Thread = in.thread
	}
	state.Response = response
	state.Calls = nil
	if in.compact && len(output) > 0 {
		state.Length = 0
		state.Digest = ""
		state.HasOutput = false
	}
	for _, parts := range [][]historyItem{added, output} {
		for _, part := range parts {
			if !in.compact {
				if part.role == "user" {
					s.Turns++
				}
				if part.role == "user" || part.role == "assistant" {
					s.Messages++
				}
				s.ToolCalls += len(part.calls)
			}
		}
	}
	if !in.compact || len(output) == 0 {
		state.extend(added)
	}
	state.extend(output)
	for _, part := range output {
		if part.key != "" {
			state.HasOutput = true
		}
		for _, call := range part.calls {
			if call != "" {
				state.Calls = append(state.Calls, call)
			}
		}
	}
	s.History = &state
}

func (h *historyIndex) extend(parts []historyItem) {
	for _, part := range parts {
		if part.key == "" {
			continue
		}
		h.Digest = matchKey([]byte(h.Digest + part.key))
		h.Length++
		h.Recent = append(h.Recent, part.key)
		if len(h.Recent) > 16 {
			h.Recent = append([]string(nil), h.Recent[len(h.Recent)-16:]...)
		}
	}
}

// addEvent is shared by new captures and the explicit legacy repair operation.
// A full-history request contributes only the suffix after the last reply.
func (in traceInput) addEvent(c *Conversation, s *Summary, event TraceEvent, body map[string]json.RawMessage, output []historyItem, responseKey string, r siteRedactor) {
	offset, _ := in.overlap(s.History)
	requestShape, _, messageShape := conversationShapes(c.Protocol)
	if in.chat {
		delete(body, "messages")
		for _, message := range in.items[offset:] {
			if projected := r.encode(projectExportValue(message, messageShape)); projected != nil {
				event.AddedMessages = append(event.AddedMessages, projected)
			}
		}
	} else if offset > 0 {
		body["input"], _ = common.Marshal(in.items[offset:])
	}
	raw, _ := common.Marshal(body)
	event.Request = r.encode(projectExportValue(raw, requestShape))
	if len(event.AddedMessages)+len(event.Request)+len(event.Response)+len(event.ResponseEvents) == 0 {
		return
	}
	in.advance(s, in.parts[offset:], output, responseKey)
	c.Events = append(c.Events, event)
}
