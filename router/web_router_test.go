package router

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWebRouterMissingBuildAssetsReturnNotFound(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	SetWebRouter(engine, WebAssets{IndexPage: []byte("dashboard shell")}, func(c *gin.Context) { c.Next() })

	get := func(target string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, target, nil))
		return recorder
	}

	for _, target := range []string{"/static/js/missing.js", "/static/css/missing.css", "/market-assets/missing.jpg"} {
		recorder := get(target)
		require.Equal(t, http.StatusNotFound, recorder.Code, target)
		assert.NotContains(t, recorder.Body.String(), "dashboard shell", target)
		assert.Contains(t, recorder.Header().Get("Cache-Control"), "no-store", target)
	}

	page := get("/wallet")
	assert.Equal(t, http.StatusOK, page.Code)
	assert.Contains(t, page.Header().Get("Content-Type"), "text/html")
	assert.Equal(t, "dashboard shell", page.Body.String())
}
