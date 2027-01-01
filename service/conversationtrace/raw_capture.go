package conversationtrace

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/klauspost/compress/zstd"
)

const rawRedacted = "[redacted]"

var rawSKPattern = regexp.MustCompile(`(?i)\bsk-[a-z0-9_-]{8,}\b`)

type rawRedactor struct {
	site    siteRedactor
	secrets []string
}

func newRawRedactor(hosts, secrets []string) rawRedactor {
	clean := make([]string, 0, len(secrets))
	for _, secret := range secrets {
		secret = strings.TrimSpace(secret)
		if len(secret) >= 4 {
			clean = append(clean, secret)
		}
	}
	slices.SortFunc(clean, func(a, b string) int {
		if len(a) == len(b) {
			return strings.Compare(a, b)
		}
		return len(b) - len(a)
	})
	return rawRedactor{site: newSiteRedactor(hosts), secrets: slices.Compact(clean)}
}

func (r rawRedactor) text(text string) string {
	for _, secret := range r.secrets {
		if secret != "" {
			text = strings.ReplaceAll(text, secret, rawRedacted)
		}
	}
	text = rawSKPattern.ReplaceAllString(text, rawRedacted)
	return r.site.text(text)
}

func isRawSensitiveHeader(name string) bool {
	switch strings.ToLower(strings.TrimSpace(name)) {
	case "authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key", "api-key", "x-goog-api-key", "x-auth-token", "x-access-token":
		return true
	}
	return false
}

func normalizeRawKey(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	name = strings.ReplaceAll(name, "_", "")
	name = strings.ReplaceAll(name, "-", "")
	return name
}

func isRawSensitiveKey(name string) bool {
	switch normalizeRawKey(name) {
	case "authorization", "proxyauthorization", "apikey", "xapikey", "xgoogapikey", "cookie", "setcookie", "clientsecret", "secretkey", "secretaccesskey", "accesstoken", "refreshtoken":
		return true
	}
	return false
}

func (r rawRedactor) value(raw json.RawMessage) any {
	switch common.GetJsonType(raw) {
	case "object":
		var object map[string]json.RawMessage
		if common.UnmarshalNoCopy(raw, &object) != nil {
			return r.text(string(raw))
		}
		result := make(map[string]any, len(object))
		keys := make([]string, 0, len(object))
		for key := range object {
			keys = append(keys, key)
		}
		slices.Sort(keys)
		for _, key := range keys {
			redactedKey := r.text(key)
			if redactedKey == "" {
				continue
			}
			if _, exists := result[redactedKey]; exists {
				base := redactedKey
				for n := 2; ; n++ {
					candidate := base + "#" + strconvItoa(n)
					if _, ok := result[candidate]; !ok {
						redactedKey = candidate
						break
					}
				}
			}
			if isRawSensitiveKey(key) {
				result[redactedKey] = rawRedacted
				continue
			}
			result[redactedKey] = r.value(object[key])
		}
		return result
	case "array":
		var items []json.RawMessage
		if common.UnmarshalNoCopy(raw, &items) != nil {
			return r.text(string(raw))
		}
		result := make([]any, len(items))
		for i, item := range items {
			result[i] = r.value(item)
		}
		return result
	case "string":
		return r.text(rawString(raw))
	default:
		return append(json.RawMessage(nil), raw...)
	}
}

func strconvItoa(n int) string {
	if n == 0 {
		return "0"
	}
	var digits [20]byte
	i := len(digits)
	for n > 0 {
		i--
		digits[i] = byte('0' + n%10)
		n /= 10
	}
	return string(digits[i:])
}

func decodeRawWireBody(data []byte, encoding string) ([]byte, string, bool) {
	encoding = strings.ToLower(strings.TrimSpace(encoding))
	if len(data) == 0 || encoding == "" || encoding == "identity" {
		return data, "", false
	}
	var reader io.ReadCloser
	var err error
	switch encoding {
	case "gzip", "x-gzip":
		reader, err = gzip.NewReader(bytes.NewReader(data))
	case "zstd":
		var decoder *zstd.Decoder
		decoder, err = zstd.NewReader(bytes.NewReader(data))
		if err == nil {
			reader = decoder.IOReadCloser()
		}
	default:
		return data, "base64", false
	}
	if err != nil {
		return data, "base64", false
	}
	defer reader.Close()
	decoded, err := io.ReadAll(io.LimitReader(reader, rawMaxBodySize+1))
	if err != nil {
		return data, "base64", false
	}
	if int64(len(decoded)) > rawMaxBodySize {
		return decoded[:rawMaxBodySize], "", true
	}
	return decoded, "", false
}

