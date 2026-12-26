package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/gin-gonic/gin"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

// Image-generation responses are streamed back to clients and normally not
// retained. Drawing logs still need a small server-side preview so an owner can
// reopen their own result after the upstream URL/base64 response is gone.
//
// Previews are bounded JPEG thumbnails under /data/image-logs. They contain no
// task IDs or user identifiers in filenames; the random-looking 128-bit content
// hash is the only locator, matching the existing image-task file model.
const (
	imageLogPreviewMaxSide   = 1280
	imageLogPreviewQuality   = 82
	imageLogMaxSourceBytes   = 40 << 20
	imageLogMaxSourcePixels  = 32_000_000
	imageLogCaptureMaxImages = 4
	imageLogPreviewMaxBytes  = int64(8) << 30
	imageLogPreviewRetention = 7 * 24 * time.Hour
	imageLogPruneEvery       = 128
)

var (
	imageLogFileDirOverride string
	imageLogPreviewNameRE   = regexp.MustCompile(`^[a-f0-9]{32}\.jpg$`)
	imageLogSaveCount       atomic.Uint64
)

func imageLogFileDir() string {
	dir := "/data/image-logs"
	if imageLogFileDirOverride != "" {
		dir = imageLogFileDirOverride
	}
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

// ImageLogPreviewPath validates name and returns the on-disk path for a stored
// preview. The only accepted names are content-addressed 32-hex .jpg files.
func ImageLogPreviewPath(name string) (string, bool) {
	if !imageLogPreviewNameRE.MatchString(name) {
		return "", false
	}
	return filepath.Join(imageLogFileDir(), name), true
}

// CaptureImageLogPreviews stores bounded JPEG previews for an OpenAI-compatible
// image response and attaches their relative URLs to the request context. It is
// best-effort: storage or decoding failures never affect the relay response.
func CaptureImageLogPreviews(ctx *gin.Context, responseBody []byte) {
	if ctx == nil || len(responseBody) == 0 {
		return
	}
	reqCtx := context.Background()
	if ctx.Request != nil {
		reqCtx = ctx.Request.Context()
	}
	urls := captureImageLogPreviews(reqCtx, responseBody)
	if len(urls) > 0 {
		common.SetContextKey(ctx, constant.ContextKeyImageLogURLs, urls)
	}
}

func captureImageLogPreviews(ctx context.Context, responseBody []byte) []string {
	root := ojson.GetBytesNoCopy(responseBody, "data")
	if !root.Exists() {
		return nil
	}
	items := root.Array()
	if len(items) == 0 {
		return nil
	}
	urls := make([]string, 0, min(len(items), imageLogCaptureMaxImages))
	for _, item := range items {
		if len(urls) >= imageLogCaptureMaxImages {
			break
		}
		data, ok := imageBytesFromResponseItem(ctx, item)
		if !ok {
			continue
		}
		encoded, err := encodeImageLogPreview(data)
		if err != nil {
			continue
		}
		url, err := saveImageLogPreview(encoded)
		if err != nil {
			continue
		}
		urls = append(urls, url)
	}
	if len(urls) > 0 && imageLogSaveCount.Add(1)%imageLogPruneEvery == 0 {
		pruneImageLogPreviews(imageLogFileDir(), time.Now(), imageLogPreviewMaxBytes, imageLogPreviewRetention)
	}
	return urls
}

func imageBytesFromResponseItem(ctx context.Context, item ojson.Result) ([]byte, bool) {
	if b64 := item.Get("b64_json"); b64.Type == ojson.String && b64.Str != "" {
		raw := rawJSONStringBody(b64)
		if raw == "" {
			return nil, false
		}
		if idx := strings.Index(raw, ","); idx >= 0 && strings.HasPrefix(raw, "data:") {
			raw = raw[idx+1:]
		}
		if len(raw) > base64.StdEncoding.EncodedLen(imageLogMaxSourceBytes)+4 {
			return nil, false
		}
		decoder := base64.StdEncoding
		if !strings.Contains(raw, "=") {
			decoder = base64.RawStdEncoding
		}
		data, err := decoder.DecodeString(raw)
		if err != nil || len(data) == 0 || len(data) > imageLogMaxSourceBytes {
			return nil, false
		}
		return data, true
	}
	if u := item.Get("url"); u.Type == ojson.String && strings.HasPrefix(u.Str, "http") {
		data, err := downloadImageLogSource(ctx, u.Str)
		if err != nil {
			return nil, false
		}
		return data, true
	}
	return nil, false
}

func rawJSONStringBody(r ojson.Result) string {
	raw := r.Raw
	if len(raw) >= 2 && raw[0] == '"' && raw[len(raw)-1] == '"' {
		return raw[1 : len(raw)-1]
	}
	return r.Str
}

func downloadImageLogSource(ctx context.Context, rawURL string) ([]byte, error) {
	if err := ValidateSSRFProtectedFetchURL(rawURL); err != nil {
		return nil, err
	}
	reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := GetSSRFProtectedHTTPClient().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, io.ErrUnexpectedEOF
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, imageLogMaxSourceBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) == 0 || len(data) > imageLogMaxSourceBytes {
		return nil, io.ErrUnexpectedEOF
	}
	return data, nil
}

