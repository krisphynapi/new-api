package service

import (
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

const (
	usageBillingPathLocal              = "local"
	usageBillingPathUpstream           = "upstream"
	usageBillingPathOpenAI             = "billing-usage-openai"
	usageBillingPathOpenAIEstimated    = "billing-usage-openai-estimated"
	usageBillingPathAnthropic          = "billing-usage-anthropic"
	usageBillingPathAnthropicEstimated = "billing-usage-anthropic-estimated"
	usageBillingPathGemini             = "billing-usage-gemini"
	usageBillingPathGeminiEstimated    = "billing-usage-gemini-estimated"
)

func effectiveBillingUsage(usage *dto.Usage) *dto.Usage {
	if billingUsage, ok := usageFromBillingUsage(usage); ok {
		return billingUsage
	}
	return usage
}

// disableNonStreamCacheUsage folds prompt cache usage into ordinary input
// accounting for non-stream requests: they are billed at the full input price
// and their consume logs no longer report cache hits. OpenAI- and
// Gemini-style prompt_tokens already include cached tokens, so clearing the
// cache sub-counts is enough. Anthropic-style prompt_tokens excludes cache
// reads and writes, so they are folded back first.
func disableNonStreamCacheUsage(relayInfo *relaycommon.RelayInfo, usage *dto.Usage) *dto.Usage {
	if usage == nil {
		return nil
	}
	normalized := *usage
	normalized.PromptTokensDetails = usage.PromptTokensDetails.Clone()
	normalized.PromptTokensDetails.CachedTokens = 0
	normalized.PromptTokensDetails.CachedTokensDetails = nil
	normalized.PromptTokensDetails.CachedCreationTokens = 0
	normalized.PromptTokensDetails.CacheWriteTokens = 0
	normalized.PromptTokensDetails.CacheWriteTokensDetails = nil
	normalized.PromptTokensDetails.CacheCreationInputTokens = 0
	normalized.PromptCacheHitTokens = 0
	normalized.ClaudeCacheCreation5mTokens = 0
	normalized.ClaudeCacheCreation1hTokens = 0
	if usage.InputTokensDetails != nil {
		details := usage.InputTokensDetails.Clone()
		details.CachedTokens = 0
		details.CachedTokensDetails = nil
		details.CachedCreationTokens = 0
		details.CacheWriteTokens = 0
		details.CacheWriteTokensDetails = nil
		details.CacheCreationInputTokens = 0
		normalized.InputTokensDetails = &details
	}
	if usageSemanticFromUsage(relayInfo, usage) == "anthropic" {
		normalized.PromptTokens = usage.PromptTokens +
			max(usage.PromptTokensDetails.CachedTokens, 0) +
			usage.PromptTokensDetails.CacheCreationTokensTotal()
		normalized.TotalTokens = normalized.PromptTokens + normalized.CompletionTokens
	}
	return &normalized
}

func usageBillingPathForLog(isLocalCountTokens bool, usage *dto.Usage) string {
	effectiveUsage, ok := usageFromBillingUsage(usage)
	if !ok {
		if isLocalCountTokens {
			return usageBillingPathLocal
		}
		return usageBillingPathUpstream
	}

	switch effectiveUsage.UsageSemantic {
	case dto.BillingUsageSemanticOpenAI:
		if usage.BillingUsage.Estimated {
			return usageBillingPathOpenAIEstimated
		}
		return usageBillingPathOpenAI
	case dto.BillingUsageSemanticAnthropic:
		if usage.BillingUsage.Estimated {
			return usageBillingPathAnthropicEstimated
		}
		return usageBillingPathAnthropic
	case dto.BillingUsageSemanticGemini:
		if usage.BillingUsage.Estimated {
			return usageBillingPathGeminiEstimated
		}
		return usageBillingPathGemini
	}

	return usageBillingPathUpstream
}

func appendUsageBillingPathForLog(other *model.LogOther, isLocalCountTokens bool, usage *dto.Usage) {
	if other == nil {
		return
	}
	other.SetAdmin("usage_billing_path", usageBillingPathForLog(isLocalCountTokens, usage))
}

func usageFromBillingUsage(usage *dto.Usage) (*dto.Usage, bool) {
	if usage == nil || usage.BillingUsage == nil {
		return nil, false
	}
	return usage.BillingUsage.CanonicalUsage()
}