func redactRawBody(data []byte, contentType string, r rawRedactor) (any, string) {
	if len(data) == 0 {
		return nil, ""
	}
	if json.Valid(data) {
		return r.value(json.RawMessage(data)), ""
	}
	if utf8.Valid(data) {
		return r.text(string(data)), ""
	}
	return base64.StdEncoding.EncodeToString(data), "base64"
}

func sanitizeRawHeaders(headers http.Header, r rawRedactor) map[string][]string {
	if len(headers) == 0 {
		return nil
	}
	result := make(map[string][]string, len(headers))
	for name, values := range headers {
		key := r.text(name)
		if isRawSensitiveHeader(name) {
			result[key] = []string{rawRedacted}
			continue
		}
		clean := make([]string, len(values))
		for i, value := range values {
			clean[i] = r.text(value)
		}
		result[key] = clean
	}
	return result
}

func isRawSensitiveQuery(name string) bool {
	switch normalizeRawKey(name) {
	case "key", "apikey", "accesstoken", "token", "authorization", "xapikey", "signature", "sig":
		return true
	}
	return false
}

func sanitizeRawURL(raw string, r rawRedactor) string {
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return r.text(raw)
	}
	if parsed.User != nil {
		parsed.User = nil
	}
	query := parsed.Query()
	for key, values := range query {
		if isRawSensitiveQuery(key) {
			query[key] = []string{rawRedacted}
			continue
		}
		for i, value := range values {
			values[i] = r.text(value)
		}
		query[key] = values
	}
	parsed.RawQuery = query.Encode()
	parsed.Host = r.text(parsed.Host)
	parsed.Path = r.text(parsed.Path)
	return r.text(parsed.String())
}

type rawSSEBlock struct {
	raw  string
	data []string
}

func splitRawSSEBlocks(raw string) []rawSSEBlock {
	var blocks []rawSSEBlock
	for start := 0; start < len(raw); {
		nl := strings.Index(raw[start:], "\n\n")
		crlf := strings.Index(raw[start:], "\r\n\r\n")
		idx, sep := nl, 2
		if crlf >= 0 && (idx < 0 || crlf < idx) {
			idx, sep = crlf, 4
		}
		if idx < 0 {
			if strings.TrimSpace(raw[start:]) != "" {
				blocks = append(blocks, parseRawSSEBlock(raw[start:]))
			}
			break
		}
		end := start + idx + sep
		blocks = append(blocks, parseRawSSEBlock(raw[start:end]))
		start = end
	}
	return blocks
}

func parseRawSSEBlock(block string) rawSSEBlock {
	item := rawSSEBlock{raw: block}
	for line := range strings.SplitSeq(block, "\n") {
		line = strings.TrimSuffix(line, "\r")
		if value, ok := strings.CutPrefix(line, "data:"); ok {
			item.data = append(item.data, strings.TrimPrefix(value, " "))
		}
	}
	return item
}

func rawSSEPayload(block rawSSEBlock) []byte {
	if len(block.data) == 0 {
		return nil
	}
	return []byte(strings.Join(block.data, "\n"))
}

func isRawSSE(contentType string, raw []byte) bool {
	if strings.Contains(strings.ToLower(contentType), "text/event-stream") {
		return true
	}
	trimmed := bytes.TrimSpace(raw)
	return bytes.HasPrefix(trimmed, []byte("data:")) || bytes.HasPrefix(trimmed, []byte("event:"))
}

func collectRawUsage(raw []byte, out *[]json.RawMessage) {
	switch common.GetJsonType(raw) {
	case "object":
		var object map[string]json.RawMessage
		if common.UnmarshalNoCopy(raw, &object) != nil {
			return
		}
		for _, key := range []string{"usage", "usageMetadata", "usage_metadata"} {
			if value, ok := object[key]; ok && common.GetJsonType(value) == "object" {
				*out = append(*out, append(json.RawMessage(nil), value...))
			}
		}
		for _, key := range []string{"response", "message", "choices", "data", "result"} {
			if value, ok := object[key]; ok {
				collectRawUsage(value, out)
			}
		}
	case "array":
		var items []json.RawMessage
		if common.UnmarshalNoCopy(raw, &items) == nil {
			for _, item := range items {
				collectRawUsage(item, out)
			}
		}
	}
}

