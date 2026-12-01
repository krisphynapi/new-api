package controller

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

// spec 067 / MonkeyScan #23：
// `POST /api/oauth/custom/discovery` 的 wellKnownURL / issuerURL 来自请求体，
// 修复后必须被 SSRF 策略拦截（不能让它成为打内网的跳板）。
func TestSpec067CustomOAuthDiscoveryRejectsPrivateTargets(t *testing.T) {
	gin.SetMode(gin.TestMode)

	for _, u := range []string{
		"http://127.0.0.1:6379/.well-known/openid-configuration",
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.1/.well-known/openid-configuration",
	} {
		body := `{"well_known_url":` + strconvQuote(u) + `}`
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("POST", "/api/oauth/custom/discovery", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")

		FetchCustomOAuthDiscovery(c)

		out := w.Body.String()
		assert.Contains(t, out, "SSRF",
			"私网 discovery URL 必须被拒: %s，实际: %s", u, out)
	}
}

func strconvQuote(s string) string {
	return `"` + strings.ReplaceAll(s, `"`, `\"`) + `"`
}