func encodeImageLogPreview(data []byte) ([]byte, error) {
	if len(data) == 0 || len(data) > imageLogMaxSourceBytes {
		return nil, io.ErrUnexpectedEOF
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	if cfg.Width <= 0 || cfg.Height <= 0 ||
		cfg.Width > 12000 || cfg.Height > 12000 ||
		int64(cfg.Width)*int64(cfg.Height) > imageLogMaxSourcePixels {
		return nil, io.ErrUnexpectedEOF
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	bounds := src.Bounds()
	targetWidth, targetHeight := bounds.Dx(), bounds.Dy()
	if targetWidth > imageLogPreviewMaxSide || targetHeight > imageLogPreviewMaxSide {
		if targetWidth >= targetHeight {
			targetHeight = max(1, targetHeight*imageLogPreviewMaxSide/targetWidth)
			targetWidth = imageLogPreviewMaxSide
		} else {
			targetWidth = max(1, targetWidth*imageLogPreviewMaxSide/targetHeight)
			targetHeight = imageLogPreviewMaxSide
		}
	}
	dst := image.NewRGBA(image.Rect(0, 0, targetWidth, targetHeight))
	draw.Draw(dst, dst.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	if targetWidth == bounds.Dx() && targetHeight == bounds.Dy() {
		draw.Draw(dst, dst.Bounds(), src, bounds.Min, draw.Over)
	} else {
		draw.CatmullRom.Scale(dst, dst.Bounds(), src, bounds, draw.Over, nil)
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: imageLogPreviewQuality}); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func saveImageLogPreview(encoded []byte) (string, error) {
	dir := imageLogFileDir()
	sum := sha256.Sum256(encoded)
	name := hex.EncodeToString(sum[:16]) + ".jpg"
	path := filepath.Join(dir, name)
	if _, err := os.Stat(path); err == nil {
		return "/api/image-logs/file/" + name, nil
	}
	tmp, err := os.CreateTemp(dir, ".preview-*")
	if err != nil {
		return "", err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	if _, err := tmp.Write(encoded); err != nil {
		_ = tmp.Close()
		return "", err
	}
	if err := tmp.Chmod(0o644); err != nil {
		_ = tmp.Close()
		return "", err
	}
	if err := tmp.Close(); err != nil {
		return "", err
	}
	if err := os.Rename(tmpName, path); err != nil {
		return "", err
	}
	cleanup = false
	return "/api/image-logs/file/" + name, nil
}

// pruneImageLogPreviews removes expired or least-recently-written previews once
// the directory exceeds its cap. It only touches content-addressed .jpg files.
func pruneImageLogPreviews(dir string, now time.Time, maxBytes int64, retention time.Duration) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	type previewFile struct {
		name    string
		size    int64
		modTime time.Time
	}
	files := make([]previewFile, 0, len(entries))
	var total int64
	for _, entry := range entries {
		if entry.IsDir() || !imageLogPreviewNameRE.MatchString(entry.Name()) {
			continue
		}
		info, infoErr := entry.Info()
		if infoErr != nil {
			continue
		}
		if retention > 0 && now.Sub(info.ModTime()) > retention {
			_ = os.Remove(filepath.Join(dir, entry.Name()))
			continue
		}
		total += info.Size()
		files = append(files, previewFile{name: entry.Name(), size: info.Size(), modTime: info.ModTime()})
	}
	if total <= maxBytes {
		return
	}
	sort.Slice(files, func(i, j int) bool {
		if files[i].modTime.Equal(files[j].modTime) {
			return files[i].name < files[j].name
		}
		return files[i].modTime.Before(files[j].modTime)
	})
	for _, file := range files {
		if total <= maxBytes {
			break
		}
		if err := os.Remove(filepath.Join(dir, file.name)); err == nil || os.IsNotExist(err) {
			total -= file.size
		}
	}
}
