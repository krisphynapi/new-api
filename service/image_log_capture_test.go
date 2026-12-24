package service

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func useTempImageLogDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	previous := imageLogFileDirOverride
	imageLogFileDirOverride = dir
	t.Cleanup(func() { imageLogFileDirOverride = previous })
	return dir
}

func TestCaptureImageLogPreviewsStoresBoundedJPEGAndSetsContext(t *testing.T) {
	dir := useTempImageLogDir(t)
	src := image.NewRGBA(image.Rect(0, 0, 2048, 1024))
	for y := 0; y < 1024; y += 8 {
		for x := 0; x < 2048; x += 8 {
			src.Set(x, y, color.RGBA{R: uint8(x), G: uint8(y), B: 120, A: 255})
		}
	}
	var pngBuf bytes.Buffer
	require.NoError(t, png.Encode(&pngBuf, src))
	body := fmt.Sprintf(`{"created":1,"data":[{"b64_json":"%s"}]}`, base64.StdEncoding.EncodeToString(pngBuf.Bytes()))

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest("POST", "/v1/images/generations", nil)
	CaptureImageLogPreviews(c, []byte(body))

	urls, ok := common.GetContextKeyType[[]string](c, constant.ContextKeyImageLogURLs)
	require.True(t, ok)
	require.Len(t, urls, 1)
	require.True(t, strings.HasPrefix(urls[0], "/api/image-logs/file/"))
	name := strings.TrimPrefix(urls[0], "/api/image-logs/file/")
	path, ok := ImageLogPreviewPath(name)
	require.True(t, ok)
	require.True(t, strings.HasPrefix(path, dir+string(os.PathSeparator)))

	file, err := os.Open(path)
	require.NoError(t, err)
	defer file.Close()
	cfg, format, err := image.DecodeConfig(file)
	require.NoError(t, err)
	require.Equal(t, "jpeg", format)
	require.Equal(t, 1280, cfg.Width)
	require.Equal(t, 640, cfg.Height)
}

func TestCaptureImageLogPreviewsIgnoresInvalidPayloads(t *testing.T) {
	useTempImageLogDir(t)
	for _, body := range []string{
		`not json`,
		`{"created":1}`,
		`{"data":[{"b64_json":""}]}`,
		`{"data":[{"b64_json":"not-base64"}]}`,
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("POST", "/v1/images/generations", nil)
		CaptureImageLogPreviews(c, []byte(body))
		urls, ok := common.GetContextKeyType[[]string](c, constant.ContextKeyImageLogURLs)
		require.False(t, ok)
		require.Empty(t, urls)
	}
}

func TestPruneImageLogPreviewsRemovesExpiredAndOldestOverCap(t *testing.T) {
	dir := t.TempDir()
	now := time.Unix(1_800_000_000, 0)
	write := func(name string, modTime time.Time) {
		require.NoError(t, os.WriteFile(filepath.Join(dir, name), bytes.Repeat([]byte{1}, 40), 0o644))
		require.NoError(t, os.Chtimes(filepath.Join(dir, name), modTime, modTime))
	}
	expired := strings.Repeat("a", 32) + ".jpg"
	oldest := strings.Repeat("b", 32) + ".jpg"
	middle := strings.Repeat("c", 32) + ".jpg"
	newest := strings.Repeat("d", 32) + ".jpg"
	write(expired, now.Add(-8*24*time.Hour))
	write(oldest, now.Add(-3*time.Hour))
	write(middle, now.Add(-2*time.Hour))
	write(newest, now.Add(-time.Hour))
	// Unrelated files must never be touched by preview pruning.
	require.NoError(t, os.WriteFile(filepath.Join(dir, "keep.txt"), []byte("x"), 0o644))

	pruneImageLogPreviews(dir, now, 60, 7*24*time.Hour)

	for _, name := range []string{expired, oldest, middle} {
		_, err := os.Stat(filepath.Join(dir, name))
		require.True(t, os.IsNotExist(err), "expected %s to be removed", name)
	}
	for _, name := range []string{newest, "keep.txt"} {
		_, err := os.Stat(filepath.Join(dir, name))
		require.NoError(t, err, "expected %s to remain", name)
	}
}
