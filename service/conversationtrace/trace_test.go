package conversationtrace

import (
	"encoding/json"
	"os"
	"testing"
	"time"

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
	firstBody := []byte(`{"model":"gpt-test","messages":[{"role":"user","content":"hi"}]}`)
	firstResponse := []byte(`{"choices":[{"message":{"role":"assistant","content":"hello"}}]}`)
	require.NoError(t, appendCapture(&Capture{userID: 7, username: "alice", group: "team", protocol: "chat", model: "gpt-test", body: firstBody, started: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}, "r1", firstResponse, 200, "application/json", nil))

	secondBody := []byte(`{"model":"gpt-test","messages":[{"role":"user","content":"hi"},{"role":"assistant","content":"hello"},{"role":"user","content":"run this tool","tool_calls":[{"id":"call_1","type":"function","function":{"name":"run","arguments":"{\"x\":1}"}}]},{"role":"tool","tool_call_id":"call_1","content":"done"}]}`)
	secondResponse := []byte(`{"choices":[{"message":{"role":"assistant","content":"finished"}}]}`)
	require.NoError(t, appendCapture(&Capture{userID: 7, username: "alice", group: "team", protocol: "chat", model: "gpt-test", body: secondBody, started: time.Date(2026, 1, 1, 0, 1, 0, 0, time.UTC)}, "r2", secondResponse, 200, "application/json", nil))

	items, total, err := List(Query{Page: 1, PageSize: 10})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	trace, err := Get(items[0].ID)
	require.NoError(t, err)
	require.Len(t, trace.Events, 2)
	require.Len(t, trace.Messages, 5)
	assert.Len(t, trace.Events[0].AddedMessages, 1)
	assert.Len(t, trace.Events[1].AddedMessages, 2)
	assert.Contains(t, string(trace.Events[1].Request), "call_1")
	assert.Contains(t, string(trace.Messages[2]), "call_1")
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
	settings := NormalizeSettings(Settings{Enabled: false, AllGroups: false, Groups: []string{"enabled"}, AllowedUsers: []int{8, 8, -1}, ExcludedUsers: []int{9, 9}})
	require.Equal(t, []int{8}, settings.AllowedUsers)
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
	assert.True(t, ShouldCapture(8, "disabled"))
	assert.False(t, ShouldCapture(9, "enabled"))
	assert.False(t, ShouldCapture(10, "enabled"))
	assert.False(t, ShouldCapture(10, "disabled"))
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
			assert.JSONEq(t, `{"enabled":false,"all_groups":true,"groups":[],"allowed_users":[],"excluded_users":[],"retention_days":30,"max_size_mb":1024}`, string(data))
		})
	}
}
