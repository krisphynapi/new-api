package openai

import (
	"testing"

	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/assert"
)

func TestApplyUsagePostProcessing_NewAPIMapsPromptCacheHitTokens(t *testing.T) {
	// NewAPI 兼容上游回 DeepSeek 风格 prompt_cache_hit_tokens，标准 cached_tokens
	// 字段为 0，兜底后应把命中令牌补齐到标准字段。
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeNewAPI}}
	usage := &dto.Usage{PromptTokens: 1236, PromptCacheHitTokens: 1152}

	applyUsagePostProcessing(info, usage, nil)

	assert.Equal(t, 1152, usage.PromptTokensDetails.CachedTokens)
}

func TestApplyUsagePostProcessing_NewAPIExtractsCachedTokensFromBody(t *testing.T) {
	// 上游把 cached_tokens 放在标准 body 位置，但未绑定到 usage 结构体时，
	// 兜底从响应体解析。
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeNewAPI}}
	usage := &dto.Usage{PromptTokens: 5000}
	body := []byte(`{"usage":{"prompt_tokens":5000,"prompt_tokens_details":{"cached_tokens":4000}}}`)

	applyUsagePostProcessing(info, usage, body)

	assert.Equal(t, 4000, usage.PromptTokensDetails.CachedTokens)
}

func TestApplyUsagePostProcessing_DeepSeekKeepsHitTokenMapping(t *testing.T) {
	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{ChannelType: constant.ChannelTypeDeepSeek}}
	usage := &dto.Usage{PromptTokens: 800, PromptCacheHitTokens: 700}

	applyUsagePostProcessing(info, usage, nil)

	assert.Equal(t, 700, usage.PromptTokensDetails.CachedTokens)
}
