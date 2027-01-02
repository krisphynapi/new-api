package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParseRawAnalyticsRefreshFlag(t *testing.T) {
	cases := map[string]bool{
		"":      false,
		"0":     false,
		"false": false,
		"no":    false,
		"1":     true,
		"true":  true,
		"TRUE":  true,
		" 1 ":   true,
	}
	for value, want := range cases {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/conversation-traces/raw/analytics", nil)
		c.Request.URL.RawQuery = "refresh=" + value
		assert.Equal(t, want, parseRawRefreshFlag(c), "refresh=%q", value)
	}
}

func TestGetRawAnalyticsHandlerRespondsEvenWhenStoresUnconfigured(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/conversation-traces/raw/analytics?refresh=1", nil)

	GetRawAnalytics(c)
	require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
	assert.Contains(t, recorder.Body.String(), `"success":true`)
	assert.Contains(t, recorder.Body.String(), `"models"`)
	assert.Contains(t, recorder.Body.String(), `"totals"`)
	assert.Contains(t, recorder.Body.String(), `"timeline"`)
	assert.Contains(t, recorder.Body.String(), `"sources"`)
}
