package conversationtrace

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetTraceStore(t *testing.T) {
	t.Helper()
	previousDir := os.Getenv("CONVERSATION_TRACE_DIR")
	require.NoError(t, os.Setenv("CONVERSATION_TRACE_DIR", t.TempDir()))
	traceStore.Lock()
	traceStore.loaded = false
	traceStore.conversations = make(map[string]*Conversation)
	traceStore.summaries = make(map[string]Summary)
	traceStore.Unlock()
	t.Cleanup(func() {
		_ = os.Setenv("CONVERSATION_TRACE_DIR", previousDir)
		traceStore.Lock()
		traceStore.loaded = false
		traceStore.conversations = make(map[string]*Conversation)
		traceStore.summaries = make(map[string]Summary)
		traceStore.Unlock()
	})
}

func TestCaptureAppendsOnlyMessagesAfterConversationPrefix(t *testing.T) {
	resetTraceStore(t)
	firstBody := []byte(`{"model":"gpt-test","metadata":{"secret":"drop-me"},"messages":[{"role":"user","content":"visit https://app.example.com/a"}]}`)
	firstResponse := []byte(`{"choices":[{"message":{"role":"assistant","content":"hello"}}],"usage":{"drop-me":1}}`)
	capture := &Capture{userID: 7, username: "alice", group: "team", protocol: "chat", model: "gpt-test", body: firstBody, started: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), siteHosts: []string{"app.example.com"}}
	require.NoError(t, appendCapture(capture, firstResponse, "application/json"))

	capture.body = []byte(`{"model":"gpt-test","messages":[{"content":"visit https://app.example.com/a","role":"user"},{"role":"assistant","content":"hello"},{"role":"user","content":"run this tool","tool_calls":[{"id":"call_1","type":"function","function":{"name":"run","arguments":"{\"x\":1}"}}]},{"role":"tool","tool_call_id":"call_1","content":"done"}]}`)
	capture.started = capture.started.Add(time.Minute)
	secondResponse := []byte(`{"choices":[{"message":{"role":"assistant","content":"finished"}}]}`)
	require.NoError(t, appendCapture(capture, secondResponse, "application/json"))

	items, total, err := List(Query{Page: 1, PageSize: 10})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	trace, err := Get(items[0].ID)
	require.NoError(t, err)
	require.Len(t, trace.Events, 2)
	assert.Equal(t, 4, items[0].Messages)
	assert.Equal(t, 2, items[0].Turns)
	assert.Len(t, trace.Events[0].AddedMessages, 1)
	assert.Len(t, trace.Events[1].AddedMessages, 2)
	assert.Contains(t, string(trace.Events[1].AddedMessages[0]), "call_1")
	data, err := os.ReadFile(filepath.Join(TraceDirectory(), trace.ID+".json"))
	require.NoError(t, err)
	assert.Contains(t, string(data), "https://[site]/a")
	assert.NotContains(t, string(data), "app.example.com")
	assert.NotContains(t, string(data), "drop-me")
}

func TestCaptureKeepsResponsesStreamEventsInOrder(t *testing.T) {
	response := []byte("event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_next\"}}\n\nevent: response.output_item.added\ndata: {\"type\":\"response.output_item.added\",\"item\":{\"type\":\"function_call\",\"call_id\":\"call_1\",\"name\":\"run\",\"arguments\":\"{}\"}}\n\nevent: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_next\"}}\n\n")
	events := parseResponseEvents(response, "text/event-stream")
	require.Len(t, events, 3)
	assert.Equal(t, "response.created", events[0].Event)
	assert.Equal(t, "response.output_item.added", events[1].Event)
	assert.Equal(t, "response.completed", events[2].Event)
	assert.Equal(t, []string{"resp_next"}, extractResponseIDs(response, "text/event-stream"))
	var parsed map[string]json.RawMessage
	require.NoError(t, common.Unmarshal(events[1].Data, &parsed))
	assert.Contains(t, string(parsed["item"]), "call_1")
}