func extractRawUsage(raw []byte, contentType string, r rawRedactor) (json.RawMessage, []json.RawMessage) {
	var events []json.RawMessage
	if isRawSSE(contentType, raw) {
		for _, block := range splitRawSSEBlocks(string(raw)) {
			if payload := rawSSEPayload(block); len(payload) > 0 {
				collectRawUsage(payload, &events)
			}
		}
	} else {
		collectRawUsage(raw, &events)
	}
	if len(events) == 0 {
		return nil, nil
	}
	bestIndex, bestSize := 0, -1
	redacted := make([]json.RawMessage, 0, len(events))
	for i, event := range events {
		var object map[string]json.RawMessage
		score := 0
		if common.UnmarshalNoCopy(event, &object) == nil {
			score = len(object)
		}
		if score >= bestSize {
			bestIndex, bestSize = i, score
		}
		data, err := common.Marshal(r.value(event))
		if err != nil {
			continue
		}
		redacted = append(redacted, data)
	}
	if len(redacted) == 0 {
		return nil, nil
	}
	if bestIndex >= len(redacted) {
		bestIndex = len(redacted) - 1
	}
	if len(redacted) == 1 {
		return redacted[0], nil
	}
	return redacted[bestIndex], redacted
}

func rawResponseFields(raw []byte) (id, model string) {
	var object map[string]json.RawMessage
	if common.UnmarshalNoCopy(raw, &object) != nil {
		return "", ""
	}
	if value, ok := object["id"]; ok && common.GetJsonType(value) == "string" {
		id = rawString(value)
	}
	if value, ok := object["model"]; ok && common.GetJsonType(value) == "string" {
		model = rawString(value)
	}
	for _, key := range []string{"response", "message"} {
		if value, ok := object[key]; ok && common.GetJsonType(value) == "object" {
			nestedID, nestedModel := rawResponseFields(value)
			if nestedID != "" {
				id = nestedID
			}
			if nestedModel != "" {
				model = nestedModel
			}
		}
	}
	return id, model
}

func extractRawResponseMeta(raw []byte, contentType string, r rawRedactor) (id, model string) {
	consume := func(data []byte) {
		nextID, nextModel := rawResponseFields(data)
		if nextID != "" {
			id = r.text(nextID)
		}
		if nextModel != "" {
			model = r.text(nextModel)
		}
	}
	if isRawSSE(contentType, raw) {
		for _, block := range splitRawSSEBlocks(string(raw)) {
			if payload := rawSSEPayload(block); len(payload) > 0 {
				consume(payload)
			}
		}
		return id, model
	}
	consume(raw)
	return id, model
}

func rawBodyMetadata(raw []byte) (sessionID, promptCacheKey string) {
	var object map[string]json.RawMessage
	if common.UnmarshalNoCopy(raw, &object) != nil {
		return "", ""
	}
	for _, key := range []string{"session_id", "sessionId", "conversation_id"} {
		if value, ok := object[key]; ok && common.GetJsonType(value) == "string" {
			sessionID = strings.TrimSpace(rawString(value))
			break
		}
	}
	if sessionID == "" {
		if value, ok := object["conversation"]; ok {
			switch common.GetJsonType(value) {
			case "string":
				sessionID = strings.TrimSpace(rawString(value))
			case "object":
				var conversation map[string]json.RawMessage
				if common.UnmarshalNoCopy(value, &conversation) == nil {
					if id, ok := conversation["id"]; ok && common.GetJsonType(id) == "string" {
						sessionID = strings.TrimSpace(rawString(id))
					}
				}
			}
		}
	}
	for _, key := range []string{"prompt_cache_key", "promptCacheKey"} {
		if value, ok := object[key]; ok && common.GetJsonType(value) == "string" {
			promptCacheKey = strings.TrimSpace(rawString(value))
			break
		}
	}
	if metadata, ok := object["metadata"]; ok && common.GetJsonType(metadata) == "object" {
		var nested map[string]json.RawMessage
		if common.UnmarshalNoCopy(metadata, &nested) == nil {
			if sessionID == "" {
				if value, ok := nested["session_id"]; ok && common.GetJsonType(value) == "string" {
					sessionID = strings.TrimSpace(rawString(value))
				}
			}
			if promptCacheKey == "" {
				if value, ok := nested["prompt_cache_key"]; ok && common.GetJsonType(value) == "string" {
					promptCacheKey = strings.TrimSpace(rawString(value))
				}
			}
		}
	}
	return sessionID, promptCacheKey
}

