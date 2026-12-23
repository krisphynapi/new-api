package common

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRewriteResponseModelJSONFields(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want string
	}{
		{
			name: "openai chat",
			in:   `{"id":"chat_1","model":"upstream-real","choices":[{"message":{"role":"assistant","content":"model"}}]}`,
			want: `{"id":"chat_1","model":"requested-model","choices":[{"message":{"role":"assistant","content":"model"}}]}`,
		},
		{
			name: "claude",
			in:   `{"type":"message","model":"claude-real","content":[{"type":"text","text":"hello"}]}`,
			want: `{"type":"message","model":"requested-model","content":[{"type":"text","text":"hello"}]}`,
		},
		{
			name: "gemini modelVersion",
			in:   `{"modelVersion":"gemini-real","candidates":[{"content":{"parts":[{"text":"hello"}]}}]}`,
			want: `{"modelVersion":"requested-model","candidates":[{"content":{"parts":[{"text":"hello"}]}}]}`,
		},
		{
			name: "claude stream message object",
			in:   `{"type":"message_start","message":{"id":"msg_1","model":"claude-real","content":[]}}`,
			want: `{"type":"message_start","message":{"id":"msg_1","model":"requested-model","content":[]}}`,
		},
		{
			name: "responses stream event",
			in:   `{"type":"response.created","response":{"id":"resp_1","model":"gpt-real","output":[]}}`,
			want: `{"type":"response.created","response":{"id":"resp_1","model":"requested-model","output":[]}}`,
		},
		{
			name: "unrelated nested model field untouched",
			in:   `{"id":"chat_1","model":"upstream-real","choices":[{"message":{"content":"{\"model\":\"user-content\",\"response\":{\"model\":\"inner\"}}"}}]}`,
			want: `{"id":"chat_1","model":"requested-model","choices":[{"message":{"content":"{\"model\":\"user-content\",\"response\":{\"model\":\"inner\"}}"}}]}`,
		},
		{
			name: "no model field",
			in:   `{"id":"chat_1","choices":[]}`,
			want: `{"id":"chat_1","choices":[]}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.JSONEq(t, tc.want, string(RewriteResponseModelJSON([]byte(tc.in), "requested-model")))
		})
	}

	invalid := []byte(`{"model":`)
	assert.Equal(t, invalid, RewriteResponseModelJSON(invalid, "requested-model"))
	unchanged := []byte(`{"model":"upstream-real"}`)
	assert.Equal(t, unchanged, RewriteResponseModelJSON(unchanged, "  "))
}

func TestResponseModelWriterRewritesJSONAndContentLength(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	body := `{"id":"chat_1","model":"upstream-real","choices":[{"message":{"role":"assistant","content":"hi"}}]}`
	c.Header("Content-Type", "application/json; charset=utf-8")
	c.Header("Content-Length", "1000")
	writer := WrapResponseModelWriter(c, "requested-model")
	require.NotNil(t, writer)

	n, err := writer.Write([]byte(body))
	require.NoError(t, err)
	assert.Equal(t, len(body), n)

	assert.Equal(t, `{"id":"chat_1","model":"requested-model","choices":[{"message":{"role":"assistant","content":"hi"}}]}`, recorder.Body.String())
	want := `{"id":"chat_1","model":"requested-model","choices":[{"message":{"role":"assistant","content":"hi"}}]}`
	assert.Equal(t, strconv.Itoa(len(want)), recorder.Header().Get("Content-Length"))
	assert.NotContains(t, recorder.Body.String(), "upstream-real")
}

func TestResponseModelWriterBuffersSplitJSON(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Header("Content-Type", "application/json")
	writer := WrapResponseModelWriter(c, "requested-model")

	part1 := []byte(`{"id":"chat_1","mod`)
	part2 := []byte(`el":"upstream-real","output":[]}`)
	n, err := writer.Write(part1)
	require.NoError(t, err)
	assert.Equal(t, len(part1), n)
	assert.Empty(t, recorder.Body.String(), "partial JSON must stay buffered")

	n, err = writer.Write(part2)
	require.NoError(t, err)
	assert.Equal(t, len(part2), n)
	assert.JSONEq(t, `{"id":"chat_1","model":"requested-model","output":[]}`, recorder.Body.String())
}

func TestResponseModelWriterRewritesSSEWithoutTouchingOtherLines(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Header("Content-Type", "text/event-stream")
	writer := WrapResponseModelWriter(c, "requested-model")

	stream := "event: message_start\r\n" +
		"data: {\"type\":\"message_start\",\"message\":{\"model\":\"claude-real\",\"content\":[]}}\r\n\r\n" +
		": PING\n\n" +
		"event: response.created\n" +
		"data: {\"type\":\"response.created\",\"response\":{\"model\":\"gpt-real\"}}\n\n" +
		"data: {\"model\":\"upstream-real\",\"choices\":[{\"delta\":{\"content\":\"model\"}}]}\n\n" +
		"data: [DONE]\n\n"

	// Feed the stream in small chunks that split UTF-8-free lines and SSE
	// payloads at arbitrary positions.
	for i := 0; i < len(stream); i += 7 {
		end := i + 7
		if end > len(stream) {
			end = len(stream)
		}
		n, err := writer.Write([]byte(stream[i:end]))
		require.NoError(t, err)
		assert.Equal(t, end-i, n)
		writer.Flush()
	}

	got := recorder.Body.String()
	assert.NotContains(t, got, "claude-real")
	assert.NotContains(t, got, "gpt-real")
	assert.NotContains(t, got, "upstream-real")
	assert.Contains(t, got, `"model":"requested-model"`)
	assert.Contains(t, got, "event: message_start\r\n")
	assert.Contains(t, got, ": PING\n\n")
	assert.Contains(t, got, "data: [DONE]\n\n")
	assert.Contains(t, got, `"content":"model"`)
}

func TestResponseModelWriterPassesThroughNonJSONAndEmptyModel(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Header("Content-Type", "audio/mpeg")
	writer := WrapResponseModelWriter(c, "requested-model")
	require.NotNil(t, writer)
	binary := []byte{0xff, 0xfb, 0x90, '"', 'm', 'o', 'd', 'e', 'l', '"'}
	_, err := writer.Write(binary)
	require.NoError(t, err)
	assert.Equal(t, binary, recorder.Body.Bytes())

	recorder2 := httptest.NewRecorder()
	c2, _ := gin.CreateTestContext(recorder2)
	assert.Nil(t, WrapResponseModelWriter(c2, "   "))
	assert.Nil(t, WrapResponseModelWriter(nil, "requested-model"))
	_, err = c2.Writer.Write([]byte(`{"model":"upstream-real"}`))
	require.NoError(t, err)
	assert.Equal(t, `{"model":"upstream-real"}`, recorder2.Body.String())
}

func TestResponseModelWriterFlushesTrailingSSELine(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Header("Content-Type", "text/event-stream")
	writer := WrapResponseModelWriter(c, "requested-model")
	_, err := writer.Write([]byte("data: {\"model\":\"upstream-real\"}"))
	require.NoError(t, err)
	assert.Empty(t, recorder.Body.String())
	writer.Flush()
	assert.JSONEq(t, `{"model":"requested-model"}`, strings.TrimPrefix(recorder.Body.String(), "data: "))
	assert.True(t, recorder.Flushed)
}

func TestWrapResponseModelWriterIsIdempotent(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	first := WrapResponseModelWriter(c, "requested-model")
	require.NotNil(t, first)
	second := WrapResponseModelWriter(c, "other-model")
	assert.Equal(t, first, second)
	assert.Equal(t, "requested-model", first.model)
	assert.Equal(t, http.StatusOK, c.Writer.Status())
}

func TestResponseModelWriterContentLengthReachesClient(t *testing.T) {
	gin.SetMode(gin.TestMode)
	// The upstream name is longer than the requested name, so the body
	// shrinks. Committing the old Content-Length would truncate the body.
	upstream := `{"id":"chat_1","model":"very-long-real-upstream-model-name","choices":[{"message":{"role":"assistant","content":"hello"}}]}`
	engine := gin.New()
	engine.GET("/", func(c *gin.Context) {
		c.Header("Content-Type", "application/json; charset=utf-8")
		c.Header("Content-Length", strconv.Itoa(len(upstream)))
		c.Status(http.StatusOK)
		WrapResponseModelWriter(c, "requested-model")
		c.Writer.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(c.Writer, upstream)
		c.Writer.Flush()
	})
	server := httptest.NewServer(engine)
	defer server.Close()

	response, err := http.Get(server.URL + "/")
	require.NoError(t, err)
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	assert.Equal(t, `{"id":"chat_1","model":"requested-model","choices":[{"message":{"role":"assistant","content":"hello"}}]}`, string(body))
	assert.Equal(t, strconv.Itoa(len(body)), response.Header.Get("Content-Length"))
	assert.Equal(t, int64(len(body)), response.ContentLength)
}