func TestUserExceptionsOverrideGroupsAndGlobalSwitch(t *testing.T) {
	settings := NormalizeSettings(Settings{Enabled: false, AllGroups: false, Groups: []string{"enabled"}, Models: []string{" test-model ", "test-model"}, AllowedUsers: []int{8, 8, 9, -1}, ExcludedUsers: []int{9, 9}})
	require.Equal(t, []string{"test-model"}, settings.Models)
	require.Equal(t, []int{8, 9}, settings.AllowedUsers)
	require.Equal(t, []int{9}, settings.ExcludedUsers)
	previousDir := os.Getenv("CONVERSATION_TRACE_DIR")
	require.NoError(t, os.Setenv("CONVERSATION_TRACE_DIR", t.TempDir()))
	encoded, err := common.Marshal(settings)
	require.NoError(t, err)
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previousSetting := common.OptionMap[SettingsOptionKey]
	common.OptionMap[SettingsOptionKey] = string(encoded)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if previousSetting == "" {
			delete(common.OptionMap, SettingsOptionKey)
		} else {
			common.OptionMap[SettingsOptionKey] = previousSetting
		}
		common.OptionMapRWMutex.Unlock()
		_ = os.Setenv("CONVERSATION_TRACE_DIR", previousDir)
	})
	assert.True(t, ShouldCapture(8, "disabled", "test-model"))
	assert.False(t, ShouldCapture(8, "enabled", "test-model-mini"))
	assert.False(t, ShouldCapture(9, "enabled", "test-model"))
	assert.False(t, ShouldCapture(10, "enabled", "test-model"))
	assert.False(t, ShouldCapture(10, "disabled", "test-model"))
}

func TestTraceSettingsWithoutSavedConfigReturnEmptyArrays(t *testing.T) {
	for _, raw := range []string{"", `{"enabled":true,"all_groups":"invalid"}`} {
		t.Run(raw, func(t *testing.T) {
			common.OptionMapRWMutex.Lock()
			previous := common.OptionMap
			common.OptionMap = map[string]string{SettingsOptionKey: raw}
			common.OptionMapRWMutex.Unlock()
			t.Cleanup(func() {
				common.OptionMapRWMutex.Lock()
				common.OptionMap = previous
				common.OptionMapRWMutex.Unlock()
			})

			data, err := common.Marshal(GetSettings())
			require.NoError(t, err)
			assert.JSONEq(t, `{"enabled":false,"mode":"conversation","all_groups":true,"groups":[],"models":[],"allowed_users":[],"excluded_users":[],"retention_days":30,"max_size_mb":1024}`, string(data))
		})
	}
}

func TestExportSanitizesConversationProjection(t *testing.T) {
	resetTraceStore(t)
	conversation := &Conversation{
		ID:       "c5cf3326-2d12-4773-810d-86849bc36d44",
		Protocol: "openai_responses",
		UserID:   99,
		Username: "private-user",
		Group:    "private-group",
		Events: []TraceEvent{{
			Request:  json.RawMessage(`{"model":"private-model","input":[{"role":"user","content":"Visit https://app.example.com/path and https://other.test"}],"temperature":0.5,"max_output_tokens":100,"metadata":{"secret":"x"}}`),
			Response: json.RawMessage(`{"id":"resp_1","object":"response","model":"private-model","usage":{"input_tokens":12},"output":[{"id":"msg_1","type":"message","role":"assistant","content":[{"type":"output_text","text":"hello API.App.Example.COM https://other.test"}]},{"id":"fc_1","type":"function_call","call_id":"call_1","name":"lookup","arguments":"{\"url\":\"https://api.app.example.com/x\"}"}],"error":{"message":"must not export"}}`),
			AddedMessages: []json.RawMessage{
				json.RawMessage(`{"role":"user","content":"hi app.example.com"}`),
				json.RawMessage(`{"role":"assistant","content":"calling","tool_calls":[{"id":"call_1","type":"function","function":{"name":"lookup","arguments":"{}"}}]}`),
			},
			ResponseEvents: []ResponseEvent{{Event: "response.output_text.delta", Data: json.RawMessage(`{"type":"response.output_text.delta","delta":"hello app.example.com","sequence_number":2,"response":{"id":"resp_1","usage":{"output_tokens":2}}}`)}},
			RequestID:      "site-request-id",
			StatusCode:     502,
			Error:          "private server failure",
		}},
	}
	traceStore.Lock()
	traceStore.conversations[conversation.ID] = conversation
	traceStore.summaries[conversation.ID] = Summary{ID: conversation.ID, UserID: conversation.UserID, Protocol: conversation.Protocol}
	traceStore.Unlock()

	exported, err := Export(conversation.ID, []string{"https://app.example.com"})
	require.NoError(t, err)
	encoded, err := common.Marshal(exported)
	require.NoError(t, err)
	output := string(encoded)
	assert.Equal(t, ExportVersion, exported.Version)
	assert.Equal(t, "openai_responses", exported.Protocol)
	assert.Contains(t, output, "hello [site]")
	assert.Contains(t, output, "call_1")
	assert.Contains(t, output, "https://other.test")
	assert.NotContains(t, output, "app.example.com")
	for _, forbidden := range []string{"private-user", "private-group", "private-model", "site-request-id", "private server failure", "input_tokens", "max_output_tokens", "temperature", "metadata", "must not export"} {
		assert.NotContains(t, output, forbidden)
	}
}