func extractClientRawMetadata(c *gin.Context) (sessionID, promptCacheKey string) {
	if c == nil || c.Request == nil {
		return "", ""
	}
	for _, name := range []string{"X-New-API-Conversation-ID", "Conversation-Id", "Session-Id", "Session_id", "X-Session-Id", "X-Conversation-Id", "session_id"} {
		if value := strings.TrimSpace(c.Request.Header.Get(name)); value != "" {
			sessionID = value
			break
		}
	}
	storage, err := common.GetBodyStorage(c)
	if err != nil {
		return sessionID, promptCacheKey
	}
	values, err := common.ReadBodyJSONFields(storage,
		"session_id", "sessionId", "conversation_id", "conversation",
		"prompt_cache_key", "promptCacheKey", "metadata.session_id", "metadata.prompt_cache_key",
	)
	if err != nil {
		return sessionID, promptCacheKey
	}
	read := func(index int) string {
		if index >= len(values) || !values[index].Exists() {
			return ""
		}
		raw := values[index].String()
		if strings.HasPrefix(raw, "{") {
			var object map[string]json.RawMessage
			if common.Unmarshal([]byte(raw), &object) == nil {
				if id, ok := object["id"]; ok && common.GetJsonType(id) == "string" {
					return strings.TrimSpace(rawString(id))
				}
			}
			return ""
		}
		return strings.TrimSpace(raw)
	}
	if sessionID == "" {
		for _, index := range []int{0, 1, 2, 3, 6} {
			if value := read(index); value != "" {
				sessionID = value
				break
			}
		}
	}
	for _, index := range []int{4, 5, 7} {
		if value := read(index); value != "" {
			promptCacheKey = value
			break
		}
	}
	return sessionID, promptCacheKey
}

func rawRequestSecrets(c *gin.Context, info *relaycommon.RelayInfo, req *http.Request) []string {
	var secrets []string
	add := func(value string) {
		value = strings.TrimSpace(value)
		if len(value) >= 4 {
			secrets = append(secrets, value)
		}
	}
	if info != nil {
		if info.ChannelMeta != nil {
			add(info.ApiKey)
			for part := range strings.SplitSeq(info.ApiKey, "|") {
				add(part)
			}
		}
		add(info.TokenKey)
	}
	collect := func(header http.Header) {
		for _, name := range []string{"Authorization", "Proxy-Authorization", "X-Api-Key", "Api-Key", "X-Goog-Api-Key"} {
			for _, value := range header.Values(name) {
				add(value)
				if token, ok := strings.CutPrefix(value, "Bearer "); ok {
					add(token)
				}
			}
		}
	}
	if c != nil && c.Request != nil {
		collect(c.Request.Header)
	}
	if req != nil {
		collect(req.Header)
		if req.URL != nil {
			for key, values := range req.URL.Query() {
				if isRawSensitiveQuery(key) {
					for _, value := range values {
						add(value)
					}
				}
			}
		}
	}
	return secrets
}

func readRawRequestBody(req *http.Request, limit int64) ([]byte, bool) {
	if req == nil || req.Body == nil {
		return nil, false
	}
	if req.GetBody != nil {
		reader, err := req.GetBody()
		if err == nil {
			data, readErr := io.ReadAll(io.LimitReader(reader, limit+1))
			_ = reader.Close()
			if readErr == nil {
				if int64(len(data)) > limit {
					return data[:limit], true
				}
				return data, false
			}
		}
	}
	if req.ContentLength >= 0 && req.ContentLength <= limit {
		data, err := io.ReadAll(io.LimitReader(req.Body, limit+1))
		if err == nil {
			truncated := int64(len(data)) > limit
			if truncated {
				data = data[:limit]
			}
			req.Body = io.NopCloser(bytes.NewReader(data))
			req.GetBody = func() (io.ReadCloser, error) {
				return io.NopCloser(bytes.NewReader(data)), nil
			}
			req.ContentLength = int64(len(data))
			return data, truncated
		}
	}
	return nil, true
}

