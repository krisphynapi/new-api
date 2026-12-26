package service

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestBuildTokenMonitorCacheObservation(t *testing.T) {
	newContext := func() *gin.Context {
		c, _ := gin.CreateTestContext(nil)
		return c
	}
	relayInfo := &relaycommon.RelayInfo{IsStream: true}

	tests := []struct {
		name      string
		prepare   func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary)
		available bool
		input     int
		hit       int
	}{
		{
			name: "openai reliable cache telemetry",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				usage := &dto.Usage{
					PromptTokens:           100,
					PromptTokensDetails:    dto.InputTokenDetails{CachedTokens: 20},
					CacheTelemetryReported: true,
				}
				return usage, usage, textQuotaSummary{PromptTokens: 100, CacheTokens: 20}
			},
			available: true,
			input:     100,
			hit:       20,
		},
		{
			name: "openai explicit zero cache is countable",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				usage := &dto.Usage{PromptTokens: 100, CacheTelemetryReported: true}
				return usage, usage, textQuotaSummary{PromptTokens: 100}
			},
			available: true,
			input:     100,
			hit:       0,
		},
		{
			name: "openai missing cache fields excluded",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				usage := &dto.Usage{PromptTokens: 100}
				return usage, usage, textQuotaSummary{PromptTokens: 100}
			},
			available: false,
		},
		{
			name: "claude total input includes cache read and write",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				usage := &dto.Usage{PromptTokens: 30, CacheTelemetryReported: true}
				return usage, usage, textQuotaSummary{
					PromptTokens:          30,
					CacheTokens:           60,
					CacheCreationTokens:   10,
					IsClaudeUsageSemantic: true,
				}
			},
			available: true,
			input:     100,
			hit:       60,
		},
		{
			name: "zero input tokens excluded",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				usage := &dto.Usage{CacheTelemetryReported: true}
				return usage, usage, textQuotaSummary{}
			},
			available: false,
		},
		{
			name: "local count tokens excluded",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				common.SetContextKey(c, constant.ContextKeyLocalCountTokens, true)
				usage := &dto.Usage{PromptTokens: 100, CacheTelemetryReported: true}
				return usage, usage, textQuotaSummary{PromptTokens: 100}
			},
			available: false,
		},
		{
			name: "estimated billing usage excluded",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				origin := &dto.Usage{PromptTokens: 100, CacheTelemetryReported: true}
				origin.BillingUsage = &dto.BillingUsage{Estimated: true}
				billing := &dto.Usage{PromptTokens: 100, CacheTelemetryReported: true}
				return origin, billing, textQuotaSummary{PromptTokens: 100}
			},
			available: false,
		},
		{
			name: "local usage source excluded",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				origin := &dto.Usage{PromptTokens: 100, CacheTelemetryReported: true}
				billing := &dto.Usage{
					PromptTokens:           100,
					CacheTelemetryReported: true,
					UsageSource:            "local",
				}
				return origin, billing, textQuotaSummary{PromptTokens: 100}
			},
			available: false,
		},
		{
			name: "cache hits above input excluded",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				usage := &dto.Usage{PromptTokens: 100, CacheTelemetryReported: true}
				return usage, usage, textQuotaSummary{PromptTokens: 100, CacheTokens: 101}
			},
			available: false,
		},
		{
			name: "negative cache hits excluded",
			prepare: func(c *gin.Context) (*dto.Usage, *dto.Usage, textQuotaSummary) {
				usage := &dto.Usage{PromptTokens: 100, CacheTelemetryReported: true}
				return usage, usage, textQuotaSummary{PromptTokens: 100, CacheTokens: -1}
			},
			available: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := newContext()
			origin, billing, summary := tt.prepare(c)
			available, input, hit := buildTokenMonitorCacheObservation(c, relayInfo, origin, billing, summary)
			require.Equal(t, tt.available, available)
			require.Equal(t, tt.input, input)
			require.Equal(t, tt.hit, hit)
		})
	}

	t.Run("non-stream requests excluded", func(t *testing.T) {
		c := newContext()
		usage := &dto.Usage{PromptTokens: 100, CacheTelemetryReported: true}
		available, input, hit := buildTokenMonitorCacheObservation(c, &relaycommon.RelayInfo{}, usage, usage, textQuotaSummary{PromptTokens: 100})
		require.False(t, available)
		require.Zero(t, input)
		require.Zero(t, hit)
	})
}