func TestProjectExportPreservesToolDataByProtocol(t *testing.T) {
	for _, tc := range []struct {
		protocol string
		request  string
		response string
		want     string
	}{
		{
			protocol: "openai",
			request:  `{"messages":[{"role":"assistant","reasoning_content":"checking","user":"gateway","tool_calls":[{"id":"call-1","type":"function","function":{"name":"lookup","arguments":{"location":{"usage":9007199254740993,"host":"https://app.example.com/a"}}}}]},{"role":"tool","tool_call_id":"call-1","content":{"metadata":{"app.example.com":"host key","[site]":"keep key","arbitrary":[]},"status":null}}],"tools":[{"type":"function","function":{"name":"lookup","parameters":{"type":"object","properties":{"location":{"default":{"model":"payload"}}},"required":["location"]}}}],"input":"foreign input","model":"internal-model","user":"internal-user"}`,
			response: `{"id":"chat-1","model":"internal-model","usage":{"total_tokens":18},"choices":[{"index":0,"finish_reason":"stop","logprobs":{"content":[{"token":"secret"}]},"message":{"role":"assistant","content":"done"}}]}`,
			want:     `{"version":1,"protocol":"openai","events":[{"request":{"messages":[{"role":"assistant","reasoning_content":"checking","tool_calls":[{"id":"call-1","type":"function","function":{"name":"lookup","arguments":{"location":{"usage":9007199254740993,"host":"https://[site]/a"}}}}]},{"role":"tool","tool_call_id":"call-1","content":{"metadata":{"[site]#2":"host key","[site]":"keep key","arbitrary":[]},"status":null}}],"tools":[{"type":"function","function":{"name":"lookup","parameters":{"type":"object","properties":{"location":{"default":{"model":"payload"}}},"required":["location"]}}}]},"response":{"id":"chat-1","choices":[{"index":0,"finish_reason":"stop","message":{"role":"assistant","content":"done"}}]}}]}`,
		},
		{
			protocol: "openai_responses",
			request:  `{"instructions":"Go to HTTPS://APP.EXAMPLE.COM.:8443/a and https://app.example.com.evil.test","previous_response_id":"prior.app.example.com","messages":[{"role":"system","content":"foreign messages"}],"metadata":{"secret":true},"input":[{"type":"item_reference","id":"prior.app.example.com"},{"type":"function_call_output","call_id":"call-2","output":{"arbitrary":{"usage":17,"parameters":[null,false]}}}]}`,
			response: `{"id":"prior.app.example.com","output":[{"type":"mcp_call","id":"item-2","name":"lookup","arguments":"{\"custom\":\"https://app\\u002eexample\\u002ecom\"}","output":"{\"model\":\"answer\"}"}],"service_tier":"default","usage":{"output_tokens":7}}`,
			want:     `{"version":1,"protocol":"openai_responses","events":[{"request":{"instructions":"Go to HTTPS://[site].:8443/a and https://app.example.com.evil.test","previous_response_id":"[site]","input":[{"type":"item_reference","id":"[site]"},{"type":"function_call_output","call_id":"call-2","output":{"arbitrary":{"usage":17,"parameters":[null,false]}}}]},"response":{"id":"[site]","output":[{"type":"mcp_call","id":"item-2","name":"lookup","arguments":"{\"custom\":\"https://[site]\"}","output":"{\"model\":\"answer\"}"}]}}]}`,
		},
		{
			protocol: "openai_responses_compaction",
			request:  `{"input":"Remember app.example.com","previous_response_id":"resp-3","model":"private","prompt_cache_key":"private"}`,
			response: `{"id":"compact-1","object":"response.compaction","output":[{"type":"compaction","id":"cmp-1","encrypted_content":"opaque_compaction","metadata":{"omit":true}},{"type":"message","role":"user","content":[{"type":"input_text","text":"previous turn"}]}],"usage":{"input_tokens":1}}`,
			want:     `{"version":1,"protocol":"openai_responses_compaction","events":[{"request":{"input":"Remember [site]","previous_response_id":"resp-3"},"response":{"id":"compact-1","output":[{"type":"compaction","id":"cmp-1","encrypted_content":"opaque_compaction"},{"type":"message","role":"user","content":[{"type":"input_text","text":"previous turn"}]}]}}]}`,
		},
	} {
		t.Run(tc.protocol, func(t *testing.T) {
			trace := &Conversation{Protocol: tc.protocol, ResponseIDs: []string{"prior.app.example.com"}, Events: []TraceEvent{{
				Request: json.RawMessage(tc.request), Response: json.RawMessage(tc.response),
			}}}
			exported := ProjectExport(trace, []string{"https://APP.example.com:8443/base"})
			data, err := common.Marshal(exported)
			require.NoError(t, err)
			assert.JSONEq(t, tc.want, string(data))
			if tc.protocol == "openai" {
				assert.Contains(t, string(data), "9007199254740993", "opaque JSON numbers must not lose precision")
			}
			assert.Equal(t, tc.request, string(trace.Events[0].Request))
			assert.Equal(t, tc.response, string(trace.Events[0].Response))
			assert.Equal(t, []string{"prior.app.example.com"}, trace.ResponseIDs)
		})
	}
}

