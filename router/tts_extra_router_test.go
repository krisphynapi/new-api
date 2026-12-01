/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package router

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

// spec 296：TTS Relay 扩展端点必须注册到 relay 路由树，且不与既有 TTS 路由冲突。
func TestTTSNativeExtensionRoutesRegistered(t *testing.T) {
	setupRelayRouterTestDB(t)

	engine := gin.New()
	SetRelayRouter(engine)

	type want struct {
		method string
		path   string
	}
	expected := []want{
		{http.MethodPost, "/v1/tts/stt"},
		{http.MethodPost, "/v1/tts/voice-clone"},
		{http.MethodPost, "/v1/tts/voice-convert"},
		{http.MethodPost, "/v1/tts/translate"},
		{http.MethodGet, "/v1/tts/subtitles"},
		{http.MethodGet, "/v1/tts/models"},
		// 既有核心路由保持存在（未被扩展破坏）
		{http.MethodPost, "/v1/tts"},
		{http.MethodGet, "/v1/speech/results"},
		{http.MethodGet, "/v1/voices"},
	}

	registered := map[string]bool{}
	for _, r := range engine.Routes() {
		registered[r.Method+" "+r.Path] = true
	}
	for _, e := range expected {
		assert.Truef(t, registered[e.method+" "+e.path], "route %s %s should be registered", e.method, e.path)
	}
}

// 请求级：确认 /v1/tts/stt 等扩展路径被路由命中去鉴权（401），而不是被核心 /v1/tts 抢走或 404。
func TestTTSNativeExtensionRoutesDispatch(t *testing.T) {
	setupRelayRouterTestDB(t)

	engine := gin.New()
	SetRelayRouter(engine)

	cases := []struct{ method, path string }{
		{http.MethodPost, "/v1/tts/stt"},
		{http.MethodPost, "/v1/tts/voice-clone"},
		{http.MethodPost, "/v1/tts/translate"},
		{http.MethodGet, "/v1/tts/subtitles"},
		{http.MethodGet, "/v1/tts/models"},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(tc.method, tc.path, nil)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		// 未带 token：应被 TokenAuth 拦成 401，而非 Gin 的 404 未注册路由。
		assert.NotEqualf(t, http.StatusNotFound, rec.Code, "%s %s should be routed (not 404)", tc.method, tc.path)
	}
}
