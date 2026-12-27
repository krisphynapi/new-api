package controller

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestExtractPelicanSVG(t *testing.T) {
	input := "```svg\n<svg viewBox=\"0 0 10 10\" onload=\"alert(1)\"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><iframe src=\"x\"></iframe><rect width=\"10\" height=\"10\" fill=\"url(javascript:alert(1))\"/></svg>\n```"
	svg := extractPelicanSVG(input)
	require.True(t, strings.HasPrefix(svg, "<svg"))
	require.True(t, strings.HasSuffix(svg, "</svg>"))
	require.NotContains(t, strings.ToLower(svg), "<script")
	require.NotContains(t, strings.ToLower(svg), "foreignobject")
	require.NotContains(t, strings.ToLower(svg), "<iframe")
	require.NotContains(t, strings.ToLower(svg), "onload")
	require.NotContains(t, strings.ToLower(svg), "javascript:")
	require.Contains(t, svg, "<rect")
}

func TestExtractPelicanSVGRejectsNonSVG(t *testing.T) {
	require.Empty(t, extractPelicanSVG("I cannot draw that."))
	require.Empty(t, extractPelicanSVG(""))
}

func TestNormalizePelicanUploadSVG(t *testing.T) {
	raw := "```svg\n<svg viewBox=\"0 0 10 10\" onload=\"alert(1)\"><script>alert(1)</script><rect width=\"10\" height=\"10\"/></svg>\n```"
	svg, err := normalizePelicanUploadSVG(raw)
	require.NoError(t, err)
	require.True(t, strings.HasPrefix(svg, "<svg"))
	require.True(t, strings.HasSuffix(svg, "</svg>"))
	require.NotContains(t, strings.ToLower(svg), "<script")
	require.NotContains(t, strings.ToLower(svg), "onload")

	dataURL := "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(`<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>`))
	svg, err = normalizePelicanUploadSVG(dataURL)
	require.NoError(t, err)
	require.Contains(t, svg, "<circle")
}

func TestNormalizePelicanUploadSVGRejectsInvalid(t *testing.T) {
	_, err := normalizePelicanUploadSVG("")
	require.Error(t, err)
	_, err = normalizePelicanUploadSVG("I cannot draw that.")
	require.Error(t, err)
	_, err = normalizePelicanUploadSVG("<svg><rect></svg>")
	require.Error(t, err)
}

func TestRequestPelicanOpenAIStreamsAndReportsProgress(t *testing.T) {
	var progress []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, "/v1/chat/completions", r.URL.Path)
		var payload map[string]any
		require.NoError(t, json.NewDecoder(r.Body).Decode(&payload))
		require.Equal(t, true, payload["stream"])
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"<svg>\"}}]}\n\n")
		fmt.Fprint(w, ": keepalive\n\n")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"<rect/></svg>\"}}]}\n\n")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer server.Close()

	text, err := requestPelicanOpenAIText(http.DefaultClient, server.URL, "key", "gpt-test", "prompt", 100, "high", func(full string) {
		progress = append(progress, full)
	})
	require.NoError(t, err)
	require.Equal(t, "<svg><rect/></svg>", text)
	require.NotEmpty(t, progress)
	require.Equal(t, text, progress[len(progress)-1])
}

func TestRequestPelicanOpenAIFallsBackToJSONWhenStreamIgnored(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"choices":[{"message":{"content":"<svg></svg>"}}]}`)
	}))
	defer server.Close()

	text, err := requestPelicanOpenAIText(http.DefaultClient, server.URL, "key", "gpt-test", "prompt", 0, "", nil)
	require.NoError(t, err)
	require.Equal(t, "<svg></svg>", text)
}

func TestRequestPelicanAnthropicStreams(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, "/v1/messages", r.URL.Path)
		var payload map[string]any
		require.NoError(t, json.NewDecoder(r.Body).Decode(&payload))
		require.Equal(t, true, payload["stream"])
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"<svg>\"}}\n\n")
		fmt.Fprint(w, "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"</svg>\"}}\n\n")
		fmt.Fprint(w, "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
	}))
	defer server.Close()

	text, err := requestPelicanAnthropicText(http.DefaultClient, server.URL, "key", "claude-test", "prompt", 100, nil)
	require.NoError(t, err)
	require.Equal(t, "<svg></svg>", text)
}

func TestRequestPelicanGatewayTimeoutIsClean(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(524)
		fmt.Fprint(w, `{"error":{"message":"error code: 524 at https://upstream.example/path"}}`)
	}))
	defer server.Close()

	_, err := requestPelicanOpenAIText(http.DefaultClient, server.URL, "key", "gpt-test", "prompt", 0, "", nil)
	require.Error(t, err)
	require.Contains(t, err.Error(), "upstream HTTP 524")
	require.NotContains(t, err.Error(), "example.com")
	require.NotContains(t, err.Error(), "https://")
}

func TestPelicanReadSSEStopsOnDoneMarker(t *testing.T) {
	reader, writer := io.Pipe()
	defer reader.Close()
	defer writer.Close()
	go func() {
		_, _ = writer.Write([]byte("data: [DONE]\n\n"))
	}()

	done := make(chan error, 1)
	go func() {
		done <- pelicanReadSSE(reader, func(string) error { return nil })
	}()
	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(time.Second):
		t.Fatal("pelicanReadSSE did not stop on [DONE]")
	}
}
