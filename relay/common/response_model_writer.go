package common

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
)

// responseModelJSONPaths lists the model fields an upstream may declare in a
// response body. Only these well-known fields are rewritten so user data
// inside tool arguments or message content is never touched.
var responseModelJSONPaths = []string{
	"model",
	"modelVersion",
	"message.model",
	"response.model",
}

// RewriteResponseModelJSON replaces the model fields in a JSON response body
// with the requested model name. It returns the original bytes when the body
// is not valid JSON or the requested model is empty. The original slice is
// never modified.
func RewriteResponseModelJSON(data []byte, model string) []byte {
	model = strings.TrimSpace(model)
	if model == "" || len(data) == 0 || !json.Valid(data) {
		return data
	}
	out := data
	changed := false
	for _, path := range responseModelJSONPaths {
		if !ojson.GetBytes(out, path).Exists() {
			continue
		}
		next, err := ojson.SetBytes(out, path, model)
		if err != nil {
			continue
		}
		out = next
		changed = true
	}
	if !changed {
		return data
	}
	return out
}

type responseModelBodyMode uint8

const (
	responseModelModeUndecided responseModelBodyMode = iota
	responseModelModeJSON
	responseModelModeSSE
	responseModelModePassthrough
)

// ResponseModelWriter wraps a gin ResponseWriter and rewrites upstream model
// declarations in the actual HTTP body to the requested model. JSON responses
// and SSE data events are supported; binary and other content types pass
// through unchanged. It also keeps Content-Length in sync when present.
type ResponseModelWriter struct {
	gin.ResponseWriter
	model string

	mu      sync.Mutex
	mode    responseModelBodyMode
	buf     []byte
	lineBuf []byte
}

// WrapResponseModelWriter installs a ResponseModelWriter on c when model is
// non-empty and the writer is not already one. It returns the installed
// wrapper, or nil when nothing was wrapped.
func WrapResponseModelWriter(c *gin.Context, model string) *ResponseModelWriter {
	if c == nil || c.Writer == nil {
		return nil
	}
	model = strings.TrimSpace(model)
	if model == "" {
		return nil
	}
	if existing, ok := c.Writer.(*ResponseModelWriter); ok {
		return existing
	}
	writer := &ResponseModelWriter{ResponseWriter: c.Writer, model: model}
	c.Writer = writer
	return writer
}

func (w *ResponseModelWriter) detectMode() responseModelBodyMode {
	contentType := strings.ToLower(w.Header().Get("Content-Type"))
	switch {
	case strings.Contains(contentType, "text/event-stream"):
		return responseModelModeSSE
	case strings.Contains(contentType, "json"):
		return responseModelModeJSON
	case contentType == "":
		return responseModelModeUndecided
	default:
		return responseModelModePassthrough
	}
}

func (w *ResponseModelWriter) currentMode() responseModelBodyMode {
	if w.mode == responseModelModeUndecided {
		w.mode = w.detectMode()
	}
	return w.mode
}

func (w *ResponseModelWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	switch w.currentMode() {
	case responseModelModeSSE:
		return w.writeSSE(p)
	case responseModelModeJSON:
		return w.writeJSON(p)
	case responseModelModePassthrough:
		return w.ResponseWriter.Write(p)
	default:
		return w.writeUndecided(p)
	}
}

// writeUndecided handles responses whose Content-Type was not set (some
// upstreams omit it). The first non-whitespace byte distinguishes JSON and
// SSE from binary passthrough so model fields are still rewritten.
func (w *ResponseModelWriter) writeUndecided(p []byte) (int, error) {
	w.buf = append(w.buf, p...)
	trimmed := bytes.TrimSpace(w.buf)
	if len(trimmed) == 0 {
		return len(p), nil
	}
	switch {
	case trimmed[0] == '{' || trimmed[0] == '[':
		w.mode = responseModelModeJSON
		buffered := w.buf
		w.buf = nil
		if !json.Valid(buffered) {
			w.buf = buffered
			return len(p), nil
		}
		out := RewriteResponseModelJSON(buffered, w.model)
		w.syncContentLength(len(out))
		if _, err := w.ResponseWriter.Write(out); err != nil {
			return 0, err
		}
		return len(p), nil
	case bytes.HasPrefix(trimmed, []byte("data:")) || bytes.HasPrefix(trimmed, []byte("event:")) ||
		bytes.HasPrefix(trimmed, []byte("retry:")) || trimmed[0] == ':':
		w.mode = responseModelModeSSE
		buffered := w.buf
		w.buf = nil
		_, err := w.writeSSE(buffered)
		if err != nil {
			return 0, err
		}
		return len(p), nil
	default:
		w.mode = responseModelModePassthrough
		buffered := w.buf
		w.buf = nil
		if _, err := w.ResponseWriter.Write(buffered); err != nil {
			return 0, err
		}
		return len(p), nil
	}
}

func (w *ResponseModelWriter) WriteString(s string) (int, error) {
	if _, err := w.Write([]byte(s)); err != nil {
		return 0, err
	}
	return len(s), nil
}

