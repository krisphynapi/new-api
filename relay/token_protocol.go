package relay

import (
	"fmt"
	"io"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/channel"
	claudechannel "github.com/QuantumNous/new-api/relay/channel/claude"
	geminichannel "github.com/QuantumNous/new-api/relay/channel/gemini"
	openaichannel "github.com/QuantumNous/new-api/relay/channel/openai"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

// tokenProtocolRelayFormat 把规则协议名映射到入站/出站 RelayFormat。
func tokenProtocolRelayFormat(p string) types.RelayFormat {
	switch p {
	case model.TokenProtocolChat:
		return types.RelayFormatOpenAI
	case model.TokenProtocolResponses:
		return types.RelayFormatOpenAIResponses
	case model.TokenProtocolClaude:
		return types.RelayFormatClaude
	case model.TokenProtocolGemini:
		return types.RelayFormatGemini
	}
	return ""
}

// matchTokenProtocolRule 判断当前入站协议是否命中该令牌的转换规则，
// 命中时返回目标协议。首条命中规则生效；未配置或配置非法时不命中。
func matchTokenProtocolRule(info *relaycommon.RelayInfo, inbound types.RelayFormat) (string, bool) {
	rules, err := model.ParseTokenProtocolRules(info.TokenProtocolConversion)
	if err != nil || len(rules) == 0 {
		return "", false
	}
	for _, rule := range rules {
		if tokenProtocolRelayFormat(rule.From) == inbound && rule.To != rule.From {
			return rule.To, true
		}
	}
	return "", false
}

// responsesChatFallbackEligible reports whether an empty native Responses
// stream from a NewAPI-compatible gateway may be retried through the same
// channel's /v1/chat/completions endpoint and converted back to Responses.
func responsesChatFallbackEligible(info *relaycommon.RelayInfo) bool {
	if info == nil || info.RelayFormat != types.RelayFormatOpenAIResponses || info.RelayMode != relayconstant.RelayModeResponses {
		return false
	}
	switch info.ChannelType {
	case constant.ChannelTypeNewAPI, constant.ChannelTypeSub2API:
		return true
	default:
		return false
	}
}

// relayRequestViaTokenProtocol 把命中的入站请求按令牌规则强制以目标协议出站。
// target=responses 走已验证的 textRequestViaResponses 链路；
// target=chat/claude/gemini 用目标协议族的基础适配器出站，
// wire 协议只由 target 决定，与渠道自身的原生协议无关。
func relayRequestViaTokenProtocol(c *gin.Context, info *relaycommon.RelayInfo, adaptor channel.Adaptor, request any, target string) (*dto.Usage, *types.NewAPIError) {
	if target == model.TokenProtocolResponses {
		return textRequestViaResponses(c, info, adaptor, request)
	}

	targetFormat := tokenProtocolRelayFormat(target)
	if targetFormat == "" {
		return nil, types.NewError(fmt.Errorf("invalid token protocol conversion target: %q", target), types.ErrorCodeInvalidRequest, types.ErrOptionWithStatusCode(http.StatusBadRequest), types.ErrOptionWithSkipRetry())
	}

	result, err := service.ConvertRequest(c, info, targetFormat, request)
	if err != nil {
		return nil, types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}
	savedRelayMode := info.RelayMode
	savedRequestURLPath := info.RequestURLPath
	defer func() {
		info.RelayMode = savedRelayMode
		info.RequestURLPath = savedRequestURLPath
	}()

	switch target {
	case model.TokenProtocolChat:
		info.RelayMode = relayconstant.RelayModeChatCompletions
		info.RequestURLPath = "/v1/chat/completions"
	case model.TokenProtocolClaude:
		// claude 基础适配器的 URL/响应路由不依赖 RelayMode，保持原值
		info.RequestURLPath = "/v1/messages"
	case model.TokenProtocolGemini:
		// gemini DoResponse 按 RelayMode 路由：
		// - responses 客户端 → RelayModeResponses → GeminiResponses*Handler（转成 responses）
		// - 其余客户端保持原 RelayMode → default 分支 GeminiChat*Handler 按
		//   info.RelayFormat 转回 chat/claude；不能设 RelayModeGemini，那是
		//   原生 gemini 客户端的 TextGeneration 处理器，不做格式转回。
		if info.RelayFormat == types.RelayFormatOpenAIResponses {
			info.RelayMode = relayconstant.RelayModeResponses
		}
		info.RequestURLPath = "/v1beta/models/" + info.UpstreamModelName + ":generateContent"
	}

	jsonData, err := common.Marshal(result.Value)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}

	jsonData, err = relaycommon.RemoveDisabledFields(jsonData, info.ChannelOtherSettings, info.ChannelSetting.PassThroughBodyEnabled)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}

	var outboundErr *types.NewAPIError
	if jsonData, outboundErr = requestplugin.Outbound(c, info, jsonData); outboundErr != nil {
		return nil, outboundErr
	}
	if len(info.ParamOverride) > 0 {
		jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
		if err != nil {
			return nil, newAPIErrorFromParamOverride(err)
		}
	}
	if apiErr := requestplugin.Egress(c, info, jsonData); apiErr != nil {
		return nil, apiErr
	}

	body, closer, err := relaycommon.NewOutboundJSONBody(jsonData)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}
	defer closer.Close()
	var requestBody io.Reader = body

	var targetAdaptor channel.Adaptor
	switch target {
	case model.TokenProtocolChat:
		targetAdaptor = &openaichannel.Adaptor{}
	case model.TokenProtocolClaude:
		targetAdaptor = &claudechannel.Adaptor{}
	case model.TokenProtocolGemini:
		targetAdaptor = &geminichannel.Adaptor{}
	}
	targetAdaptor.Init(info)

	resp, err := targetAdaptor.DoRequest(c, info, requestBody)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
	}
	if resp == nil {
		return nil, types.NewOpenAIError(nil, types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}

	statusCodeMappingStr := c.GetString("status_code_mapping")

	httpResp := resp.(*http.Response)
	if httpResp.StatusCode != http.StatusOK {
		newApiErr := service.RelayErrorHandler(c.Request.Context(), httpResp, false)
		service.ResetStatusCode(newApiErr, statusCodeMappingStr)
		return nil, newApiErr
	}

	return relayTokenProtocolResponse(c, info, target, httpResp)
}

