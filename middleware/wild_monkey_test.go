package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func TestHasWildMonkeyKey(t *testing.T) {
	cases := []struct {
		name    string
		build   func(c *gin.Context)
		wantHit bool
	}{
		{
			name: "Authorization bearer with wm prefix",
			build: func(c *gin.Context) {
				c.Request.Header.Set("Authorization", "Bearer wm-abcdef")
			},
			wantHit: true,
		},
		{
			name: "Authorization bearer lowercase with wm prefix",
			build: func(c *gin.Context) {
				c.Request.Header.Set("Authorization", "bearer wm-abcdef")
			},
			wantHit: true,
		},
		{
			name: "x-api-key header",
			build: func(c *gin.Context) {
				c.Request.Header.Set("x-api-key", "wm-abcdef")
			},
			wantHit: true,
		},
		{
			name: "api-key header",
			build: func(c *gin.Context) {
				c.Request.Header.Set("api-key", "wm-abcdef")
			},
			wantHit: true,
		},
		{
			name: "query key",
			build: func(c *gin.Context) {
				c.Request = httptest.NewRequest(http.MethodGet, "/v1/models?key=wm-abcdef", nil)
			},
			wantHit: true,
		},
		{
			name: "ordinary main-site token",
			build: func(c *gin.Context) {
				c.Request.Header.Set("Authorization", "Bearer sk-ordinary")
			},
			wantHit: false,
		},
		{
			name:    "no credential at all",
			build:   func(c *gin.Context) {},
			wantHit: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gin.SetMode(gin.TestMode)
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			tc.build(c)

			assert.Equal(t, tc.wantHit, hasWildMonkeyKey(c))
		})
	}
}

// TestWildMonkeyProxySkipsMainSiteHandler 验证分流：带 wm- 密钥的请求由
// 野生猴子处理，不带的主站令牌则放行给主站链路。
func TestWildMonkeyProxySkipsMainSiteHandler(t *testing.T) {
	gin.SetMode(gin.TestMode)

	origHandler := wildMonkeyHandler
	t.Cleanup(func() { wildMonkeyHandler = origHandler })

	wildMonkeyCalled := false
	wildMonkeyHandler = func(c *gin.Context) {
		wildMonkeyCalled = true
		c.JSON(http.StatusOK, gin.H{"handled": "wild-monkey"})
	}

	run := func(auth string) (bool, bool) {
		router := gin.New()
		router.Use(WildMonkeyProxy())
		mainSiteCalled := false
		router.POST("/v1/chat/completions", func(c *gin.Context) {
			mainSiteCalled = true
			c.JSON(http.StatusOK, gin.H{"handled": "main-site"})
		})

		req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return wildMonkeyCalled, mainSiteCalled
	}

	wildMonkeyCalled = false
	wmHit, mainHit := run("Bearer wm-key123")
	assert.True(t, wmHit, "wm- 密钥应由野生猴子处理")
	assert.False(t, mainHit, "wm- 密钥不应进入主站链路")

	wildMonkeyCalled = false
	wmHit, mainHit = run("Bearer sk-main-site-token")
	assert.False(t, wmHit, "主站令牌不应被野生猴子接管")
	assert.True(t, mainHit, "主站令牌应走主站链路")
}

func TestIsWildMonkeyAccessKey(t *testing.T) {
	assert.True(t, IsWildMonkeyAccessKey("wm-abc"))
	assert.True(t, IsWildMonkeyAccessKey("  wm-abc  "))
	assert.False(t, IsWildMonkeyAccessKey("sk-abc"))
	assert.False(t, IsWildMonkeyAccessKey(""))
}