type RawCapture struct {
	mu   sync.Mutex
	once sync.Once

	meta               RawMeta
	startedAt          time.Time
	requestStartedAt   time.Time
	requestBody        []byte
	requestTruncated   bool
	requestContentType string
	requestEncoding    string
	requestMethod      string
	upstreamURL        string
	requestHeaders     http.Header

	responseBody      bytes.Buffer
	responseTruncated bool
	responseStatus    int
	responseContent   string
	responseEncoding  string
	responseHeaders   http.Header
	responseEOF       bool
	responseErr       error
	finished          bool
}

type RawMeta struct {
	RequestID         string
	UpstreamRequestID string
	ListUsername      string
	Protocol          string
	UpstreamProtocol  string
	Model             string
	UpstreamModel     string
	ChannelID         int
	ChannelName       string
	ChannelType       int
	RetryIndex        int
	Stream            bool
	StartedAt         time.Time
	SiteHosts         []string
	Secrets           []string
	SessionID         string
	PromptCacheKey    string
}

func StartRawCapture(c *gin.Context, info *relaycommon.RelayInfo, req *http.Request) *RawCapture {
	if c == nil || c.Request == nil || info == nil || req == nil || info.IsChannelTest || !ShouldCaptureRaw(info.UserId, info.UsingGroup, info.OriginModelName) {
		return nil
	}
	started := time.Now().UTC()
	requestStarted := info.StartTime
	if requestStarted.IsZero() {
		requestStarted = started
	}
	requestID := strings.TrimSpace(c.GetString(common.RequestIdKey))
	if requestID == "" {
		requestID = strings.TrimSpace(info.RequestId)
	}
	upstreamFormat := string(info.GetFinalRequestRelayFormat())
	sessionID, promptCacheKey := extractClientRawMetadata(c)
	upstreamModel := ""
	channelID, channelType := 0, 0
	if info.ChannelMeta != nil {
		upstreamModel = info.UpstreamModelName
		channelID, channelType = info.ChannelId, info.ChannelType
	}
	channelName := strings.TrimSpace(c.GetString("channel_name"))
	meta := RawMeta{
		RequestID: requestID, ListUsername: strings.TrimSpace(c.GetString("username")),
		Protocol: string(info.RelayFormat), UpstreamProtocol: upstreamFormat,
		Model: info.OriginModelName, UpstreamModel: upstreamModel,
		ChannelID: channelID, ChannelName: channelName, ChannelType: channelType,
		RetryIndex: info.RetryIndex, Stream: info.IsStream, StartedAt: requestStarted,
		SiteHosts: SiteHosts(c.Request.Host), Secrets: rawRequestSecrets(c, info, req),
		SessionID: sessionID, PromptCacheKey: promptCacheKey,
	}
	upstreamURL := ""
	if req.URL != nil {
		upstreamURL = req.URL.String()
	}
	capture := &RawCapture{
		meta: meta, startedAt: started, requestStartedAt: requestStarted,
		requestContentType: req.Header.Get("Content-Type"), requestEncoding: req.Header.Get("Content-Encoding"),
		requestMethod: req.Method, upstreamURL: upstreamURL, requestHeaders: req.Header.Clone(),
	}
	capture.requestBody, capture.requestTruncated = readRawRequestBody(req, rawMaxBodySize)
	bodySession, bodyCacheKey := rawBodyMetadata(capture.requestBody)
	if capture.meta.SessionID == "" {
		capture.meta.SessionID = bodySession
	}
	if capture.meta.PromptCacheKey == "" {
		capture.meta.PromptCacheKey = bodyCacheKey
	}
	return capture
}

func (capture *RawCapture) WrapResponse(resp *http.Response) {
	if capture == nil || resp == nil {
		return
	}
	capture.mu.Lock()
	capture.responseStatus = resp.StatusCode
	capture.responseContent = resp.Header.Get("Content-Type")
	capture.responseHeaders = resp.Header.Clone()
	capture.responseEncoding = resp.Header.Get("Content-Encoding")
	if capture.meta.UpstreamRequestID == "" {
		for _, name := range []string{common.UpstreamRequestIdKey, "X-Request-Id", "Request-Id", "Openai-Request-Id"} {
			if value := strings.TrimSpace(resp.Header.Get(name)); value != "" {
				capture.meta.UpstreamRequestID = value
				break
			}
		}
	}
	body := resp.Body
	capture.mu.Unlock()
	if body == nil {
		capture.Finish(nil)
		return
	}
	resp.Body = &rawCaptureBody{ReadCloser: body, capture: capture}
}