func TestProjectExportRedactsSplitSSEDomains(t *testing.T) {
	for _, tc := range []struct {
		protocol string
		frames   []ResponseEvent
		want     []string
	}{
		{
			protocol: "openai",
			frames: []ResponseEvent{
				{Data: json.RawMessage(`{"id":"chat-1","model":"omit","choices":[{"index":0,"delta":{"content":"See https://app."}},{"index":1,"delta":{"content":"https://other."}}]}`)},
				{Data: json.RawMessage(`{"id":"chat-1","choices":[{"index":0,"delta":{"content":"example.com/play","reasoning_content":" app","tool_calls":[{"index":0,"id":"call-1","function":{"name":"lookup","arguments":"{\"location\":\"https://AP"}},{"index":1,"id":"call-2","function":{"name":"audit","arguments":"{\"location\":\"other."}}]}}]}`)},
				{Data: json.RawMessage(`{"id":"chat-1","choices":[{"index":1,"delta":{"content":"test"}},{"index":0,"delta":{"reasoning_content":".example.com","tool_calls":[{"index":1,"function":{"arguments":"test\"}"}},{"index":0,"function":{"arguments":"P.example.com/path\"}"}}]}}]}`)},
				{Data: json.RawMessage(`{"id":"chat-1","choices":[],"usage":{"total_tokens":5}}`)},
				{Raw: "[DONE]"},
			},
			want: []string{
				`{"id":"chat-1","choices":[{"index":0,"delta":{"content":"See https://[site]"}},{"index":1,"delta":{"content":"https://other."}}]}`,
				`{"id":"chat-1","choices":[{"index":0,"delta":{"content":"/play","reasoning_content":" [site]","tool_calls":[{"index":0,"id":"call-1","function":{"name":"lookup","arguments":"{\"location\":\"https://[site]"}},{"index":1,"id":"call-2","function":{"name":"audit","arguments":"{\"location\":\"other."}}]}}]}`,
				`{"id":"chat-1","choices":[{"index":1,"delta":{"content":"test"}},{"index":0,"delta":{"reasoning_content":"","tool_calls":[{"index":1,"function":{"arguments":"test\"}"}},{"index":0,"function":{"arguments":"/path\"}"}}]}}]}`,
			},
		},
		{
			protocol: "openai_responses",
			frames: []ResponseEvent{
				{Event: "response.output_text.delta", Data: json.RawMessage(`{"type":"response.output_text.delta","item_id":"msg-1","output_index":0,"content_index":0,"delta":"Contact APP","sequence_number":1,"obfuscation":"secret"}`)},
				{Event: "response.function_call_arguments.delta", Data: json.RawMessage(`{"type":"response.function_call_arguments.delta","item_id":"fc-1","delta":"{\"app\\u00"}`)},
				{Event: "response.output_text.delta", Data: json.RawMessage(`{"type":"response.output_text.delta","item_id":"msg-1","output_index":0,"content_index":1,"delta":"other.test"}`)},
				{Event: "response.output_text.delta", Data: json.RawMessage(`{"type":"response.output_text.delta","item_id":"msg-1","output_index":0,"content_index":0,"delta":".example.com!"}`)},
				{Event: "response.function_call_arguments.delta", Data: json.RawMessage(`{"type":"response.function_call_arguments.delta","item_id":"fc-1","delta":"2eexample.com\":6}"}`)},
				{Event: "response.completed", Data: json.RawMessage(`{"type":"response.completed","response":{"id":"resp-1","status":"completed","usage":{"secret":true}}}`)},
				{Event: "error", Data: json.RawMessage(`{"type":"error","message":"server error","code":"error"}`)},
				{Raw: "invalid app.example.com"},
				{Raw: "[DONE]"},
			},
			want: []string{
				`{"type":"response.output_text.delta","item_id":"msg-1","output_index":0,"content_index":0,"delta":"Contact [site]","sequence_number":1}`,
				`{"type":"response.function_call_arguments.delta","item_id":"fc-1","delta":"{\"[site]"}`,
				`{"type":"response.output_text.delta","item_id":"msg-1","output_index":0,"content_index":1,"delta":"other.test"}`,
				`{"type":"response.output_text.delta","item_id":"msg-1","output_index":0,"content_index":0,"delta":"!"}`,
				`{"type":"response.function_call_arguments.delta","item_id":"fc-1","delta":"\":6}"}`,
				`{"type":"response.completed","response":{"id":"resp-1","status":"completed"}}`,
			},
		},
	} {
		t.Run(tc.protocol, func(t *testing.T) {
			trace := &Conversation{Protocol: tc.protocol, Events: []TraceEvent{{ResponseEvents: tc.frames}}}
			original, err := common.Marshal(trace)
			require.NoError(t, err)
			exported := ProjectExport(trace, []string{"app.example.com"})
			require.Len(t, exported.Events, 1)
			stream := exported.Events[0].Stream
			require.Len(t, stream, len(tc.want)+1)
			for i, want := range tc.want {
				assert.Equal(t, tc.frames[i].Event, stream[i].Event)
				assert.JSONEq(t, want, string(stream[i].Data), "frame %d", i)
			}
			assert.Equal(t, ResponseEvent{Raw: "[DONE]"}, stream[len(stream)-1])
			unchanged, err := common.Marshal(trace)
			require.NoError(t, err)
			assert.JSONEq(t, string(original), string(unchanged))
		})
	}
}