func (w *ResponseModelWriter) writeJSON(p []byte) (int, error) {
	w.buf = append(w.buf, p...)
	if !json.Valid(w.buf) {
		return len(p), nil
	}
	out := RewriteResponseModelJSON(w.buf, w.model)
	w.buf = nil
	w.syncContentLength(len(out))
	if _, err := w.ResponseWriter.Write(out); err != nil {
		return 0, err
	}
	return len(p), nil
}

func (w *ResponseModelWriter) writeSSE(p []byte) (int, error) {
	w.lineBuf = append(w.lineBuf, p...)
	for {
		newline := bytes.IndexByte(w.lineBuf, '\n')
		if newline < 0 {
			break
		}
		line := w.lineBuf[:newline+1]
		out := rewriteResponseModelSSELine(line, w.model)
		if _, err := w.ResponseWriter.Write(out); err != nil {
			w.lineBuf = w.lineBuf[len(line):]
			return 0, err
		}
		w.lineBuf = w.lineBuf[newline+1:]
	}
	if len(w.lineBuf) == 0 {
		w.lineBuf = nil
	} else {
		w.lineBuf = append([]byte(nil), w.lineBuf...)
	}
	return len(p), nil
}

func (w *ResponseModelWriter) syncContentLength(length int) {
	if w.Header().Get("Content-Length") == "" {
		return
	}
	w.Header().Set("Content-Length", strconv.Itoa(length))
}

// Flush sends any buffered JSON or a trailing unterminated SSE line, then
// flushes the wrapped writer so streaming consumers receive events promptly.
func (w *ResponseModelWriter) Flush() {
	w.mu.Lock()
	mode := w.currentMode()
	if mode == responseModelModeUndecided && len(w.buf) > 0 {
		trimmed := bytes.TrimSpace(w.buf)
		if len(trimmed) > 0 && (trimmed[0] == '{' || trimmed[0] == '[') {
			mode = responseModelModeJSON
		} else if len(trimmed) > 0 {
			mode = responseModelModeSSE
		}
	}
	if mode == responseModelModeJSON && len(w.buf) > 0 {
		out := RewriteResponseModelJSON(w.buf, w.model)
		w.buf = nil
		w.syncContentLength(len(out))
		_, _ = w.ResponseWriter.Write(out)
	}
	if mode == responseModelModeSSE && len(w.lineBuf) > 0 && !holdsIncompleteSSEData(w.lineBuf) {
		out := rewriteResponseModelSSELine(w.lineBuf, w.model)
		w.lineBuf = nil
		_, _ = w.ResponseWriter.Write(out)
	}
	w.mu.Unlock()
	w.ResponseWriter.Flush()
}

// WriteHeaderNow fixes the body mode before headers are committed so a later
// write cannot observe a stale content type. A JSON response carrying the
// original Content-Length is committed by the first rewritten write instead,
// because the requested model name may change the body length.
func (w *ResponseModelWriter) WriteHeaderNow() {
	w.mu.Lock()
	mode := w.currentMode()
	deferJSON := mode == responseModelModeJSON && w.Header().Get("Content-Length") != ""
	w.mu.Unlock()
	if deferJSON {
		return
	}
	w.ResponseWriter.WriteHeaderNow()
}

// Unwrap exposes the wrapped writer to request plugins and stream helpers.
func (w *ResponseModelWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

// rewriteResponseModelSSELine rewrites a single SSE line when it is a JSON
// data event. Comment lines, event names, [DONE], and non-JSON payloads are
// returned byte-for-byte unchanged.
func rewriteResponseModelSSELine(line []byte, model string) []byte {
	newlineBytes := 0
	if bytes.HasSuffix(line, []byte("\r\n")) {
		newlineBytes = 2
	} else if bytes.HasSuffix(line, []byte("\n")) {
		newlineBytes = 1
	}
	body := line[:len(line)-newlineBytes]
	if !bytes.HasPrefix(body, []byte("data:")) {
		return line
	}
	payload := body[len("data:"):]
	leading := 0
	for leading < len(payload) && (payload[leading] == ' ' || payload[leading] == '\t') {
		leading++
	}
	trimmed := payload[leading:]
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return line
	}
	rewritten := RewriteResponseModelJSON(trimmed, model)
	if bytes.Equal(rewritten, trimmed) {
		return line
	}
	out := make([]byte, 0, leading+len("data:")+len(rewritten)+len(line)-len(payload))
	out = append(out, "data:"...)
	out = append(out, payload[:leading]...)
	out = append(out, rewritten...)
	out = append(out, line[len(line)-newlineBytes:]...)
	return out
}

// holdsIncompleteSSEData reports whether the buffered line is a data event
// whose JSON payload has not arrived completely yet. Flushing must keep it
// until the rest of the line arrives instead of emitting an unrewritten
// partial model name.
func holdsIncompleteSSEData(line []byte) bool {
	body := bytes.TrimRight(line, "\r\n")
	if len(body) <= len("data:") && bytes.HasPrefix([]byte("data:"), body) {
		// A flush may split the "data:" field name itself across writes.
		return true
	}
	if !bytes.HasPrefix(body, []byte("data:")) {
		return false
	}
	payload := bytes.TrimSpace(body[len("data:"):])
	if len(payload) == 0 {
		// "data:" may have been flushed before its payload arrived.
		return true
	}
	return payload[0] == '{' && !json.Valid(payload)
}
