package conversationtrace

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type writerCapture struct {
	gin.ResponseWriter
	body []byte
}

func (w *writerCapture) Write(data []byte) (int, error) {
	w.body = append(w.body, data...)
	return len(data), nil
}

func (w *writerCapture) WriteString(data string) (int, error) {
	return w.Write([]byte(data))
}

func TestCaptureResponseWriterKeepsOrderAndMarksTruncation(t *testing.T) {
	base := &writerCapture{}
	w := NewCaptureResponseWriter(base)
	w.maxBytes = 8
	n, err := w.WriteString("event: one\n")
	require.NoError(t, err)
	assert.Equal(t, len("event: one\n"), n)
	assert.Equal(t, []byte("event: one\n"), base.body)
	assert.Equal(t, "event: o", string(w.CapturedBytes()))
	assert.True(t, w.Truncated())
	_, err = w.WriteString("ignored")
	require.NoError(t, err)
	assert.Equal(t, "event: o", string(w.CapturedBytes()))
}

func TestCaptureSettingsNormalizationClampsStorageAndRetention(t *testing.T) {
	settings := NormalizeSettings(Settings{
		Enabled:       true,
		AllGroups:     false,
		Groups:        []string{" beta ", "beta", "", "alpha"},
		AllowedUsers:  []int{0, -1, 4, 4},
		ExcludedUsers: []int{9, 9},
		RetentionDays: 0,
		MaxSizeMB:     16,
	})
	assert.Equal(t, []string{"alpha", "beta"}, settings.Groups)
	assert.Equal(t, []int{4}, settings.AllowedUsers)
	assert.Equal(t, []int{9}, settings.ExcludedUsers)
	assert.Equal(t, 30, settings.RetentionDays)
	assert.Equal(t, 1024, settings.MaxSizeMB)
	settings.RetentionDays = 9999
	settings.MaxSizeMB = 1 << 30
	normalized := NormalizeSettings(settings)
	assert.Equal(t, 3650, normalized.RetentionDays)
	assert.Equal(t, 1_048_576, normalized.MaxSizeMB)
}

func TestCaptureOnlyRecordsAllowedGroupAndHandlesMissingIndex(t *testing.T) {
	resetTraceStore(t)
	previous := GetSettings()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		delete(common.OptionMap, SettingsOptionKey)
		common.OptionMapRWMutex.Unlock()
		_ = previous
	})
	settings := Settings{Enabled: true, AllGroups: false, Groups: []string{"allowed"}, RetentionDays: 30, MaxSizeMB: 1024}
	raw, err := common.Marshal(settings)
	require.NoError(t, err)
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	common.OptionMap[SettingsOptionKey] = string(raw)
	common.OptionMapRWMutex.Unlock()
	assert.False(t, ShouldCapture(1, "other", "example-model"))
	assert.True(t, ShouldCapture(1, "allowed", "example-model"))
	assert.NoError(t, appendCapture(&Capture{userID: 1, group: "allowed", protocol: "chat", body: []byte(`{"messages":[{"role":"user","content":"x"}]}`)}, []byte(`{"ok":true}`), "application/json"))
	items, total, err := List(Query{Page: 1, PageSize: 10})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	assert.Equal(t, "chat", items[0].Protocol)
}

func restartTraceStore() {
	traceStore.Lock()
	defer traceStore.Unlock()
	traceStore.loaded = false
	clear(traceStore.conversations)
	clear(traceStore.summaries)
}

// Write the v1 index without any modern count or history fields. Responses
// traces previously reported zero messages even for full input snapshots.
func writeLegacyTraces(t *testing.T, traces []Conversation) {
	t.Helper()
	index := make(map[string]any)
	for _, c := range traces {
		c.Version = 1
		data, err := common.Marshal(c)
		require.NoError(t, err)
		require.NoError(t, os.WriteFile(filepath.Join(traceDir(), c.ID+".json"), data, 0600))
		index[c.ID] = map[string]any{
			"id": c.ID, "user_id": c.UserID, "protocol": c.Protocol,
			"created_at": c.CreatedAt, "updated_at": c.UpdatedAt,
			"events": len(c.Events), "messages": len(c.Messages), "size": len(data),
		}
	}
	data, err := common.Marshal(index)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(traceDir(), traceIndexName), data, 0600))
}

