package controller

import (
	"compress/gzip"
	"context"
	"errors"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/service/conversationtrace"
	"github.com/gin-gonic/gin"
)

func streamConversationTrace(c *gin.Context) {
	ctx := c.Request.Context()
	if ctx.Err() != nil {
		return
	}
	conversation, err := conversationtrace.Get(c.Param("id"))
	if err != nil {
		writeConversationTraceExportError(c, err)
		return
	}
	if ctx.Err() != nil {
		return
	}

	c.Header("Content-Type", "application/x-ndjson; charset=utf-8")
	c.Header("Cache-Control", "no-store, no-transform")
	c.Header("X-Accel-Buffering", "no")
	c.Writer.Header().Add("Vary", "Accept-Encoding")
	c.Writer.Header().Del("Content-Length")
	var output io.Writer = c.Writer
	var compressor *gzip.Writer
	if acceptsTraceGzip(strings.Join(c.Request.Header.Values("Accept-Encoding"), ",")) {
		// BestSpeed keeps each flushed record inexpensive and still compresses
		// repetitive conversation JSON well.
		compressor, err = gzip.NewWriterLevel(c.Writer, gzip.BestSpeed)
		if err != nil {
			writeConversationTraceExportError(c, err)
			return
		}
		c.Header("Content-Encoding", "gzip")
		output = compressor
	}

	response := http.NewResponseController(c.Writer)
	// Interrupt a blocked network write when the request is canceled. Gin
	// exposes Unwrap, so ResponseController reaches the underlying connection.
	canceled := make(chan struct{})
	stopCancellation := context.AfterFunc(ctx, func() {
		_ = response.SetWriteDeadline(time.Now())
		close(canceled)
	})
	defer func() {
		if !stopCancellation() {
			<-canceled
		}
		_ = response.SetWriteDeadline(time.Time{})
	}()

	emit := func(record conversationtrace.StreamRecord) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		data, err := common.Marshal(record)
		if err != nil {
			return err
		}
		data = append(data, '\n')
		if _, err := output.Write(data); err != nil {
			return err
		}
		if compressor != nil {
			if err := compressor.Flush(); err != nil {
				return err
			}
		}
		if err := response.Flush(); err != nil {
			return err
		}
		return ctx.Err()
	}
	if err := conversationtrace.Stream(ctx, conversation, conversationtrace.SiteHosts(c.Request.Host), emit); err != nil {
		// A missing end record tells the client to reject a partial document.
		// Once streaming starts an API-error JSON body would corrupt NDJSON.
		if ctx.Err() == nil && !errors.Is(err, context.Canceled) {
			logger.LogError(c, common.LogText("failed to export conversation traces: %v", err))
		}
		return
	}
	if compressor != nil {
		if err := compressor.Close(); err != nil {
			return
		}
		_ = response.Flush()
	}
}

// An explicit gzip exclusion overrides a wildcard. Malformed quality values
// fail closed. Identity is used when gzip was not requested or was excluded.
func acceptsTraceGzip(header string) bool {
	gzipQuality, wildcardQuality := -1.0, -1.0
	for encoding := range strings.SplitSeq(header, ",") {
		name, parameters, _ := strings.Cut(strings.TrimSpace(encoding), ";")
		quality := 1.0
		seenQuality := false
		for parameter := range strings.SplitSeq(parameters, ";") {
			key, value, ok := strings.Cut(strings.TrimSpace(parameter), "=")
			if !strings.EqualFold(strings.TrimSpace(key), "q") {
				continue
			}
			parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			if !ok || seenQuality || err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) || parsed < 0 || parsed > 1 {
				quality = 0
				break
			}
			seenQuality = true
			quality = parsed
		}
		switch strings.ToLower(strings.TrimSpace(name)) {
		case "gzip", "x-gzip":
			if gzipQuality < 0 {
				gzipQuality = quality
			} else {
				gzipQuality = min(gzipQuality, quality)
			}
		case "*":
			if wildcardQuality < 0 {
				wildcardQuality = quality
			} else {
				wildcardQuality = min(wildcardQuality, quality)
			}
		}
	}
	if gzipQuality >= 0 {
		return gzipQuality > 0
	}
	return wildcardQuality > 0
}