func TestStreamMatchesExportAndSplitsUTF8Safely(t *testing.T) {
	resetTraceStore(t)
	conversation := &Conversation{
		ID:       "c5cf3326-2d12-4773-810d-86849bc36d44",
		Protocol: "openai",
		Events: []TraceEvent{{
			Request:  json.RawMessage(`{"messages":[{"role":"user","content":"你好"}]}`),
			Response: json.RawMessage(`{"id":"r1","choices":[{"message":{"role":"assistant","content":"` + strings.Repeat("答", streamChunkSize) + `"}}]}`),
		}},
	}
	traceStore.Lock()
	traceStore.conversations[conversation.ID] = conversation
	traceStore.Unlock()

	var records []StreamRecord
	err := Stream(context.Background(), conversation, nil, func(record StreamRecord) error {
		records = append(records, record)
		return nil
	})
	require.NoError(t, err)
	require.NotEmpty(t, records)
	assert.Equal(t, "start", records[0].Type)
	assert.Equal(t, len(conversation.Events), records[0].Total)
	assert.Equal(t, "end", records[len(records)-1].Type)
	var builder strings.Builder
	for _, record := range records {
		if record.Type == "chunk" {
			assert.LessOrEqual(t, len(record.Text), streamChunkSize)
			assert.True(t, utf8.ValidString(record.Text))
			builder.WriteString(record.Text)
		}
	}
	exported := ProjectExport(conversation, nil)
	want, err := common.Marshal(exported)
	require.NoError(t, err)
	assert.JSONEq(t, string(want), builder.String())
}