func TestCleanupUsesActualFileSizesAcrossTheFullIndex(t *testing.T) {
	resetTraceStore(t)
	const total = 53
	traces := make([]Conversation, total)
	for i := range traces {
		traces[i] = Conversation{ID: fmt.Sprintf("00000000-0000-4000-8000-%012d", i), UserID: i + 1}
	}
	writeLegacyTraces(t, traces)
	var size int64
	for i, trace := range traces {
		// Include files both below and above 1 MiB: cleanup must not apply a size cutoff.
		length := int64(i)
		if i >= 50 {
			length = int64(1048576 + i - 50)
		}
		require.NoError(t, os.Truncate(filepath.Join(traceDir(), trace.ID+".json"), length))
		size += length
	}
	operator := CleanupOperator{UserID: 1, SessionID: "root"}
	preview, err := PreviewCleanup(t.Context(), operator)
	require.NoError(t, err)
	assert.Equal(t, total, preview.Count)
	assert.Equal(t, size, preview.Size)
	result, err := Cleanup(operator, preview.Token)
	require.NoError(t, err)
	assert.Equal(t, CleanupResult{Deleted: total, Size: size}, result)
	for _, trace := range traces {
		assert.NoFileExists(t, filepath.Join(traceDir(), trace.ID+".json"))
	}
	restartTraceStore()
	items, totalItems, err := List(Query{})
	require.NoError(t, err)
	assert.Equal(t, 0, totalItems)
	assert.Empty(t, items)
}

func TestCleanupSkipsChangesAndNewCaptures(t *testing.T) {
	resetTraceStore(t)
	traces := make([]Conversation, 5)
	paths := make([]string, len(traces))
	for i := range traces {
		traces[i] = Conversation{ID: fmt.Sprintf("00000000-0000-4000-8000-%012d", i), UserID: 1}
		paths[i] = filepath.Join(traceDir(), traces[i].ID+".json")
	}
	writeLegacyTraces(t, traces)
	operator := CleanupOperator{UserID: 1, SessionID: "root"}
	preview, err := PreviewCleanup(t.Context(), operator)
	require.NoError(t, err)
	require.Equal(t, 5, preview.Count)
	_, err = Cleanup(CleanupOperator{UserID: 2, SessionID: operator.SessionID}, preview.Token)
	require.ErrorIs(t, err, ErrCleanupExpired)

	info, err := os.Stat(paths[0])
	require.NoError(t, err)
	require.NoError(t, os.Truncate(paths[0], 1048576))
	later := info.ModTime().Add(time.Hour)
	require.NoError(t, os.Chtimes(paths[1], later, later))
	// Same size and mtime, but a newly replaced file must also survive.
	original, err := os.Stat(paths[2])
	require.NoError(t, err)
	require.NoError(t, writeAtomic(paths[2], make([]byte, original.Size()), 0600))
	require.NoError(t, os.Chtimes(paths[2], original.ModTime(), original.ModTime()))
	require.NoError(t, os.Remove(paths[3]))
	require.NoError(t, os.Symlink(paths[1], paths[3]))
	newTrace := Conversation{ID: "00000000-0000-4000-8000-000000000005", UserID: 2}
	traceStore.Lock()
	err = storeConversationLocked(&newTrace, Summary{})
	traceStore.Unlock()
	require.NoError(t, err)

	result, err := Cleanup(operator, preview.Token)
	require.NoError(t, err)
	assert.Equal(t, CleanupResult{Deleted: 1, Size: info.Size(), Skipped: 4}, result)
	assert.NoFileExists(t, paths[4])
	for _, path := range paths[:4] {
		assert.FileExists(t, path)
	}
	restartTraceStore()
	_, total, err := List(Query{})
	require.NoError(t, err)
	assert.Equal(t, 5, total)
	_, err = Get(newTrace.ID)
	require.NoError(t, err)
}

