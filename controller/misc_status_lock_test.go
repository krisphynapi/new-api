package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// lockProbeWriter records whether the option map lock could be taken while the
// handler is writing its response body.
type lockProbeWriter struct {
	header    http.Header
	body      []byte
	status    int
	lockFree  *bool
	probed    bool
	writtenTo bool
}

func (w *lockProbeWriter) Header() http.Header { return w.header }

func (w *lockProbeWriter) WriteHeader(status int) { w.status = status }

func (w *lockProbeWriter) Write(p []byte) (int, error) {
	if !w.probed {
		w.probed = true
		if common.OptionMapRWMutex.TryLock() {
			*w.lockFree = true
			common.OptionMapRWMutex.Unlock()
		}
	}
	w.writtenTo = true
	w.body = append(w.body, p...)
	return len(p), nil
}

func TestGetStatusReleasesOptionLockBeforeEncoding(t *testing.T) {
	gin.SetMode(gin.TestMode)
	lockFree := false
	writer := &lockProbeWriter{header: make(http.Header), lockFree: &lockFree}
	c, _ := gin.CreateTestContext(writer)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/status", nil)

	GetStatus(c)

	require.True(t, writer.writtenTo, "handler must write a response body")
	assert.Equal(t, http.StatusOK, writer.status)
	assert.True(t, lockFree, "option map read lock must be released before JSON encoding")
}
