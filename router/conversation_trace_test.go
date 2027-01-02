package router

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/conversationtrace"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestConversationTraceManagement(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserSession{}, &model.UserAccessToken{}, &model.AuditLog{}))
	dir := t.TempDir()
	t.Setenv("CONVERSATION_TRACE_DIR", dir)
	t.Setenv("CONVERSATION_RAW_DIR", filepath.Join(dir, "rawdata"))
	t.Setenv("CONVERSATION_TRACE_SITE_HOSTS", "gateway.example,alias.example")
	root := model.User{Username: "trace-root", AffCode: "trace-root", Role: common.RoleRootUser, Group: "default", Status: common.UserStatusEnabled}
	member := model.User{Username: "trace-member", AffCode: "trace-member", Role: common.RoleAdminUser, Group: "default", Status: common.UserStatusEnabled}
	require.NoError(t, model.DB.Create(&root).Error)
	require.NoError(t, model.DB.Create(&member).Error)
	rootSession, err := service.CreateLoginSession(root.Id, "test", "127.0.0.1", "test")
	require.NoError(t, err)
	memberSession, err := service.CreateLoginSession(member.Id, "test", "127.0.0.1", "test")
	require.NoError(t, err)
	pat := func(scope string, expiresAt int64) string {
		t.Helper()
		suffix, err := common.GenerateRandomCharsKey(43)
		require.NoError(t, err)
		raw := model.AccessTokenPrefix + suffix
		token := model.UserAccessToken{Name: scope, TokenHash: model.AccessTokenFingerprint(raw), ExpiresAt: expiresAt}
		require.NoError(t, token.SetScopes([]string{scope}))
		require.NoError(t, model.CreateUserAccessToken(root.Id, &token, service.AccessTokenMaxPerUser))
		return raw
	}
	readToken := pat("ops:read", 0)
	expiredToken := pat("ops:read", common.GetTimestamp()-1)
	const first = "41bfd22f-f988-4e61-bce7-f581b54e3093"
	const second = "608b9761-31ea-4cae-aeda-f2417d0b0d03"
	const otherModel = "a0a1496a-161c-4b85-ac99-c96ced5755de"
	const otherGroup = "fb849130-d1a0-4f25-857e-a064f3904561"
	const otherUser = "6a79d96b-08e1-43e2-9853-dddd9df48314"
	const missing = "683c3f2d-2834-4bd0-8699-76ee3742f381"
	index := map[string]conversationtrace.Summary{
		first: {ID: first, Model: "partner", Group: "team", UserID: 7}, second: {ID: second, Model: "partner", Group: "team", UserID: 7},
		otherModel:                             {ID: otherModel, Username: "new-name", UpdatedAt: time.Unix(200, 0).UTC(), Protocol: "openai_responses", Model: "partner-mini", Group: "team", UserID: 7},
		otherGroup:                             {ID: otherGroup, Username: "old-name", UpdatedAt: time.Unix(100, 0).UTC(), Protocol: "openai", Model: "partner", Group: "other", UserID: 7},
		otherUser:                              {ID: otherUser, Model: "partner", Group: "team", UserID: 8},
		"00000000-0000-4000-8000-000000000011": {ID: "00000000-0000-4000-8000-000000000011", UserID: 9, Turns: 1, ToolCalls: 0, Counted: true, UpdatedAt: time.Unix(10, 0).UTC()},
		"00000000-0000-4000-8000-000000000012": {ID: "00000000-0000-4000-8000-000000000012", UserID: 9, Turns: 2, ToolCalls: 3, Counted: true, UpdatedAt: time.Unix(20, 0).UTC()},
		"00000000-0000-4000-8000-000000000013": {ID: "00000000-0000-4000-8000-000000000013", UserID: 9, Turns: 4, ToolCalls: 5, Counted: true, UpdatedAt: time.Unix(30, 0).UTC()},
	}
	encodedIndex, err := common.Marshal(index)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(dir, "index.json"), encodedIndex, 0o600))
	for _, id := range []string{first, second} {
		legacy := fmt.Sprintf(`{"version":1,"id":%q,"user_id":7,"username":"private-user","protocol":"openai_responses","events":[{"request_id":"internal-request","request":{"input":"see gateway.example and alias.example, not other.example","model":"private-model","metadata":{"private":true}},"response":{"id":"resp_a","output":[{"type":"function_call","name":"lookup","arguments":"{\"x\":1}"}],"usage":{"input_tokens":10}}}]}`, id)
		require.NoError(t, os.WriteFile(filepath.Join(dir, id+".json"), []byte(legacy), 0o600))
	}
	engine := gin.New()
	SetApiRouter(engine)
	SetWebRouter(engine, WebAssets{IndexPage: []byte("dashboard shell")}, func(c *gin.Context) { c.Next() })
	call := func(method, path, bearer, cookie, body string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		if cookie != "" {
			req.AddCookie(&http.Cookie{Name: service.RefreshCookieName, Value: cookie})
		}
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, req)
		return recorder
	}
	const base = "/api/conversation-traces"
	t.Run("direct navigation checks the actual login cookie", func(t *testing.T) {
		for _, cookie := range []string{"", "invalid", memberSession.RefreshToken} {
			result := call(http.MethodGet, conversationTracePagePath, "", cookie, "")
			assert.Equal(t, http.StatusNotFound, result.Code)
			assert.Contains(t, result.Header().Get("Cache-Control"), "no-store")
			assert.Empty(t, result.Body.String())
		}
		spoofed := httptest.NewRequest(http.MethodGet, conversationTracePagePath, nil)
		spoofed.AddCookie(&http.Cookie{Name: service.SessionHintCookieName, Value: service.SessionHintCookieValue})
		spoofedResult := httptest.NewRecorder()
		engine.ServeHTTP(spoofedResult, spoofed)
		assert.Equal(t, http.StatusNotFound, spoofedResult.Code)
		result := call(http.MethodGet, conversationTracePagePath, "", rootSession.RefreshToken, "")
		assert.Equal(t, http.StatusOK, result.Code)
		assert.Equal(t, "dashboard shell", result.Body.String())
		assert.Empty(t, result.Header().Get("Set-Cookie"), "viewing the page must not rotate credentials")
		assert.Equal(t, http.StatusNotFound, call(http.MethodGet, "/conversation-traces?old=1", "", rootSession.RefreshToken, "").Code)
	})
	t.Run("API hides each operation from unauthorized callers", func(t *testing.T) {
		for _, target := range []struct{ method, path string }{
			{"GET", "/filters"}, {"GET", "/settings"}, {"PUT", "/settings"}, {"GET", "/"}, {"GET", "/" + first}, {"GET", "/" + first + "/export"}, {"POST", "/export"}, {"POST", "/delete"}, {"POST", "/reconcile"}, {"GET", "/" + first + "?view=stream"},
			{"POST", "/cleanup/preview"}, {"POST", "/cleanup"},
			{"GET", "/raw"}, {"GET", "/raw/filters"}, {"GET", "/raw/" + first}, {"GET", "/raw/" + first + "/export"}, {"POST", "/raw/export"}, {"POST", "/raw/delete"}, {"POST", "/raw/reconcile"},
			{"GET", "/raw/upload"}, {"PUT", "/raw/upload/settings"}, {"PUT", "/raw/upload/archive/settings"}, {"POST", "/raw/upload/prepare"}, {"POST", "/raw/upload/chunks/" + first + "/upload"}, {"GET", "/raw/upload/chunks/" + first + "/download"}, {"POST", "/raw/upload/chunks/" + first + "/download-token"}, {"POST", "/raw/upload/chunks/" + first + "/delete"}, {"POST", "/raw/upload/delete-generated"}, {"POST", "/raw/upload/delete-uploaded"},
			{"GET", "/raw/storage"}, {"GET", "/raw/analytics"}, {"GET", "/raw/s3/browse"}, {"POST", "/raw/s3/reconcile"}, {"GET", "/raw/archive/browse"},
		} {
			for _, bearer := range []string{"", "invalid", memberSession.AccessToken, expiredToken} {
				result := call(target.method, base+target.path, bearer, "", "")
				assert.Equal(t, http.StatusNotFound, result.Code, "operation %s %s", target.method, target.path)
				assert.Empty(t, result.Body.String())
				assert.Contains(t, result.Header().Get("Cache-Control"), "no-store")
			}
		}
		assert.Equal(t, http.StatusNotFound, call("GET", base+"/settings?access_token="+readToken, "", "", "").Code)
		assert.Equal(t, http.StatusNotFound, call("POST", base+"/delete", readToken, "", "").Code)
		assert.Equal(t, http.StatusNotFound, call("POST", base+"/reconcile", readToken, "", "{}").Code)
		assert.Equal(t, http.StatusOK, call("GET", base+"/settings", readToken, "", "").Code)
	})
	t.Run("raw gateway logs have separate storage endpoints", func(t *testing.T) {
		response := call("GET", base+"/raw", readToken, "", "")
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		assert.Contains(t, response.Body.String(), `"total":0`)
		var listed struct {
			Data struct {
				Stats         conversationtrace.RawStats `json:"stats"`
				FilteredStats conversationtrace.RawStats `json:"filtered_stats"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &listed))
		assert.Equal(t, conversationtrace.RawStats{}, listed.Data.Stats)
		assert.Equal(t, conversationtrace.RawStats{}, listed.Data.FilteredStats)
		filters := call("GET", base+"/raw/filters", readToken, "", "")
		require.Equal(t, http.StatusOK, filters.Code, filters.Body.String())
		var envelope struct {
			Data common.RawMessage `json:"data"`
		}
		require.NoError(t, common.Unmarshal(filters.Body.Bytes(), &envelope))
		assert.JSONEq(t, `{"models":[],"protocols":[],"channels":[]}`, string(envelope.Data))
		writeToken := pat("ops:write", 0)
		updated := call("POST", base+"/raw/reconcile", writeToken, "", "{}")
		require.Equal(t, http.StatusOK, updated.Code, updated.Body.String())
		assert.Contains(t, updated.Body.String(), `"scanned":0`)
		require.NoError(t, os.MkdirAll(filepath.Join(dir, "rawdata"), 0o700))
		uploadStatus := call("GET", base+"/raw/upload", readToken, "", "")
		require.Equal(t, http.StatusOK, uploadStatus.Code, uploadStatus.Body.String())
		storageStatus := call("GET", base+"/raw/storage", readToken, "", "")
		require.Equal(t, http.StatusOK, storageStatus.Code, storageStatus.Body.String())
		var storageEnvelope struct {
			Data conversationtrace.RawStorageStatus `json:"data"`
		}
		require.NoError(t, common.Unmarshal(storageStatus.Body.Bytes(), &storageEnvelope))
		assert.NotEmpty(t, storageEnvelope.Data.Path)
		assert.NotEmpty(t, storageEnvelope.Data.UpdatedAt)
		analytics := call("GET", base+"/raw/analytics", readToken, "", "")
		require.Equal(t, http.StatusOK, analytics.Code, analytics.Body.String())
		var analyticsEnvelope struct {
			Data conversationtrace.RawAnalyticsResponse `json:"data"`
		}
		require.NoError(t, common.Unmarshal(analytics.Body.Bytes(), &analyticsEnvelope))
		assert.NotEmpty(t, analyticsEnvelope.Data.GeneratedAt)
		assert.NotNil(t, analyticsEnvelope.Data.Models)
		assert.NotNil(t, analyticsEnvelope.Data.Timeline)
		s3Browse := call("GET", base+"/raw/s3/browse", readToken, "", "")
		require.Equal(t, http.StatusOK, s3Browse.Code, s3Browse.Body.String())
		escapedPrefix := call("GET", base+"/raw/s3/browse?prefix=../escape", readToken, "", "")
		require.Equal(t, http.StatusBadRequest, escapedPrefix.Code, escapedPrefix.Body.String())
		archiveBrowse := call("GET", base+"/raw/archive/browse", readToken, "", "")
		require.Equal(t, http.StatusOK, archiveBrowse.Code, archiveBrowse.Body.String())
		reconcile := call("POST", base+"/raw/s3/reconcile", writeToken, "", "{}")
		assert.Contains(t, []int{http.StatusOK, http.StatusInternalServerError}, reconcile.Code)
		noConfirm := call("POST", base+"/raw/upload/chunks/"+first+"/upload", writeToken, "", "{}")
		require.Equal(t, http.StatusBadRequest, noConfirm.Code, noConfirm.Body.String())
		assert.Contains(t, noConfirm.Body.String(), "Confirmation required")
		readOnlyUpload := call("POST", base+"/raw/upload/chunks/"+first+"/upload", readToken, "", `{"confirm":true}`)
		require.Equal(t, http.StatusNotFound, readOnlyUpload.Code, readOnlyUpload.Body.String())
		missingDownload := call("GET", base+"/raw/upload/chunks/"+first+"/download", readToken, "", "")
		require.Equal(t, http.StatusNotFound, missingDownload.Code, missingDownload.Body.String())
		assert.Contains(t, missingDownload.Body.String(), "Rawdata JSONL file not found")
		missingToken := call("POST", base+"/raw/upload/chunks/"+first+"/download-token", readToken, "", "")
		require.Equal(t, http.StatusNotFound, missingToken.Code, missingToken.Body.String())
		assert.Contains(t, missingToken.Body.String(), "Rawdata JSONL file not found")
		invalidDownload := call("GET", base+"/raw/upload/download?token=invalid", "", "", "")
		require.Equal(t, http.StatusNotFound, invalidDownload.Code, invalidDownload.Body.String())
		assert.Contains(t, invalidDownload.Body.String(), "Rawdata download link is invalid or expired")
		noTokenDownload := call("GET", base+"/raw/upload/download", "", "", "")
		require.Equal(t, http.StatusNotFound, noTokenDownload.Code, noTokenDownload.Body.String())
		readOnlyDelete := call("POST", base+"/raw/upload/delete-generated", readToken, "", "{}")
		require.Equal(t, http.StatusNotFound, readOnlyDelete.Code, readOnlyDelete.Body.String())
		generatedDelete := call("POST", base+"/raw/upload/delete-generated", writeToken, "", "{}")
		require.Equal(t, http.StatusOK, generatedDelete.Code, generatedDelete.Body.String())
		assert.Contains(t, generatedDelete.Body.String(), `"deleted_chunks":0`)
		readOnlyArchiveSettings := call("PUT", base+"/raw/upload/archive/settings", readToken, "", `{"auto_delete":false}`)
		require.Equal(t, http.StatusNotFound, readOnlyArchiveSettings.Code, readOnlyArchiveSettings.Body.String())
		archiveSettings := call("PUT", base+"/raw/upload/archive/settings", writeToken, "", `{"auto_delete":false}`)
		require.Equal(t, http.StatusOK, archiveSettings.Code, archiveSettings.Body.String())
		assert.Contains(t, archiveSettings.Body.String(), `"auto_delete":false`)
		prepare := call("POST", base+"/raw/upload/prepare", writeToken, "", "{}")
		require.Equal(t, http.StatusOK, prepare.Code, prepare.Body.String())
		assert.Contains(t, prepare.Body.String(), `"running":`)
		require.Eventually(t, func() bool {
			status := call("GET", base+"/raw/upload", readToken, "", "")
			return status.Code == http.StatusOK && strings.Contains(status.Body.String(), `"running":false`)
		}, 5*time.Second, 20*time.Millisecond)
		exportAll := call("POST", base+"/raw/export", readToken, "", `{"all":true,"filters":{"model":"missing"}}`)
		require.Equal(t, http.StatusOK, exportAll.Code, exportAll.Body.String())
		assert.Equal(t, "application/zip", exportAll.Header().Get("Content-Type"))
		invalidFilter := call("POST", base+"/raw/delete", writeToken, "", `{"all":true,"filters":{"status_code":"bad"}}`)
		require.Equal(t, http.StatusBadRequest, invalidFilter.Code, invalidFilter.Body.String())
		assert.Contains(t, invalidFilter.Body.String(), "Invalid status code")
	})
	t.Run("filter options reflect all saved records, including older models", func(t *testing.T) {
		response := call("GET", base+"/filters", readToken, "", "")
		require.Equal(t, http.StatusOK, response.Code)
		var result struct {
			Data common.RawMessage `json:"data"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
		assert.JSONEq(t, `{"models":["partner","partner-mini"],"groups":["other","team"],"protocols":["openai","openai_responses"],"users":[{"id":7,"username":"new-name"},{"id":8,"username":""},{"id":9,"username":""}]}`, string(result.Data))
	})
	t.Run("filter the full index before paginating", func(t *testing.T) {
		result := call("GET", base+"/?page=2&page_size=1&model=partner&group=team&user_id=7", readToken, "", "")
		require.Equal(t, http.StatusOK, result.Code, result.Body.String())
		var listed struct {
			Data struct {
				Stats    conversationtrace.Stats     `json:"stats"`
				Filtered conversationtrace.Stats     `json:"filtered_stats"`
				Items    []conversationtrace.Summary `json:"items"`
				Total    int                         `json:"total"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(result.Body.Bytes(), &listed))
		require.Len(t, listed.Data.Items, 1)
		assert.Equal(t, second, listed.Data.Items[0].ID)
		assert.Equal(t, 2, listed.Data.Total)
		assert.Equal(t, 8, listed.Data.Stats.Conversations)
		assert.Equal(t, 2, listed.Data.Filtered.Pending)
	})
	t.Run("filter turn and tool call ranges with server-side pagination", func(t *testing.T) {
		result := call("GET", base+"/?page=1&page_size=1&user_id=9&min_turns=2&max_turns=4&min_tool_calls=3&max_tool_calls=5", readToken, "", "")
		require.Equal(t, http.StatusOK, result.Code, result.Body.String())
		var listed struct {
			Data struct {
				Items []conversationtrace.Summary `json:"items"`
				Total int                         `json:"total"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(result.Body.Bytes(), &listed))
		assert.Equal(t, 2, listed.Data.Total)
		require.Len(t, listed.Data.Items, 1)
		assert.Equal(t, "00000000-0000-4000-8000-000000000013", listed.Data.Items[0].ID)
		secondPage := call("GET", base+"/?page=2&page_size=1&user_id=9&min_turns=2&max_turns=4&min_tool_calls=3&max_tool_calls=5", readToken, "", "")
		require.Equal(t, http.StatusOK, secondPage.Code, secondPage.Body.String())
		listed.Data.Items = nil
		require.NoError(t, common.Unmarshal(secondPage.Body.Bytes(), &listed))
		require.Len(t, listed.Data.Items, 1)
		assert.Equal(t, "00000000-0000-4000-8000-000000000012", listed.Data.Items[0].ID)
		for _, query := range []string{
			"min_turns=-1", "max_turns=bad", "min_tool_calls=-2", "max_tool_calls=bad",
			"min_turns=3&max_turns=2", "max_turns=0", "min_tool_calls=2&max_tool_calls=1", "max_tool_calls=0",
		} {
			bad := call("GET", base+"/?"+query, readToken, "", "")
			assert.Equal(t, http.StatusBadRequest, bad.Code, query)
		}
		for _, query := range []string{
			"user_id=9&min_turns=2", "user_id=9&min_turns=2&max_turns=", "user_id=9&min_tool_calls=3", "user_id=9&min_tool_calls=3&max_tool_calls=",
		} {
			openRange := call("GET", base+"/?"+query, readToken, "", "")
			assert.Equal(t, http.StatusOK, openRange.Code, query)
			assert.Contains(t, openRange.Body.String(), `"total":2`, query)
		}
	})
	t.Run("all matching conversations can be exported and deleted without an ID list", func(t *testing.T) {
		exportAll := call("POST", base+"/export", readToken, "", `{"all":true,"filters":{"model":"missing"}}`)
		require.Equal(t, http.StatusOK, exportAll.Code, exportAll.Body.String())
		assert.Equal(t, "application/zip", exportAll.Header().Get("Content-Type"))
		deleteAll := call("POST", base+"/delete", pat("ops:write", 0), "", `{"all":true,"filters":{"model":"missing"}}`)
		require.Equal(t, http.StatusOK, deleteAll.Code, deleteAll.Body.String())
		assert.Contains(t, deleteAll.Body.String(), `"deleted":[]`)
		invalid := call("POST", base+"/delete", pat("ops:write", 0), "", `{"all":true,"filters":{"min_turns":"3","max_turns":"2"}}`)
		require.Equal(t, http.StatusBadRequest, invalid.Code, invalid.Body.String())
		assert.Contains(t, invalid.Body.String(), "Invalid range")
	})
	t.Run("preview single JSON and ZIP share the clean legacy projection", func(t *testing.T) {
		preview := call("GET", base+"/"+first, readToken, "", "")
		require.Equal(t, http.StatusOK, preview.Code, preview.Body.String())
		var envelope struct {
			Data common.RawMessage `json:"data"`
		}
		require.NoError(t, common.Unmarshal(preview.Body.Bytes(), &envelope))
		single := call("GET", base+"/"+first+"/export", readToken, "", "")
		require.Equal(t, http.StatusOK, single.Code)
		assert.Contains(t, single.Header().Get("Content-Disposition"), first+".json")
		assert.JSONEq(t, string(envelope.Data), single.Body.String())
		assert.NotContains(t, single.Body.String(), "gateway.example")
		assert.NotContains(t, single.Body.String(), "alias.example")
		assert.NotContains(t, single.Body.String(), "private")
		assert.NotContains(t, single.Body.String(), "input_tokens")
		assert.NotContains(t, single.Body.String(), "internal-request")
		assert.Contains(t, single.Body.String(), "other.example")
		assert.Contains(t, single.Body.String(), "lookup")
		zipped := call("POST", base+"/export", readToken, "", fmt.Sprintf(`{"ids":[%q,%q,%q]}`, first, first, second))
		require.Equal(t, http.StatusOK, zipped.Code, zipped.Body.String())
		assert.Equal(t, "application/zip", zipped.Header().Get("Content-Type"))
		archive, err := zip.NewReader(bytes.NewReader(zipped.Body.Bytes()), int64(zipped.Body.Len()))
		require.NoError(t, err)
		require.Len(t, archive.File, 2)
		for i, id := range []string{first, second} {
			assert.Equal(t, "conversation-"+id+".json", archive.File[i].Name)
			entry, err := archive.File[i].Open()
			require.NoError(t, err)
			data, err := io.ReadAll(entry)
			require.NoError(t, err)
			require.NoError(t, entry.Close())
			assert.JSONEq(t, single.Body.String(), string(data))
		}
		result := call("POST", base+"/export", readToken, "", fmt.Sprintf(`{"ids":[%q,%q]}`, first, missing))
		assert.Equal(t, http.StatusNotFound, result.Code)
		assert.Empty(t, result.Header().Get("Content-Disposition"))
	})

	t.Run("authorized preview streams the same sanitized JSON with negotiated gzip", func(t *testing.T) {
		want := call("GET", base+"/"+first+"/export", readToken, "", "")
		for _, encoding := range []string{"gzip", "gzip;q=0, *;q=1"} {
			req := httptest.NewRequest("GET", base+"/"+first+"?view=stream", nil)
			req.Header.Set("Authorization", "Bearer "+readToken)
			req.Header.Set("Accept-Encoding", encoding)
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, req)
			require.Equal(t, 200, rec.Code)
			assert.True(t, rec.Flushed)
			assert.Contains(t, rec.Header().Get("Cache-Control"), "no-store")
			assert.Equal(t, "no", rec.Header().Get("X-Accel-Buffering"))
			assert.Contains(t, rec.Header().Get("Content-Type"), "application/x-ndjson")
			body := rec.Body.Bytes()
			if encoding == "gzip" {
				require.Equal(t, "gzip", rec.Header().Get("Content-Encoding"))
				reader, err := gzip.NewReader(bytes.NewReader(body))
				require.NoError(t, err)
				body, err = io.ReadAll(reader)
				require.NoError(t, err)
				require.NoError(t, reader.Close())
			} else {
				assert.Empty(t, rec.Header().Get("Content-Encoding"))
			}
			var text strings.Builder
			lines := bytes.Split(bytes.TrimSpace(body), []byte("\n"))
			require.Greater(t, len(lines), 3)
			for i, line := range lines {
				var record conversationtrace.StreamRecord
				require.NoError(t, common.Unmarshal(line, &record))
				switch i {
				case 0:
					assert.Equal(t, "start", record.Type)
				case len(lines) - 1:
					assert.Equal(t, "end", record.Type)
				default:
					assert.Equal(t, "chunk", record.Type)
					text.WriteString(record.Text)
				}
			}
			assert.JSONEq(t, want.Body.String(), text.String())
		}
		assert.Equal(t, 404, call("GET", base+"/"+missing+"?view=stream", readToken, "", "").Code)
	})
	t.Run("validate deletion before mutation and persist the new index", func(t *testing.T) {
		invalid := call("POST", base+"/delete", rootSession.AccessToken, "", fmt.Sprintf(`{"ids":[%q,"../index"]}`, first))
		assert.Equal(t, http.StatusBadRequest, invalid.Code)
		_, err := os.Stat(filepath.Join(dir, first+".json"))
		require.NoError(t, err)
		largeSelection := call("POST", base+"/export", readToken, "", `{"ids":[`+strings.Repeat(fmt.Sprintf(`%q,`, first), 50)+fmt.Sprintf(`%q]}`, first))
		assert.Equal(t, http.StatusOK, largeSelection.Code)
		removed := call("POST", base+"/delete", rootSession.AccessToken, "", fmt.Sprintf(`{"ids":[%q]}`, first))
		require.Equal(t, http.StatusOK, removed.Code, removed.Body.String())
		assert.Contains(t, removed.Body.String(), first)
		assert.Equal(t, http.StatusNotFound, call("GET", base+"/"+first, readToken, "", "").Code)
		data, err := os.ReadFile(filepath.Join(dir, "index.json"))
		require.NoError(t, err)
		assert.NotContains(t, string(data), first)
		assert.Contains(t, string(data), second)
	})
	t.Run("cleanup requires a write grant and its original one-time preview", func(t *testing.T) {
		const cleanup = base + "/cleanup"
		const preview = cleanup + "/preview"
		for _, path := range []string{preview, cleanup} {
			assert.Equal(t, http.StatusNotFound, call("POST", path, readToken, "", "{}").Code)
		}
		writeToken := pat("ops:write", 0)
		response := call("POST", preview, writeToken, "", "{}")
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		assert.Contains(t, response.Header().Get("Cache-Control"), "no-store")
		var plan struct {
			Data conversationtrace.CleanupPreview `json:"data"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &plan))
		require.NotEmpty(t, plan.Data.Token)
		path := filepath.Join(dir, second+".json")
		info, err := os.Stat(path)
		require.NoError(t, err)
		assert.Equal(t, 1, plan.Data.Count)
		assert.Equal(t, info.Size(), plan.Data.Size)
		body := fmt.Sprintf(`{"token":%q}`, plan.Data.Token)
		for _, denied := range []*httptest.ResponseRecorder{
			call("POST", cleanup, writeToken, "", "{}"),
			call("POST", cleanup, rootSession.AccessToken, "", body),
		} {
			assert.Equal(t, http.StatusBadRequest, denied.Code)
			assert.Contains(t, denied.Body.String(), "Cleanup preview expired. Please try again.")
		}
		assert.FileExists(t, path)
		removed := call("POST", cleanup, writeToken, "", body)
		require.Equal(t, http.StatusOK, removed.Code, removed.Body.String())
		var result struct {
			Data common.RawMessage `json:"data"`
		}
		require.NoError(t, common.Unmarshal(removed.Body.Bytes(), &result))
		assert.JSONEq(t, fmt.Sprintf(`{"deleted":1,"failed":0,"skipped":0,"size":%d}`, info.Size()), string(result.Data))
		assert.NoFileExists(t, path)
		replay := call("POST", cleanup, writeToken, "", body)
		assert.Equal(t, http.StatusBadRequest, replay.Code)
		assert.Contains(t, replay.Body.String(), "Cleanup preview expired. Please try again.")

		var audit []model.AuditLog
		require.NoError(t, model.LOG_DB.Where("route IN ? AND category = ? AND success = ?", []string{preview, cleanup}, model.AuditCategoryOperation, true).Find(&audit).Error)
		require.Len(t, audit, 2)
		assert.ElementsMatch(t, []string{preview, cleanup}, []string{audit[0].Route, audit[1].Route})
		data, err := common.Marshal(audit)
		require.NoError(t, err)
		assert.NotContains(t, string(data), plan.Data.Token)
	})
	t.Run("revoked root session cannot revisit the page or API", func(t *testing.T) {
		_, err := model.RevokeUserSession(root.Id, rootSession.Session.SID, "test")
		require.NoError(t, err)
		assert.Equal(t, http.StatusNotFound, call("GET", conversationTracePagePath, "", rootSession.RefreshToken, "").Code)
		assert.Equal(t, http.StatusNotFound, call("GET", base+"/settings", rootSession.AccessToken, "", "").Code)
	})
}