func (capture *RawCapture) appendResponse(data []byte) {
	if len(data) == 0 {
		return
	}
	capture.mu.Lock()
	defer capture.mu.Unlock()
	if capture.finished {
		return
	}
	remaining := rawMaxBodySize - capture.responseBody.Len()
	if remaining <= 0 {
		capture.responseTruncated = true
		return
	}
	if len(data) > remaining {
		_, _ = capture.responseBody.Write(data[:remaining])
		capture.responseTruncated = true
		return
	}
	_, _ = capture.responseBody.Write(data)
}

func (capture *RawCapture) Finish(err error) {
	if capture == nil {
		return
	}
	capture.once.Do(func() {
		capture.mu.Lock()
		if err != nil && capture.responseErr == nil {
			capture.responseErr = err
		}
		if capture.finished {
			capture.mu.Unlock()
			return
		}
		capture.finished = true
		// Freeze the finish timestamp and deep-copy the capture under the
		// lock so the request goroutine only does cheap memory work. All
		// redaction/SSE parsing/marshalling and disk writes run on the
		// background worker.
		finishedAt := time.Now().UTC()
		snapshot := capture.snapshotLocked(finishedAt)
		// The snapshot owns independent copies; release the large streaming
		// buffer and request body promptly (the capture is terminal).
		capture.responseBody = bytes.Buffer{}
		capture.requestBody = nil
		capture.mu.Unlock()
		enqueueRawCaptureJob(rawCaptureJob{snapshot: snapshot})
	})
}

// rawCaptureSnapshot is an immutable, deep-copied point-in-time view of a
// finished capture. It is assembled on the request goroutine under
// capture.mu and read only by the single background worker, so the byte
// slices, headers and meta slices never alias mutable capture state.
type rawCaptureSnapshot struct {
	finishedAt time.Time

	meta               RawMeta
	startedAt          time.Time
	requestStartedAt   time.Time
	requestBody        []byte
	requestTruncated   bool
	requestContentType string
	requestEncoding    string
	requestMethod      string
	upstreamURL        string
	requestHeaders     http.Header

	responseBody      []byte
	responseTruncated bool
	responseStatus    int
	responseContent   string
	responseEncoding  string
	responseHeaders   http.Header
	responseErr       error
}

// snapshotLocked deep-copies every slice, map and header the worker will
// read. The caller must hold capture.mu.
func (capture *RawCapture) snapshotLocked(finishedAt time.Time) *rawCaptureSnapshot {
	meta := capture.meta
	meta.SiteHosts = append([]string(nil), capture.meta.SiteHosts...)
	meta.Secrets = append([]string(nil), capture.meta.Secrets...)
	return &rawCaptureSnapshot{
		finishedAt:         finishedAt,
		meta:               meta,
		startedAt:          capture.startedAt,
		requestStartedAt:   capture.requestStartedAt,
		requestBody:        append([]byte(nil), capture.requestBody...),
		requestTruncated:   capture.requestTruncated,
		requestContentType: capture.requestContentType,
		requestEncoding:    capture.requestEncoding,
		requestMethod:      capture.requestMethod,
		upstreamURL:        capture.upstreamURL,
		requestHeaders:     capture.requestHeaders.Clone(),

		responseBody:      append([]byte(nil), capture.responseBody.Bytes()...),
		responseTruncated: capture.responseTruncated,
		responseStatus:    capture.responseStatus,
		responseContent:   capture.responseContent,
		responseEncoding:  capture.responseEncoding,
		responseHeaders:   capture.responseHeaders.Clone(),
		responseErr:       capture.responseErr,
	}
}

