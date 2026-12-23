package middleware

import (
	"bytes"
	"compress/gzip"
	"errors"
	"io"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"

	"github.com/andybalholm/brotli"
	ginGzip "github.com/gin-contrib/gzip"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
)

// precompressedFile is one compressed encoding of a frontend build file.
type precompressedFile struct {
	once        sync.Once
	body        []byte
	contentType string
	err         error
}

type compressedCacheKey struct {
	path     string
	encoding string
}

// selectEncoding prefers Brotli when the client accepts it, falling back to
// gzip. Encodings explicitly disabled with q=0 are ignored.
func selectEncoding(header string) string {
	acceptsBrotli := false
	acceptsGzip := false
	for _, raw := range strings.Split(header, ",") {
		parts := strings.Split(raw, ";")
		coding := strings.ToLower(strings.TrimSpace(parts[0]))
		if coding != "br" && coding != "gzip" {
			continue
		}
		quality := 1.0
		for _, param := range parts[1:] {
			key, value, ok := strings.Cut(strings.TrimSpace(param), "=")
			if !ok || !strings.EqualFold(strings.TrimSpace(key), "q") {
				continue
			}
			parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			if err != nil {
				quality = 0
			} else {
				quality = parsed
			}
		}
		if quality <= 0 {
			continue
		}
		if coding == "br" {
			acceptsBrotli = true
		} else {
			acceptsGzip = true
		}
	}
	if acceptsBrotli {
		return "br"
	}
	if acceptsGzip {
		return "gzip"
	}
	return ""
}

// ServeFrontendFiles serves files from the embedded frontend build. The build
// never changes while the process runs, so each file and encoding is
// compressed once and the bytes are reused, instead of recompressing
// multi-megabyte chunks on every request. Brotli is preferred when supported,
// with gzip as the fallback. Clients without a supported encoding, the image
// types the gzip middleware skips, directories, and the index.html redirect
// keep using http.FileServer.
func ServeFrontendFiles(frontendFS static.ServeFileSystem) gin.HandlerFunc {
	fileServer := http.FileServer(frontendFS)
	var cache sync.Map // compressedCacheKey -> *precompressedFile
	return func(c *gin.Context) {
		urlPath := c.Request.URL.Path
		if !frontendFS.Exists("/", urlPath) {
			return
		}
		c.Abort()
		encoding := selectEncoding(c.GetHeader("Accept-Encoding"))
		if encoding == "" ||
			ginGzip.DefaultExcludedExtentions.Contains(path.Ext(urlPath)) ||
			strings.HasSuffix(urlPath, "/index.html") {
			fileServer.ServeHTTP(c.Writer, c.Request)
			return
		}

		key := compressedCacheKey{path: urlPath, encoding: encoding}
		value, ok := cache.Load(key)
		if !ok {
			value, _ = cache.LoadOrStore(key, &precompressedFile{})
		}
		file := value.(*precompressedFile)
		file.once.Do(func() {
			f, err := frontendFS.Open(urlPath)
			if err != nil {
				file.err = err
				return
			}
			defer f.Close()
			info, err := f.Stat()
			if err != nil {
				file.err = err
				return
			}
			if info.IsDir() {
				file.err = errors.New("directory")
				return
			}
			raw, err := io.ReadAll(f)
			if err != nil {
				file.err = err
				return
			}
			var compressed bytes.Buffer
			var writer io.WriteCloser
			if encoding == "br" {
				writer = brotli.NewWriter(&compressed)
			} else {
				writer = gzip.NewWriter(&compressed)
			}
			if _, err := writer.Write(raw); err != nil {
				file.err = err
				return
			}
			if err := writer.Close(); err != nil {
				file.err = err
				return
			}
			// Match http.FileServer: extension first, then content sniffing.
			file.contentType = mime.TypeByExtension(path.Ext(urlPath))
			if file.contentType == "" {
				file.contentType = http.DetectContentType(raw)
			}
			file.body = bytes.Clone(compressed.Bytes())
		})
		if file.err != nil {
			fileServer.ServeHTTP(c.Writer, c.Request)
			return
		}

		// Range requests get the whole body; a server may ignore Range.
		header := c.Writer.Header()
		header.Set("Content-Encoding", encoding)
		header.Set("Vary", "Accept-Encoding")
		header.Set("Content-Type", file.contentType)
		header.Set("Content-Length", strconv.Itoa(len(file.body)))
		c.Writer.WriteHeader(http.StatusOK)
		if c.Request.Method != http.MethodHead {
			_, _ = c.Writer.Write(file.body)
		}
	}
}