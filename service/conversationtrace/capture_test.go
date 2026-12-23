package conversationtrace

import (
	"testing"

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
	assert.False(t, ShouldCapture(1, "other"))
	assert.True(t, ShouldCapture(1, "allowed"))
	assert.NoError(t, appendCapture(&Capture{userID: 1, group: "allowed", protocol: "chat", body: []byte(`{"messages":[{"role":"user","content":"x"}]}`)}, "r1", []byte(`{"ok":true}`), 200, "application/json", nil))
	items, total, err := List(Query{Page: 1, PageSize: 10})
	require.NoError(t, err)
	require.Equal(t, 1, total)
	require.Len(t, items, 1)
	assert.Equal(t, "chat", items[0].Protocol)
}
