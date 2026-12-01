package channel

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"

	"github.com/gin-gonic/gin"
	"github.com/klauspost/compress/zstd"
)

func newCompressTestRequest(t *testing.T, payload []byte) *http.Request {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, "http://upstream.example/v1/responses", bytes.NewReader(payload))
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.ContentLength = int64(len(payload))
	req.Header.Set("Content-Type", "application/json")
	return req
}

func withGzipChannels(t *testing.T, ids string) {
	t.Helper()
	os.Setenv("UPSTREAM_GZIP_CHANNELS", ids)
	ResetUpstreamGzipChannelsForTest()
	t.Cleanup(func() {
		os.Unsetenv("UPSTREAM_GZIP_CHANNELS")
		ResetUpstreamGzipChannelsForTest()
	})
}

func TestMaybeCompressUpstreamBody_CompressesWhitelistedChannel(t *testing.T) {
	withGzipChannels(t, "235,999")

	payload := []byte(`{"model":"gpt-6-luna","input":"` + strings.Repeat("hello world ", 8000) + `"}`)
	req := newCompressTestRequest(t, payload)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())

	MaybeCompressUpstreamBody(c, &common.RelayInfo{ChannelMeta: &common.ChannelMeta{ChannelId: 235}}, req)

	if got := req.Header.Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", got)
	}
	if req.ContentLength >= int64(len(payload)) {
		t.Fatalf("compressed length %d not smaller than %d", req.ContentLength, len(payload))
	}
	if req.TransferEncoding != nil {
		t.Fatalf("TransferEncoding should be cleared")
	}
	if req.TransferEncoding != nil || req.Header.Get("Content-Length") == "" {
		t.Fatalf("Content-Length header missing")
	}

	compressed, err := io.ReadAll(req.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	if int64(len(compressed)) != req.ContentLength {
		t.Fatalf("ContentLength %d != actual %d", req.ContentLength, len(compressed))
	}

	zr, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		t.Fatalf("gzip reader: %v", err)
	}
	got, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("decompress: %v", err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatalf("roundtrip mismatch: got %d bytes, want %d", len(got), len(payload))
	}

	// GetBody 必须能重放出同样的压缩字节（transport 重试依赖它）
	if req.GetBody == nil {
		t.Fatalf("GetBody is nil")
	}
	rc, err := req.GetBody()
	if err != nil {
		t.Fatalf("GetBody: %v", err)
	}
	replay, err := io.ReadAll(rc)
	_ = rc.Close()
	if err != nil {
		t.Fatalf("read replay: %v", err)
	}
	if !bytes.Equal(replay, compressed) {
		t.Fatalf("replay mismatch")
	}
}

func TestMaybeCompressUpstreamBody_SkipsNonWhitelisted(t *testing.T) {
	withGzipChannels(t, "235")

	payload := []byte(`{"a":"` + strings.Repeat("x", 100000) + `"}`)
	req := newCompressTestRequest(t, payload)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())

	MaybeCompressUpstreamBody(c, &common.RelayInfo{ChannelMeta: &common.ChannelMeta{ChannelId: 1}}, req)

	if got := req.Header.Get("Content-Encoding"); got != "" {
		t.Fatalf("non-whitelisted channel got Content-Encoding %q", got)
	}
	if req.ContentLength != int64(len(payload)) {
		t.Fatalf("body changed: %d != %d", req.ContentLength, len(payload))
	}
}

func TestMaybeCompressUpstreamBody_SkipsSmallBody(t *testing.T) {
	withGzipChannels(t, "235")

	payload := []byte(`{"a":"small"}`)
	req := newCompressTestRequest(t, payload)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())

	MaybeCompressUpstreamBody(c, &common.RelayInfo{ChannelMeta: &common.ChannelMeta{ChannelId: 235}}, req)

	if got := req.Header.Get("Content-Encoding"); got != "" {
		t.Fatalf("small body should stay plain, got %q", got)
	}
	body, _ := io.ReadAll(req.Body)
	if !bytes.Equal(body, payload) {
		t.Fatalf("small body was modified")
	}
}

func TestMaybeCompressUpstreamBody_SkipsUnknownLength(t *testing.T) {
	withGzipChannels(t, "235")

	payload := []byte(`{"a":"` + strings.Repeat("y", 100000) + `"}`)
	req := newCompressTestRequest(t, payload)
	req.ContentLength = -1
	c, _ := gin.CreateTestContext(httptest.NewRecorder())

	MaybeCompressUpstreamBody(c, &common.RelayInfo{ChannelMeta: &common.ChannelMeta{ChannelId: 235}}, req)

	if got := req.Header.Get("Content-Encoding"); got != "" {
		t.Fatalf("unknown length should stay plain, got %q", got)
	}
	body, _ := io.ReadAll(req.Body)
	if !bytes.Equal(body, payload) {
		t.Fatalf("body was modified")
	}
}

func TestMaybeCompressUpstreamBody_ChannelSettingOverridesWhitelist(t *testing.T) {
	withGzipChannels(t, "")

	payload := []byte(`{"model":"gpt-6-luna","input":"` + strings.Repeat("hello world ", 8000) + `"}`)
	req := newCompressTestRequest(t, payload)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &common.RelayInfo{ChannelMeta: &common.ChannelMeta{ChannelId: 244, ChannelSetting: dto.ChannelSettings{UpstreamBodyEncoding: "gzip"}}}

	MaybeCompressUpstreamBody(c, info, req)

	if got := req.Header.Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", got)
	}
}

func TestMaybeCompressUpstreamBody_ChannelSettingNoneDisablesWhitelist(t *testing.T) {
	withGzipChannels(t, "244")

	payload := []byte(`{"a":"` + strings.Repeat("x", 100000) + `"}`)
	req := newCompressTestRequest(t, payload)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &common.RelayInfo{ChannelMeta: &common.ChannelMeta{ChannelId: 244, ChannelSetting: dto.ChannelSettings{UpstreamBodyEncoding: "none"}}}

	MaybeCompressUpstreamBody(c, info, req)

	if got := req.Header.Get("Content-Encoding"); got != "" {
		t.Fatalf("explicit none should stay plain, got %q", got)
	}
	if req.ContentLength != int64(len(payload)) {
		t.Fatalf("body changed: %d != %d", req.ContentLength, len(payload))
	}
}

func TestMaybeCompressUpstreamBody_ZstdChannelSetting(t *testing.T) {
	withGzipChannels(t, "")

	payload := []byte(`{"a":"` + strings.Repeat("zstd payload ", 8000) + `"}`)
	req := newCompressTestRequest(t, payload)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &common.RelayInfo{ChannelMeta: &common.ChannelMeta{ChannelId: 244, ChannelSetting: dto.ChannelSettings{UpstreamBodyEncoding: "zstd"}}}

	MaybeCompressUpstreamBody(c, info, req)
	if got := req.Header.Get("Content-Encoding"); got != "zstd" {
		t.Fatalf("Content-Encoding = %q, want zstd", got)
	}
	compressed, err := io.ReadAll(req.Body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	zr, err := zstd.NewReader(bytes.NewReader(compressed))
	if err != nil {
		t.Fatalf("zstd reader: %v", err)
	}
	defer zr.Close()
	got, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("decompress: %v", err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatalf("zstd roundtrip mismatch")
	}
}
