package controller

import (
	"context"
	"errors"
	"net/url"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestIsRetryableFetchModelsError(t *testing.T) {
	wrap := func(msg string) error {
		return &url.Error{Op: "Get", URL: "https://upstream.example:64462/v1/models", Err: errors.New(msg)}
	}
	assert.True(t, isRetryableFetchModelsError(wrap("net/http: TLS handshake timeout")))
	assert.True(t, isRetryableFetchModelsError(wrap("dial tcp 1.2.3.4:64462: i/o timeout")))
	assert.True(t, isRetryableFetchModelsError(context.DeadlineExceeded))
	assert.False(t, isRetryableFetchModelsError(wrap("x509: certificate signed by unknown authority")))
	assert.False(t, isRetryableFetchModelsError(wrap("no such host")))
	assert.False(t, isRetryableFetchModelsError(nil))
}
