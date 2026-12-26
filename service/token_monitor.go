package service

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gin-gonic/gin"
)

// buildTokenMonitorCacheObservation derives the normalized input/hit token
// counts used by the cache-hit rule. It intentionally only returns data when
// upstream explicitly reported cache telemetry and a positive total input
// exists; estimated/local usage, missing cache fields and non-text paths are
// excluded from the cache window.
func buildTokenMonitorCacheObservation(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, originUsage *dto.Usage, billingUsage *dto.Usage, summary textQuotaSummary) (available bool, inputTokens int, hitTokens int) {
	if ctx == nil || relayInfo == nil || originUsage == nil || billingUsage == nil {
		return false, 0, 0
	}
	// Non-stream requests settle without prompt cache usage, so they must not
	// enter the cache-hit monitoring window as zero-hit samples.
	if !relayInfo.IsStream {
		return false, 0, 0
	}
	if common.GetContextKeyBool(ctx, constant.ContextKeyLocalCountTokens) {
		return false, 0, 0
	}
	if originUsage.BillingUsage != nil && originUsage.BillingUsage.Estimated {
		return false, 0, 0
	}
	if billingUsage.UsageSource == "local" {
		return false, 0, 0
	}

	hitTokens = summary.CacheTokens
	cacheWriteTokens := cacheWriteTokensTotal(summary)
	if hitTokens < 0 || cacheWriteTokens < 0 {
		return false, 0, 0
	}
	reliable := billingUsage.CacheTelemetryReported ||
		hitTokens > 0 ||
		cacheWriteTokens > 0
	if !reliable {
		return false, 0, 0
	}

	if summary.IsClaudeUsageSemantic {
		maxInt := int(^uint(0) >> 1)
		if summary.PromptTokens < 0 || hitTokens > maxInt-summary.PromptTokens {
			return false, 0, 0
		}
		inputTokens = summary.PromptTokens + hitTokens
		if cacheWriteTokens > maxInt-inputTokens {
			return false, 0, 0
		}
		inputTokens += cacheWriteTokens
	} else {
		inputTokens = summary.PromptTokens
	}
	if inputTokens <= 0 || hitTokens > inputTokens {
		return false, 0, 0
	}
	return true, inputTokens, hitTokens
}