func TestCleanupExpiredPreviewAndFailedRemovalPreserveTrace(t *testing.T) {
	resetTraceStore(t)
	capture := &Capture{userID: 1, protocol: "chat", body: []byte(`{"messages":[{"role":"user","content":"keep"}]}`), started: time.Now()}
	require.NoError(t, appendCapture(capture, []byte(`{"ok":true}`), "application/json"))
	items, _, err := List(Query{})
	require.NoError(t, err)
	require.Len(t, items, 1)
	id := items[0].ID
	operator := CleanupOperator{UserID: 1, SessionID: "root"}
	preview, err := PreviewCleanup(t.Context(), operator)
	require.NoError(t, err)
	plan, ok, err := cleanupPlans.Get(preview.Token)
	require.NoError(t, err)
	require.True(t, ok)
	cleanupPlans.SetWithTTL(preview.Token, plan, -time.Second)
	_, err = Cleanup(operator, preview.Token)
	require.ErrorIs(t, err, ErrCleanupExpired)
	assert.FileExists(t, filepath.Join(traceDir(), id+".json"))

	if os.Geteuid() > 0 {
		preview, err = PreviewCleanup(t.Context(), operator)
		require.NoError(t, err)
		require.NoError(t, os.Chmod(traceDir(), 0500))
		result, err := Cleanup(operator, preview.Token)
		require.NoError(t, os.Chmod(traceDir(), 0700))
		require.NoError(t, err)
		assert.Equal(t, CleanupResult{Failed: 1}, result)
		_, err = Get(id)
		require.NoError(t, err)
		_, err = Cleanup(operator, preview.Token)
		require.ErrorIs(t, err, ErrCleanupExpired)
	}
	preview, err = PreviewCleanup(t.Context(), operator)
	require.NoError(t, err)
	// Racing confirmations must consume the same preview only once.
	type attempt struct {
		result CleanupResult
		err    error
	}
	attempts := make(chan attempt, 2)
	for range 2 {
		go func() {
			result, err := Cleanup(operator, preview.Token)
			attempts <- attempt{result, err}
		}()
	}
	assert.ElementsMatch(t, []attempt{
		{result: CleanupResult{Deleted: 1, Size: items[0].Size}},
		{err: ErrCleanupExpired},
	}, []attempt{<-attempts, <-attempts})
	assert.NotContains(t, traceStore.conversations, id)
	_, err = Get(id)
	assert.ErrorIs(t, err, os.ErrNotExist)
}

