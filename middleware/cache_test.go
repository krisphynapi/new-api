package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func TestCacheHeadersDistinguishStaticAssetsFromPages(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(Cache())
	router.GET("/*path", func(c *gin.Context) { c.String(http.StatusOK, "ok") })

	cases := []struct {
		path string
		want string
	}{
		{path: "/", want: "no-cache"},
		{path: "/static/js/index.abc123.js", want: "public, max-age=31536000, immutable"},
		{path: "/static/css/index.abc123.css", want: "public, max-age=31536000, immutable"},
		{path: "/wallet", want: "max-age=604800"},
	}
	for _, tc := range cases {
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, tc.path, nil))
		assert.Equal(t, tc.want, recorder.Header().Get("Cache-Control"), tc.path)
		assert.NotEmpty(t, recorder.Header().Get("Cache-Version"), tc.path)
	}
}