func TestStreamStopsWhenEmitterReturnsError(t *testing.T) {
	resetTraceStore(t)
	conversation := &Conversation{ID: "c5cf3326-2d12-4773-810d-86849bc36d44", Protocol: "openai", Events: []TraceEvent{{Request: json.RawMessage(`{"messages":[{"role":"user","content":"hello"}]}`)}}}
	traceStore.Lock()
	traceStore.conversations[conversation.ID] = conversation
	traceStore.Unlock()

	wantErr := errors.New("client disconnected")
	calls := 0
	err := Stream(context.Background(), conversation, nil, func(StreamRecord) error {
		calls++
		if calls == 2 {
			return wantErr
		}
		return nil
	})
	assert.ErrorIs(t, err, wantErr)
	assert.Equal(t, 2, calls)
}

func TestCaptureRejoinsResponsesAfterIntermediateHistoryRewrite(t *testing.T) {
	resetTraceStore(t)
	capture := &Capture{userID: 7, protocol: "openai_responses", started: time.Now().UTC()}
	firstBody := []byte(`{"input":[{"role":"user","content":"hello"}]}`)
	capture.body = firstBody
	require.NoError(t, appendCapture(capture, []byte(`{"id":"resp-1","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"answer"}]}]}`), "application/json"))
	// The next request drops the original system item and replays the prior
	// output plus a tool call. A strict whole-prefix match would create a
	// second trace; the bounded suffix must keep the same conversation.
	capture.started = capture.started.Add(time.Minute)
	capture.body = []byte(`{"input":[{"role":"user","content":"hello"},{"role":"assistant","content":"answer"},{"type":"function_call","call_id":"call-1","name":"lookup","arguments":"{}"},{"type":"function_call_output","call_id":"call-1","output":"ok"},{"role":"user","content":"next"}]}`)
	require.NoError(t, appendCapture(capture, []byte(`{"id":"resp-2","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"done"}]}]}`), "application/json"))
	items, total, err := List(Query{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	assert.Equal(t, 2, items[0].Events)
	assert.Equal(t, 2, items[0].Turns)
	assert.Equal(t, 1, items[0].ToolCalls)
}

func TestCaptureDoesNotMergeUnrelatedRepeatedPrompt(t *testing.T) {
	resetTraceStore(t)
	first := &Capture{userID: 7, protocol: "openai_responses", started: time.Now().UTC(), body: []byte(`{"input":"hello"}`)}
	require.NoError(t, appendCapture(first, []byte(`{"id":"resp-a","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"one"}]}]}`), "application/json"))
	second := &Capture{userID: 7, protocol: "openai_responses", started: first.started.Add(time.Minute), body: []byte(`{"input":"hello"}`)}
	require.NoError(t, appendCapture(second, []byte(`{"id":"resp-b","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"two"}]}]}`), "application/json"))
	_, total, err := List(Query{})
	require.NoError(t, err)
	assert.Equal(t, 2, total)
}

func TestCaptureAppendsChatAfterRewrittenToolArguments(t *testing.T) {
	resetTraceStore(t)
	capture := &Capture{userID: 7, protocol: "chat", started: time.Now().UTC()}
	capture.body = []byte(`{"messages":[{"role":"user","content":"hello"}]}`)
	require.NoError(t, appendCapture(capture, []byte(`{"choices":[{"message":{"role":"assistant","content":"answer"}}]}`), "application/json"))
	capture.started = capture.started.Add(time.Minute)
	capture.body = []byte(`{"messages":[{"role":"user","content":"hello"},{"role":"assistant","content":"answer"},{"role":"user","content":"use tool"},{"role":"assistant","content":"","tool_calls":[{"id":"call-1","type":"function","function":{"name":"lookup","arguments":"{}"}}]},{"role":"tool","tool_call_id":"call-1","content":"ok"}]}`)
	require.NoError(t, appendCapture(capture, []byte(`{"choices":[{"message":{"role":"assistant","content":"done"}}]}`), "application/json"))
	items, total, err := List(Query{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Equal(t, 2, items[0].Events)
}
