package channel

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/relay/common"

	"github.com/gin-gonic/gin"
)

const (
	// 小于 32KB 的请求体压缩收益覆盖不了 CPU 与头部开销，直接明文发。
	upstreamGzipMinBytes = 32 << 10
	// 超过 64MB 不压，避免把大 body 整体读进内存。
	upstreamGzipMaxBytes = 64 << 20
)

var (
	upstreamGzipChannelsOnce sync.Once
	upstreamGzipChannels     map[int]struct{}
)

// upstreamGzipChannelSet 读取渠道白名单，只在名单内的渠道压缩上游请求体；默认为空，
// 即功能关闭。来源优先级：环境变量 UPSTREAM_GZIP_CHANNELS > 名单文件
// （UPSTREAM_GZIP_CHANNELS_FILE，默认 /data/upstream-gzip-channels.txt）。
// 文件内容支持逗号或换行分隔，便于不重建容器地调整灰度渠道。
func upstreamGzipChannelSet() map[int]struct{} {
	upstreamGzipChannelsOnce.Do(func() {
		upstreamGzipChannels = map[int]struct{}{}
		raw := strings.TrimSpace(os.Getenv("UPSTREAM_GZIP_CHANNELS"))
		if raw == "" {
			path := strings.TrimSpace(os.Getenv("UPSTREAM_GZIP_CHANNELS_FILE"))
			if path == "" {
				path = "/data/upstream-gzip-channels.txt"
			}
			if data, err := os.ReadFile(path); err == nil {
				raw = string(data)
			}
		}
		for _, part := range strings.FieldsFunc(raw, func(r rune) bool {
			return r == ',' || r == '\n' || r == '\r' || r == ' ' || r == '\t'
		}) {
			id, err := strconv.Atoi(strings.TrimSpace(part))
			if err != nil {
				continue
			}
			upstreamGzipChannels[id] = struct{}{}
		}
	})
	return upstreamGzipChannels
}

// ResetUpstreamGzipChannelsForTest 仅测试用：重置缓存的渠道名单。
func ResetUpstreamGzipChannelsForTest() {
	upstreamGzipChannelsOnce = sync.Once{}
	upstreamGzipChannels = nil
}

func restoreUpstreamBody(req *http.Request, data []byte) {
	req.Body = io.NopCloser(bytes.NewReader(data))
	req.ContentLength = int64(len(data))
	req.GetBody = func() (io.ReadCloser, error) {
		return io.NopCloser(bytes.NewReader(data)), nil
	}
}

// MaybeCompressUpstreamBody 对白名单渠道的 JSON 请求体做 gzip 压缩，
// 上游需支持 Content-Encoding: gzip 的请求体（实测 #235 gptzzz.ai 经 Cloudflare 可正常解压）。
// 任何一步不满足条件都保持明文，保证失败面最小。
func MaybeCompressUpstreamBody(c *gin.Context, info *common.RelayInfo, req *http.Request) {
	if req == nil || req.Body == nil || info == nil {
		return
	}
	if req.Method == http.MethodGet || req.Method == http.MethodHead {
		return
	}
	if _, ok := upstreamGzipChannelSet()[info.ChannelId]; !ok {
		return
	}
	// 已经带编码的不重复压（例如渠道 Header Override 自己设了）
	if req.Header.Get("Content-Encoding") != "" {
		return
	}
	if !strings.Contains(strings.ToLower(req.Header.Get("Content-Type")), "application/json") {
		return
	}
	// ContentLength <= 0 表示长度未知（流式 body），不读全量，避免破坏转发
	if req.ContentLength <= 0 || req.ContentLength < upstreamGzipMinBytes || req.ContentLength > upstreamGzipMaxBytes {
		return
	}

	data, err := io.ReadAll(io.LimitReader(req.Body, upstreamGzipMaxBytes+1))
	_ = req.Body.Close()
	if err != nil {
		logger.LogDebug(c, "upstream gzip: read body failed, keep plain: %v", err)
		return
	}
	if int64(len(data)) > upstreamGzipMaxBytes || len(data) < upstreamGzipMinBytes {
		restoreUpstreamBody(req, data)
		return
	}

	var buf bytes.Buffer
	buf.Grow(len(data)/2 + 64)
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
	if err != nil {
		restoreUpstreamBody(req, data)
		return
	}
	if _, err = zw.Write(data); err != nil {
		restoreUpstreamBody(req, data)
		return
	}
	if err = zw.Close(); err != nil {
		restoreUpstreamBody(req, data)
		return
	}
	compressed := buf.Bytes()
	// 压缩后反而变大（已是高熵内容）就用明文
	if len(compressed) >= len(data) {
		restoreUpstreamBody(req, data)
		return
	}

	req.Body = io.NopCloser(bytes.NewReader(compressed))
	req.ContentLength = int64(len(compressed))
	req.GetBody = func() (io.ReadCloser, error) {
		return io.NopCloser(bytes.NewReader(compressed)), nil
	}
	req.TransferEncoding = nil
	req.Header.Set("Content-Encoding", "gzip")
	req.Header.Set("Content-Length", strconv.Itoa(len(compressed)))

	logger.LogDebug(c, "upstream gzip: channel=%d %d -> %d bytes (%.1f%%)",
		info.ChannelId, len(data), len(compressed), float64(len(compressed))*100/float64(len(data)))
}
