package middleware

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/andybalholm/brotli"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type countingFrontendFS struct {
	static.ServeFileSystem
	opens atomic.Int32
}

func (f *countingFrontendFS) Open(name string) (http.File, error) {
	f.opens.Add(1)
	return f.ServeFileSystem.Open(name)
}

func performFrontendRequest(router http.Handler, method, target, acceptEncoding string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(method, target, nil)
	if acceptEncoding != "" {
		request.Header.Set("Accept-Encoding", acceptEncoding)
	}
	router.ServeHTTP(recorder, request)
	return recorder
}

func TestServeFrontendFilesCompressesEachFileOnce(t *testing.T) {
	gin.SetMode(gin.TestMode)
	frontendDir := t.TempDir()
	script := []byte(strings.Repeat("export const answer = 42;\n", 400))
	image := []byte("\x89PNG\r\n\x1a\nnot-really-an-image")
	require.NoError(t, os.MkdirAll(filepath.Join(frontendDir, "static", "js"), 0o755))
	font := []byte("wOF2" + strings.Repeat("\x00\x01", 32))
	require.NoError(t, os.MkdirAll(filepath.Join(frontendDir, "static", "fonts"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "static", "js", "app.js"), script, 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "static", "fonts", "app.woff2"), font, 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "logo.png"), image, 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(frontendDir, "index.html"), []byte("<html></html>"), 0o644))
	frontendFS := &countingFrontendFS{ServeFileSystem: static.LocalFile(frontendDir, false)}

	router := gin.New()
	router.NoRoute(ServeFrontendFiles(frontendFS), func(c *gin.Context) {
		c.String(http.StatusTeapot, "fallback")
	})

	plain := performFrontendRequest(router, http.MethodGet, "/static/js/app.js", "")
	require.Equal(t, http.StatusOK, plain.Code)
	assert.Empty(t, plain.Header().Get("Content-Encoding"))
	assert.Equal(t, script, plain.Body.Bytes())
	frontendFS.opens.Store(0)

	responses := make([]*httptest.ResponseRecorder, 8)
	var wg sync.WaitGroup
	for i := range responses {
		wg.Go(func() {
			responses[i] = performFrontendRequest(router, http.MethodGet, "/static/js/app.js", "gzip, deflate, br")
		})
	}
	wg.Wait()
	for _, response := range responses {
		require.Equal(t, http.StatusOK, response.Code)
		assert.Equal(t, "br", response.Header().Get("Content-Encoding"))
		assert.Equal(t, "Accept-Encoding", response.Header().Get("Vary"))
		assert.Equal(t, plain.Header().Get("Content-Type"), response.Header().Get("Content-Type"))
		assert.Equal(t, strconv.Itoa(response.Body.Len()), response.Header().Get("Content-Length"))
		assert.Equal(t, responses[0].Body.Bytes(), response.Body.Bytes())
	}
	reader := brotli.NewReader(bytes.NewReader(responses[0].Body.Bytes()))
	decoded, err := io.ReadAll(reader)
	require.NoError(t, err)
	assert.Equal(t, script, decoded)
	assert.Equal(t, int32(1), frontendFS.opens.Load(), "the file must be read and compressed once per encoding")

	gzipResponse := performFrontendRequest(router, http.MethodGet, "/static/js/app.js", "gzip")
	require.Equal(t, http.StatusOK, gzipResponse.Code)
	assert.Equal(t, "gzip", gzipResponse.Header().Get("Content-Encoding"))
	gzipReader, err := gzip.NewReader(bytes.NewReader(gzipResponse.Body.Bytes()))
	require.NoError(t, err)
	gzipDecoded, err := io.ReadAll(gzipReader)
	require.NoError(t, err)
	assert.Equal(t, script, gzipDecoded)
	assert.Equal(t, int32(2), frontendFS.opens.Load())

	disabledBrotli := performFrontendRequest(router, http.MethodGet, "/static/js/app.js", "br;q=0, gzip")
	require.Equal(t, http.StatusOK, disabledBrotli.Code)
	assert.Equal(t, "gzip", disabledBrotli.Header().Get("Content-Encoding"))
	assert.Equal(t, gzipResponse.Body.Bytes(), disabledBrotli.Body.Bytes())
	assert.Equal(t, int32(2), frontendFS.opens.Load())

	head := performFrontendRequest(router, http.MethodHead, "/static/js/app.js", "gzip")
	assert.Equal(t, http.StatusOK, head.Code)
	assert.Equal(t, "gzip", head.Header().Get("Content-Encoding"))
	assert.Equal(t, strconv.Itoa(gzipResponse.Body.Len()), head.Header().Get("Content-Length"))
	assert.Empty(t, head.Body.Bytes())
	assert.Equal(t, int32(2), frontendFS.opens.Load(), "the gzip cache entry must be reused")

	etag := responses[0].Header().Get("ETag")
	require.NotEmpty(t, etag)
	revalidate := httptest.NewRequest(http.MethodGet, "/static/js/app.js", nil)
	revalidate.Header.Set("Accept-Encoding", "gzip, deflate, br")
	revalidate.Header.Set("If-None-Match", etag)
	notModified := httptest.NewRecorder()
	router.ServeHTTP(notModified, revalidate)
	require.Equal(t, http.StatusNotModified, notModified.Code)
	assert.Equal(t, etag, notModified.Header().Get("ETag"))
	assert.Empty(t, notModified.Body.Bytes())
	assert.Equal(t, int32(2), frontendFS.opens.Load(), "the conditional request must reuse the cached encoding")

	rangeRequest := httptest.NewRequest(http.MethodGet, "/static/js/app.js", nil)
	rangeRequest.Header.Set("Accept-Encoding", "gzip, deflate, br")
	rangeRequest.Header.Set("Range", "bytes=0-9")
	rangeResponse := httptest.NewRecorder()
	router.ServeHTTP(rangeResponse, rangeRequest)
	require.Equal(t, http.StatusPartialContent, rangeResponse.Code)
	assert.Empty(t, rangeResponse.Header().Get("Content-Encoding"))
	assert.Equal(t, script[:10], rangeResponse.Body.Bytes())
	assert.NotEmpty(t, rangeResponse.Header().Get("ETag"))
	assert.NotEqual(t, etag, rangeResponse.Header().Get("ETag"))

	fontResponse := performFrontendRequest(router, http.MethodGet, "/static/fonts/app.woff2", "gzip, deflate, br")
	require.Equal(t, http.StatusOK, fontResponse.Code)
	assert.Empty(t, fontResponse.Header().Get("Content-Encoding"), "woff2 is already compressed")
	assert.Equal(t, font, fontResponse.Body.Bytes())

	png := performFrontendRequest(router, http.MethodGet, "/logo.png", "gzip")
	assert.Equal(t, http.StatusOK, png.Code)
	assert.Empty(t, png.Header().Get("Content-Encoding"))
	assert.Equal(t, image, png.Body.Bytes())

	index := performFrontendRequest(router, http.MethodGet, "/index.html", "gzip")
	assert.Equal(t, http.StatusMovedPermanently, index.Code)
	assert.Equal(t, "./", index.Header().Get("Location"))

	missing := performFrontendRequest(router, http.MethodGet, "/static/js/missing.js", "gzip")
	assert.Equal(t, http.StatusTeapot, missing.Code)
	assert.Equal(t, "fallback", missing.Body.String())
}