func TestReconcileLegacyResponsesAcrossFullIndexAndRestarts(t *testing.T) {
	resetTraceStore(t)
	start := time.Now().UTC().Add(-time.Hour)
	traces := make([]Conversation, MaxBatchSize+2)
	for i := range traces {
		at := start.Add(time.Duration(i) * time.Second)
		id := fmt.Sprintf("00000000-0000-4000-8000-%012d", i)
		traces[i] = Conversation{ID: id, UserID: 100 + i, Protocol: "openai_responses", CreatedAt: at, UpdatedAt: at,
			Events: []TraceEvent{{ID: id, CreatedAt: at, Request: []byte(`{"input":"hello"}`), Response: []byte(`{"output_text":"ok"}`)}},
		}
	}
	// Put the parent near the end of the index. A full scan must still find it,
	// while a same-content record from a different user must remain separate.
	parent, other, child := &traces[MaxBatchSize-1], &traces[MaxBatchSize], &traces[MaxBatchSize+1]
	parent.UserID, other.UserID, child.UserID = 7, 8, 7
	parent.Events[0].Response = []byte(`{"id":"r1","output":[{"type":"function_call","call_id":"call_1","name":"find","arguments":"{}"}]}`)
	for _, c := range []*Conversation{other, child} {
		c.Events[0].Request = []byte(`{"input":[{"role":"user","content":"hello"},{"type":"function_call","call_id":"call_1","name":"find","arguments":"{}"},{"type":"function_call_output","call_id":"call_1","output":"result"}]}`)
	}
	other.Events[0].Response = []byte(`{"output_text":"private"}`)
	writeLegacyTraces(t, traces)
	_, all, before, err := ListWithStats(Query{UserID: 7})
	require.NoError(t, err)
	assert.Equal(t, len(traces), all.Pending)
	assert.Equal(t, 2, before.Pending)
	assert.Zero(t, before.Messages)

	result, err := Reconcile(t.Context(), nil)
	require.NoError(t, err)
	require.Equal(t, ReconcileResult{Scanned: len(traces), Merged: 1}, result)
	restartTraceStore()
	result, err = Reconcile(t.Context(), nil)
	require.NoError(t, err)
	require.Equal(t, ReconcileResult{}, result)
	items, all, stats, err := ListWithStats(Query{UserID: 7})
	require.NoError(t, err)
	assert.Zero(t, all.Pending)
	assert.Equal(t, len(traces)-1, all.Conversations)
	require.Len(t, items, 1)
	assert.Equal(t, Stats{Conversations: 1, Events: 2, Turns: 1, Messages: 2, ToolCalls: 1, Size: items[0].Size}, stats)

	restartTraceStore()
	result, err = Reconcile(t.Context(), nil)
	require.NoError(t, err)
	assert.Equal(t, ReconcileResult{}, result)
	again, after, filtered, err := ListWithStats(Query{UserID: 7})
	require.NoError(t, err)
	assert.Equal(t, items, again)
	assert.Equal(t, all, after)
	assert.Equal(t, stats, filtered)
	merged, err := Get(items[0].ID)
	require.NoError(t, err)
	require.Len(t, merged.Events, 2)
	assert.Equal(t, parent.Events[0].ID, merged.Events[0].ID)
	assert.Equal(t, child.Events[0].ID, merged.Events[1].ID)
	assert.JSONEq(t, `{"input":[{"type":"function_call_output","call_id":"call_1","output":"result"}]}`, string(merged.Events[1].Request))
	isolated, err := Get(other.ID)
	require.NoError(t, err)
	assert.Equal(t, 8, isolated.UserID)
	require.Len(t, isolated.Events, 1)
	assert.JSONEq(t, string(other.Events[0].Request), string(isolated.Events[0].Request))
	assert.JSONEq(t, string(other.Events[0].Response), string(isolated.Events[0].Response))
}

func TestCaptureEvictsLeastRecentlyUpdatedTraceWhenOverCapacity(t *testing.T) {
	resetTraceStore(t)
	common.OptionMapRWMutex.Lock()
	previous := common.OptionMap
	common.OptionMap = map[string]string{SettingsOptionKey: `{"max_size_mb":64,"retention_days":30}`}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previous
		common.OptionMapRWMutex.Unlock()
	})
	now := time.Now().UTC()
	active := Conversation{ID: "00000000-0000-4000-8000-000000000001", UserID: 1, Protocol: "openai_responses", CreatedAt: now.Add(-3 * time.Hour), UpdatedAt: now.Add(-time.Minute)}
	idle := Conversation{ID: "00000000-0000-4000-8000-000000000002", UserID: 2, Protocol: "openai_responses", CreatedAt: now.Add(-2 * time.Hour), UpdatedAt: now.Add(-time.Hour)}
	writeLegacyTraces(t, []Conversation{active, idle})
	_, total, err := List(Query{})
	require.NoError(t, err)
	require.Equal(t, 2, total)
	// Fill the indexed budget exactly, without allocating 64 MiB of bodies.
	traceStore.Lock()
	for id, s := range traceStore.summaries {
		s.Size = 32 << 20
		traceStore.summaries[id] = s
	}
	traceStore.Unlock()
	require.NoError(t, appendCapture(&Capture{userID: 3, protocol: "openai_responses", started: now, body: []byte(`{"input":"new"}`)}, []byte(`{"output_text":"ok"}`), "application/json"))
	restartTraceStore()
	items, total, err := List(Query{})
	require.NoError(t, err)
	require.Equal(t, 2, total)
	require.Len(t, items, 2)
	assert.Equal(t, 3, items[0].UserID)
	assert.Equal(t, active.ID, items[1].ID)
	assert.NoFileExists(t, filepath.Join(traceDir(), idle.ID+".json"))
	_, err = Get(active.ID)
	require.NoError(t, err)
}