// relayTokenProtocolResponse 把目标协议的上游响应转回客户端入站协议。
func relayTokenProtocolResponse(c *gin.Context, info *relaycommon.RelayInfo, target string, httpResp *http.Response) (*dto.Usage, *types.NewAPIError) {
	statusCodeMappingStr := c.GetString("status_code_mapping")

	var usage any
	var newApiErr *types.NewAPIError

	switch target {
	case model.TokenProtocolChat:
		if info.RelayFormat == types.RelayFormatOpenAIResponses {
			// openai 基础处理链没有 responses 客户端分支，这里显式转换
			if isResponsesEventStreamContentType(httpResp.Header.Get("Content-Type")) && info.IsStream {
				usage, newApiErr = openaichannel.OaiChatToResponsesStreamHandler(c, info, httpResp)
			} else {
				usage, newApiErr = openaichannel.OaiChatToResponsesHandler(c, info, httpResp)
			}
		} else {
			// openai/claude/gemini 客户端由基础适配器按 info.RelayFormat 转回
			usage, newApiErr = (&openaichannel.Adaptor{}).DoResponse(c, httpResp, info)
		}
	case model.TokenProtocolClaude:
		usage, newApiErr = (&claudechannel.Adaptor{}).DoResponse(c, httpResp, info)
	case model.TokenProtocolGemini:
		usage, newApiErr = (&geminichannel.Adaptor{}).DoResponse(c, httpResp, info)
	default:
		return nil, types.NewError(fmt.Errorf("invalid token protocol conversion target: %q", target), types.ErrorCodeInvalidRequest, types.ErrOptionWithStatusCode(http.StatusBadRequest), types.ErrOptionWithSkipRetry())
	}

	if newApiErr != nil {
		service.ResetStatusCode(newApiErr, statusCodeMappingStr)
		return nil, newApiErr
	}

	usageDto, ok := usage.(*dto.Usage)
	if !ok {
		return nil, types.NewOpenAIError(fmt.Errorf("unexpected usage type %T", usage), types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}
	return usageDto, nil
}
