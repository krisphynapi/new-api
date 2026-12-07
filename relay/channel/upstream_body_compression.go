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
	"github.com/klauspost/compress/zstd"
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
// 渠道自身设置（UpstreamBodyEncoding）优先级高于这里，可在界面按渠道开关。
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

// resolveUpstreamBodyEncoding 决定本次转发使用的压缩编码；空字符串表示不压缩。
// 渠道设置是主开关，文件/环境变量名单只作为未设置时的灰度兜底。
func resolveUpstreamBodyEncoding(info *common.RelayInfo) string {
	if info == nil {
		return ""
	}
	raw := strings.ToLower(strings.TrimSpace(info.ChannelSetting.UpstreamBodyEncoding))
	switch raw {
	case "gzip", "zstd":
		return raw
	case "none", "off", "disabled":
		return ""
	}
	// 未填写按灰度名单兜底；填写了无法识别的值一律按关闭处理，避免误压。
	if raw == "" {
		if _, ok := upstreamGzipChannelSet()[info.ChannelId]; ok {
			return "gzip"
		}
	}
	return ""
}

func restoreUpstreamBody(req *http.Request, data []byte) {
	req.Body = io.NopCloser(bytes.NewReader(data))
	req.ContentLength = int64(len(data))
	req.GetBody = func() (io.ReadCloser, error) {
		return io.NopCloser(bytes.NewReader(data)), nil
	}
}

func compressBody(encoding string, data []byte) ([]byte, error) {
	var buf bytes.Buffer
	buf.Grow(len(data)/2 + 64)
	switch encoding {
	case "zstd":
		zw, err := zstd.NewWriter(&buf, zstd.WithEncoderLevel(zstd.SpeedFastest))
		if err != nil {
			return nil, err
		}
		if _, err = zw.Write(data); err != nil {
			_ = zw.Close()
			return nil, err
		}
		if err = zw.Close(); err != nil {
			return nil, err
		}
	default:
		zw, err := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
		if err != nil {
			return nil, err
		}
		if _, err = zw.Write(data); err != nil {
			return nil, err
		}
		if err = zw.Close(); err != nil {
			return nil, err
		}
	}
	return buf.Bytes(), nil
}

// MaybeCompressUpstreamBody 按渠道设置压缩上游请求体（gzip/zstd）。
// 任何一步不满足条件都保持明文，保证失败面最小。
func MaybeCompressUpstreamBody(c *gin.Context, info *common.RelayInfo, req *http.Request) {
	if req == nil || req.Body == nil || info == nil {
		return
	}
	if req.Method == http.MethodGet || req.Method == http.MethodHead {
		return
	}
	encoding := resolveUpstreamBodyEncoding(info)
	if encoding == "" {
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
		logger.LogDebug(c, "upstream compress: read body failed, keep plain: %v", err)
		return
	}
	if int64(len(data)) > upstreamGzipMaxBytes || len(data) < upstreamGzipMinBytes {
		restoreUpstreamBody(req, data)
		return
	}

	compressed, err := compressBody(encoding, data)
	if err != nil {
		logger.LogDebug(c, "upstream compress(%s) failed, keep plain: %v", encoding, err)
		restoreUpstreamBody(req, data)
		return
	}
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
	req.Header.Set("Content-Encoding", encoding)
	req.Header.Set("Content-Length", strconv.Itoa(len(compressed)))

	logger.LogDebug(c, "upstream compress: channel=%d encoding=%s %d -> %d bytes (%.1f%%)",
		info.ChannelId, encoding, len(data), len(compressed), float64(len(compressed))*100/float64(len(data)))
}