func TestResponsesContinueThroughCompactionAfterReload(t *testing.T) {
	resetTraceStore(t)
	capture := &Capture{userID: 7, protocol: "openai_responses", started: time.Now().UTC(), siteHosts: []string{"gateway.example"}, body: []byte(`{"input":"first"}`)}
	require.NoError(t, appendCapture(capture, []byte(`{"id":"resp_1","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"gateway.example"}]}]}`), "application/json"))
	restartTraceStore()
	capture.protocol = "openai_responses_compaction"
	capture.body = []byte(`{"previous_response_id":"resp_1","input":"compact"}`)
	require.NoError(t, appendCapture(capture, []byte(`{"id":"cmp_1","output":[{"type":"compaction","encrypted_content":"opaque"}]}`), "application/json"))
	capture.protocol = "openai_responses"
	capture.body = []byte(`{"previous_response_id":"cmp_1","input":[{"type":"function_call_output","call_id":"call_1","output":"done"}]}`)
	require.NoError(t, appendCapture(capture, []byte(`{"id":"resp_2","output":[]}`), "application/json"))
	items, total, err := List(Query{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	trace, err := Export(items[0].ID, []string{"gateway.example"})
	require.NoError(t, err)
	require.Len(t, trace.Events, 3)
	data, err := common.Marshal(trace)
	require.NoError(t, err)
	assert.Contains(t, string(data), "opaque")
	assert.Contains(t, string(data), "call_1")
	assert.Contains(t, string(data), "[site]")
	assert.NotContains(t, string(data), "gateway.example")
	capture.userID = 8
	require.NoError(t, appendCapture(capture, []byte(`{"id":"other","output":[]}`), "application/json"))
	_, total, err = List(Query{})
	require.NoError(t, err)
	assert.Equal(t, 2, total, "response IDs must never join different users")
}

func TestResponsesFullHistoryAndToolsAreDeltas(t *testing.T) {
	resetTraceStore(t)
	capture := &Capture{userID: 7, protocol: "openai_responses", started: time.Now().UTC()}
	for _, pair := range []struct{ body, response string }{
		{`{"input":"hello"}`, `{"id":"r1","output":[{"type":"function_call","id":"fc_1","call_id":"call_1","name":"find","arguments":"{}","status":"completed"}]}`},
		{`{"input":[{"role":"user","content":[{"type":"input_text","text":"hello"}]},{"type":"function_call","call_id":"call_1","name":"find","arguments":"{}"},{"type":"function_call_output","call_id":"call_1","output":"result"}]}`, `{"id":"r2","output":[{"id":"msg_2","type":"message","role":"assistant","content":[{"type":"output_text","annotations":[],"text":"done"}]}]}`},
		{`{"input":[{"role":"user","content":"hello"},{"type":"function_call","call_id":"call_1","name":"find","arguments":"{}"},{"type":"function_call_output","call_id":"call_1","output":"result"},{"role":"assistant","content":"done"},{"role":"user","content":"next"}]}`, `{"id":"r3","output":[{"role":"assistant","content":"yes"}]}`},
	} {
		capture.body = []byte(pair.body)
		require.NoError(t, appendCapture(capture, []byte(pair.response), "application/json"))
	}
	items, total, err := List(Query{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Equal(t, 3, items[0].Events)
	assert.Equal(t, 4, items[0].Messages)
	assert.Equal(t, 2, items[0].Turns)
	assert.Equal(t, 1, items[0].ToolCalls)
	exported, err := Export(items[0].ID, nil)
	require.NoError(t, err)
	require.Len(t, exported.Events, 3)
	assert.JSONEq(t, `{"input":[{"type":"function_call_output","call_id":"call_1","output":"result"}]}`, string(exported.Events[1].Request))
	assert.JSONEq(t, `{"input":[{"role":"user","content":"next"}]}`, string(exported.Events[2].Request))
}

func TestCaptureHistoryReconcileIsIdempotent(t *testing.T) {
	resetTraceStore(t)
	fixtures := []Conversation{
		{Version: 1, ID: "5d49e6f0-e6f3-4d16-8c0f-511e6339fa01", UserID: 7, Username: "alice", Group: "team", Protocol: "openai_responses", CreatedAt: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), UpdatedAt: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), Events: []TraceEvent{{ID: "event-1", Request: json.RawMessage(`{"input":[{"type":"message","role":"user","content":"hello"}]}`), Response: json.RawMessage(`{"id":"resp-1","output":[{"type":"message","role":"assistant","content":"answer"}]}`)}}},
		{Version: 1, ID: "5d49e6f0-e6f3-4d16-8c0f-511e6339fa02", UserID: 7, Username: "alice", Group: "team", Protocol: "openai_responses", CreatedAt: time.Date(2026, 1, 1, 0, 1, 0, 0, time.UTC), UpdatedAt: time.Date(2026, 1, 1, 0, 1, 0, 0, time.UTC), Events: []TraceEvent{{ID: "event-2", Request: json.RawMessage(`{"input":[{"type":"message","role":"user","content":"hello"},{"type":"message","role":"assistant","content":"answer"},{"type":"function_call","call_id":"call-1","name":"find","arguments":"{}"},{"type":"function_call_output","call_id":"call-1","output":"result"},{"type":"message","role":"assistant","content":"done"},{"type":"message","role":"user","content":"follow up"}]}`), Response: json.RawMessage(`{"id":"resp-2","output":[{"type":"message","role":"assistant","content":"final"}]}`)}}},
		{Version: 1, ID: "5d49e6f0-e6f3-4d16-8c0f-511e6339fa03", UserID: 8, Username: "bob", Group: "team", Protocol: "openai_responses", CreatedAt: time.Date(2026, 1, 1, 0, 2, 0, 0, time.UTC), UpdatedAt: time.Date(2026, 1, 1, 0, 2, 0, 0, time.UTC), Events: []TraceEvent{{ID: "event-3", Request: json.RawMessage(`{"input":[{"type":"message","role":"user","content":"hello"}]}`), Response: json.RawMessage(`{"id":"resp-3","output":[{"type":"message","role":"assistant","content":"other"}]}`)}}},
	}
	for _, c := range fixtures {
		payload, err := common.Marshal(c)
		require.NoError(t, err)
		require.NoError(t, writeAtomic(filepath.Join(traceDir(), c.ID+".json"), payload, 0600))
		traceStore.summaries[c.ID] = Summary{ID: c.ID, UserID: c.UserID, Username: c.Username, Group: c.Group, Protocol: c.Protocol, CreatedAt: c.CreatedAt, UpdatedAt: c.UpdatedAt, Events: len(c.Events), Size: int64(len(payload))}
	}
	require.NoError(t, saveIndexLocked())
	first, err := Reconcile(context.Background(), []string{"gateway.example"})
	require.NoError(t, err)
	require.Equal(t, ReconcileResult{Scanned: 3, Merged: 1}, first)
	items, all, filtered, err := ListWithStats(Query{UserID: 7})
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, 5, items[0].Messages)
	assert.Equal(t, 2, items[0].Turns)
	assert.Equal(t, 1, items[0].ToolCalls)
	assert.Equal(t, 2, all.Conversations)
	assert.Equal(t, 1, filtered.Conversations)
	before, err := os.ReadFile(filepath.Join(traceDir(), items[0].ID+".json"))
	require.NoError(t, err)
	second, err := Reconcile(context.Background(), nil)
	require.NoError(t, err)
	assert.Equal(t, ReconcileResult{}, second)
	after, err := os.ReadFile(filepath.Join(traceDir(), items[0].ID+".json"))
	require.NoError(t, err)
	assert.Equal(t, before, after)
}

func TestReconcileMergesCountedDuplicatesWithoutMergingUnrelatedRecords(t *testing.T) {
	resetTraceStore(t)
	now := time.Now().UTC()
	first := Conversation{Version: traceVersion, ID: "10000000-0000-4000-8000-000000000001", UserID: 7, Group: "team", Model: "gpt-test", Protocol: "openai_responses", CreatedAt: now, UpdatedAt: now,
		Events: []TraceEvent{{ID: "e1", CreatedAt: now, Request: json.RawMessage(`{"input":[{"role":"user","content":"hello"}]}`), Response: json.RawMessage(`{"id":"resp-1","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"answer"}]}]}`)}}}
	second := Conversation{Version: traceVersion, ID: "10000000-0000-4000-8000-000000000002", UserID: 7, Group: "team", Model: "gpt-test", Protocol: "openai_responses", CreatedAt: now.Add(time.Minute), UpdatedAt: now.Add(time.Minute),
		Events: []TraceEvent{{ID: "e2", CreatedAt: now.Add(time.Minute), Request: json.RawMessage(`{"input":[{"role":"user","content":"hello"},{"role":"assistant","content":"answer"},{"role":"user","content":"follow up"}]}`), Response: json.RawMessage(`{"id":"resp-2","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"done"}]}]}`)}}}
	unrelated := Conversation{Version: traceVersion, ID: "10000000-0000-4000-8000-000000000003", UserID: 8, Group: "team", Model: "gpt-test", Protocol: "openai_responses", CreatedAt: now.Add(2 * time.Minute), UpdatedAt: now.Add(2 * time.Minute),
		Events: []TraceEvent{{ID: "e3", CreatedAt: now.Add(2 * time.Minute), Request: json.RawMessage(`{"input":[{"role":"user","content":"hello"}]}`), Response: json.RawMessage(`{"id":"resp-3","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"other"}]}]}`)}}}
	for _, c := range []*Conversation{&first, &second, &unrelated} {
		require.NoError(t, storeConversationLocked(c, Summary{ID: c.ID, UserID: c.UserID, Group: c.Group, Model: c.Model, Protocol: c.Protocol, CreatedAt: c.CreatedAt, UpdatedAt: c.UpdatedAt, Counted: true}))
	}
	require.NoError(t, saveIndexLocked())
	result, err := Reconcile(t.Context(), nil)
	require.NoError(t, err)
	assert.Equal(t, ReconcileResult{Scanned: 3, Merged: 1}, result)
	items, total, err := List(Query{})
	require.NoError(t, err)
	assert.Equal(t, 2, total)
	require.Len(t, items, 2)
	_, err = Get(unrelated.ID)
	require.NoError(t, err)
}

func TestFilterOptionsBeforeFirstCapture(t *testing.T) {
	resetTraceStore(t)
	options, err := FilterOptions()
	require.NoError(t, err)
	data, err := common.Marshal(options)
	require.NoError(t, err)
	assert.JSONEq(t, `{"models":[],"groups":[],"protocols":[],"users":[]}`, string(data))
}

func TestListFiltersByMinimumTurnsAndToolCalls(t *testing.T) {
	resetTraceStore(t)
	now := time.Now().UTC()
	traces := []Summary{
		{ID: "00000000-0000-4000-8000-000000000001", UserID: 1, Turns: 1, ToolCalls: 0, Counted: true, UpdatedAt: now},
		{ID: "00000000-0000-4000-8000-000000000002", UserID: 1, Turns: 3, ToolCalls: 1, Counted: true, UpdatedAt: now.Add(time.Second)},
		{ID: "00000000-0000-4000-8000-000000000003", UserID: 1, Turns: 2, ToolCalls: 2, Counted: true, UpdatedAt: now.Add(2 * time.Second)},
	}
	traceStore.Lock()
	for _, summary := range traces {
		traceStore.summaries[summary.ID] = summary
	}
	err := saveIndexLocked()
	traceStore.Unlock()
	require.NoError(t, err)

	items, total, err := List(Query{MinTurns: 2, MinToolCalls: 1})
	require.NoError(t, err)
	require.Equal(t, 2, total)
	require.Len(t, items, 2)
	assert.Equal(t, traces[2].ID, items[0].ID)
	assert.Equal(t, traces[1].ID, items[1].ID)

	items, total, err = List(Query{MinTurns: 2, MinToolCalls: 0, Page: 2, PageSize: 1})
	require.NoError(t, err)
	assert.Equal(t, 2, total)
	require.Len(t, items, 1)
	assert.Equal(t, traces[1].ID, items[0].ID)
}

func TestListFiltersByTurnAndToolCallRanges(t *testing.T) {
	resetTraceStore(t)
	now := time.Now().UTC()
	traces := []Summary{
		{ID: "00000000-0000-4000-8000-000000000011", UserID: 1, Turns: 1, ToolCalls: 0, Counted: true, UpdatedAt: now},
		{ID: "00000000-0000-4000-8000-000000000012", UserID: 1, Turns: 2, ToolCalls: 3, Counted: true, UpdatedAt: now.Add(time.Second)},
		{ID: "00000000-0000-4000-8000-000000000013", UserID: 1, Turns: 4, ToolCalls: 5, Counted: true, UpdatedAt: now.Add(2 * time.Second)},
	}
	traceStore.Lock()
	for _, summary := range traces {
		traceStore.summaries[summary.ID] = summary
	}
	err := saveIndexLocked()
	traceStore.Unlock()
	require.NoError(t, err)
	items, total, err := List(Query{MinTurns: 2, MaxTurns: 4, MinToolCalls: 3, MaxToolCalls: 5})
	require.NoError(t, err)
	assert.Equal(t, 2, total)
	require.Len(t, items, 2)
	items, total, err = List(Query{MaxTurns: 2, MaxToolCalls: 3})
	require.NoError(t, err)
	assert.Equal(t, 2, total)
	require.Len(t, items, 2)
	items, total, err = List(Query{MaxTurns: 2, MaxToolCalls: 3, Page: 2, PageSize: 1})
	require.NoError(t, err)
	assert.Equal(t, 2, total)
	require.Len(t, items, 1)
	assert.Equal(t, traces[0].ID, items[0].ID)
}

func TestLongRunningConversationSplitsBeforeUnboundedRewrite(t *testing.T) {
	resetTraceStore(t)
	previous := traceFileBytesLimit
	traceFileBytesLimit = 1024
	t.Cleanup(func() { traceFileBytesLimit = previous })
	capture := &Capture{userID: 7, username: "alice", group: "team", protocol: "openai_responses", model: "gpt-test", started: time.Now().UTC()}
	capture.body = []byte(`{"input":[{"role":"user","content":"hello"}]}`)
	require.NoError(t, appendCapture(capture, []byte(`{"id":"resp-1","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"`+strings.Repeat("x", 1024)+`"}]}]}`), "application/json"))
	items, total, err := List(Query{})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	firstID := items[0].ID
	capture.body = []byte(`{"input":[{"role":"user","content":"hello"},{"role":"assistant","content":"done"},{"role":"user","content":"next"}]}`)
	require.NoError(t, appendCapture(capture, []byte(`{"id":"resp-2","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"`+strings.Repeat("y", 512)+`"}]}]}`), "application/json"))
	items, total, err = List(Query{})
	require.NoError(t, err)
	require.Equal(t, 2, total)
	assert.NotEqual(t, firstID, items[0].ID)
	first, err := Get(firstID)
	require.NoError(t, err)
	require.Len(t, first.Events, 1)
	second, err := Get(items[0].ID)
	require.NoError(t, err)
	require.Len(t, second.Events, 1)
}
