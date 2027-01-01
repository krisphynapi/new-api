package middleware

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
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
	etag        string
	err         error
}

type compressedCacheKey struct {
	path     string
	encoding string
}

// fontAlreadyCompressedExtensions lists font containers whose payload is
// already compressed. Running them through Brotli/gzip again costs CPU and
// pins a second copy in memory without shrinking the transfer.
var fontAlreadyCompressedExtensions = map[string]bool{
	".woff":  true,
	".woff2": true,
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

// servesCompressedFrontendFile reports whether the path should be served
// through the precompressed cache instead of http.FileServer.
func servesCompressedFrontendFile(urlPath string) bool {
	if strings.HasSuffix(urlPath, "/index.html") {
		return false
	}
	ext := path.Ext(urlPath)
	if fontAlreadyCompressedExtensions[strings.ToLower(ext)] {
		return false
	}
	return !ginGzip.DefaultExcludedExtentions.Contains(ext)
}

// etagMatches implements the weak comparison used by If-None-Match.
func etagMatches(ifNoneMatch, etag string) bool {
	target := strings.TrimPrefix(etag, "W/")
	for _, candidate := range strings.Split(ifNoneMatch, ",") {
		candidate = strings.TrimSpace(candidate)
		if candidate == "*" {
			return true
		}
		if strings.TrimPrefix(candidate, "W/") == target {
			return true
		}
	}
	return false
}

// ServeFrontendFiles serves files from the embedded frontend build. The build
// never changes while the process runs, so each file and encoding is
// compressed once and the bytes are reused, instead of recompressing
// multi-megabyte chunks on every request. Brotli is preferred when supported,
// with gzip as the fallback. Clients without a supported encoding, the image
// and font types that are already compressed, directories, the index.html
// redirect, and Range requests keep using http.FileServer, which also handles
// conditional requests through the ETag set here.
func ServeFrontendFiles(frontendFS static.ServeFileSystem) gin.HandlerFunc {
	fileServer := http.FileServer(frontendFS)
	var cache sync.Map    // compressedCacheKey -> *precompressedFile
	var rawETags sync.Map // request path -> entity tag of the identity representation
	etagForRawFile := func(urlPath string) string {
		if cached, ok := rawETags.Load(urlPath); ok {
			return cached.(string)
		}
		f, err := frontendFS.Open(urlPath)
		if err != nil {
			return ""
		}
		defer f.Close()
		if info, err := f.Stat(); err != nil || info.IsDir() {
			return ""
		}
		hash := sha256.New()
		if _, err := io.Copy(hash, f); err != nil {
			return ""
		}
		etag := `"` + hex.EncodeToString(hash.Sum(nil)[:16]) + `"`
		rawETags.Store(urlPath, etag)
		return etag
	}
	return func(c *gin.Context) {
		urlPath := c.Request.URL.Path
		if !frontendFS.Exists("/", urlPath) {
			return
		}
		c.Abort()
		encoding := selectEncoding(c.GetHeader("Accept-Encoding"))
		if encoding == "" ||
			c.Request.Header.Get("Range") != "" ||
			!servesCompressedFrontendFile(urlPath) {
			if etag := etagForRawFile(urlPath); etag != "" {
				c.Header("ETag", etag)
			}
			c.Header("Vary", "Accept-Encoding")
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
			// The encoded representation is stable for the lifetime of the
			// build, so a content digest works as a strong validator.
			sum := sha256.Sum256(raw)
			file.etag = `"` + hex.EncodeToString(sum[:16]) + "-" + encoding + `"`
			file.body = bytes.Clone(compressed.Bytes())
		})
		if file.err != nil {
			if etag := etagForRawFile(urlPath); etag != "" {
				c.Header("ETag", etag)
			}
			c.Header("Vary", "Accept-Encoding")
			fileServer.ServeHTTP(c.Writer, c.Request)
			return
		}

		header := c.Writer.Header()
		header.Set("Vary", "Accept-Encoding")
		header.Set("ETag", file.etag)
		if etagMatches(c.Request.Header.Get("If-None-Match"), file.etag) {
			c.Writer.WriteHeader(http.StatusNotModified)
			return
		}
		header.Set("Content-Encoding", encoding)
		header.Set("Content-Type", file.contentType)
		header.Set("Content-Length", strconv.Itoa(len(file.body)))
		c.Writer.WriteHeader(http.StatusOK)
		if c.Request.Method != http.MethodHead {
			_, _ = c.Writer.Write(file.body)
		}
	}
}