// buildRawRecordFromSnapshot performs redaction, body/SSE parsing and JSON
// serialization for an immutable snapshot. It never touches the raw store or
// its locks and runs on the background worker.
func buildRawRecordFromSnapshot(snapshot *rawCaptureSnapshot) (*RawRecord, string, error) {
	finishedAt := snapshot.finishedAt
	meta := snapshot.meta
	startedAt := snapshot.startedAt
	requestStartedAt := snapshot.requestStartedAt
	requestBody := snapshot.requestBody
	responseBody := snapshot.responseBody
	requestContentType := snapshot.requestContentType
	requestContentEncoding := snapshot.requestEncoding
	requestMethod := snapshot.requestMethod
	upstreamURL := snapshot.upstreamURL
	requestHeaders := snapshot.requestHeaders
	responseStatus := snapshot.responseStatus
	responseContent := snapshot.responseContent
	responseContentEncoding := snapshot.responseEncoding
	responseHeaders := snapshot.responseHeaders
	requestTruncated := snapshot.requestTruncated
	responseTruncated := snapshot.responseTruncated
	responseErr := snapshot.responseErr

	redactor := newRawRedactor(meta.SiteHosts, meta.Secrets)
	requestBody, requestEncoding, requestDecodeTruncated := decodeRawWireBody(requestBody, requestContentEncoding)
	responseBody, responseEncoding, responseDecodeTruncated := decodeRawWireBody(responseBody, responseContentEncoding)
	requestValue, requestValueEncoding := redactRawBody(requestBody, requestContentType, redactor)
	responseValue, responseValueEncoding := redactRawBody(responseBody, responseContent, redactor)
	requestJSON, err := common.Marshal(requestValue)
	if err != nil {
		return nil, "", err
	}
	responseJSON, err := common.Marshal(responseValue)
	if err != nil {
		return nil, "", err
	}
	if requestValueEncoding != "" {
		requestEncoding = requestValueEncoding
	}
	if responseValueEncoding != "" {
		responseEncoding = responseValueEncoding
	}
	usage, usageEvents := extractRawUsage(responseBody, responseContent, redactor)
	responseID, responseModel := extractRawResponseMeta(responseBody, responseContent, redactor)
	var streamEvents []string
	if isRawSSE(responseContent, responseBody) {
		for _, block := range splitRawSSEBlocks(string(responseBody)) {
			if block.raw != "" {
				streamEvents = append(streamEvents, redactor.text(block.raw))
			}
		}
	}
	errorText := ""
	if responseErr != nil {
		errorText = redactor.text(responseErr.Error())
	}
	record := &RawRecord{
		Version: rawVersion, ID: newRawRecordID(),
		RequestID: redactor.text(meta.RequestID), UpstreamRequestID: redactor.text(meta.UpstreamRequestID), ResponseID: responseID,
		RequestStartedAt: requestStartedAt, CreatedAt: startedAt, DurationMS: finishedAt.Sub(startedAt).Milliseconds(),
		Protocol: redactor.text(meta.Protocol), UpstreamProtocol: redactor.text(meta.UpstreamProtocol),
		Model: redactor.text(meta.Model), UpstreamModel: redactor.text(meta.UpstreamModel), ResponseModel: responseModel,
		ChannelID: meta.ChannelID, ChannelName: redactor.text(meta.ChannelName), ChannelType: meta.ChannelType,
		RequestMethod: requestMethod, UpstreamURL: sanitizeRawURL(upstreamURL, redactor),
		RequestHeaders: sanitizeRawHeaders(requestHeaders, redactor), ResponseHeaders: sanitizeRawHeaders(responseHeaders, redactor),
		RetryIndex: meta.RetryIndex, Stream: meta.Stream, StatusCode: responseStatus, ContentType: redactor.text(responseContent),
		RequestContentEncoding: requestContentEncoding, ResponseContentEncoding: responseContentEncoding,
		SessionID: redactor.text(meta.SessionID), PromptCacheKey: redactor.text(meta.PromptCacheKey),
		Usage: usage, UsageEvents: usageEvents,
		Request: requestJSON, Response: responseJSON, StreamEvents: streamEvents,
		RequestEncoding: requestEncoding, ResponseEncoding: responseEncoding,
		Truncated: requestTruncated || responseTruncated || requestDecodeTruncated || responseDecodeTruncated, Error: errorText,
	}
	return record, meta.ListUsername, nil
}

type rawCaptureBody struct {
	io.ReadCloser
	capture *RawCapture
}

func (body *rawCaptureBody) Read(p []byte) (int, error) {
	n, err := body.ReadCloser.Read(p)
	if n > 0 {
		body.capture.appendResponse(p[:n])
	}
	if err == io.EOF {
		body.capture.mu.Lock()
		body.capture.responseEOF = true
		body.capture.mu.Unlock()
		body.capture.Finish(nil)
	} else if err != nil {
		body.capture.Finish(err)
	}
	return n, err
}

func (body *rawCaptureBody) Close() error {
	err := body.ReadCloser.Close()
	body.capture.mu.Lock()
	if !body.capture.responseEOF {
		body.capture.responseTruncated = true
	}
	body.capture.mu.Unlock()
	body.capture.Finish(err)
	return err
}
