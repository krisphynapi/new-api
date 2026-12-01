package service

import (
	"errors"
	"fmt"

	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

// BillingSourceSubscriptionMetered is the funding source for metered_token subscriptions.
const BillingSourceSubscriptionMetered = "subscription_metered"

// MeteredSubscriptionFunding bills a request against a subscription weighted-token pool.
type MeteredSubscriptionFunding struct {
	requestId         string
	userId            int
	group             string
	modelName         string
	estimatedTokens   int64
	subscriptionId    int
	preConsumedTokens int64
}

func (m *MeteredSubscriptionFunding) Source() string { return BillingSourceSubscriptionMetered }

func (m *MeteredSubscriptionFunding) PreConsume(_ int) error {
	res, err := model.PreConsumeMeteredTokens(m.requestId, m.userId, m.group, m.modelName, m.estimatedTokens, 0, 0, 0)
	if err != nil {
		return err
	}
	m.subscriptionId = res.UserSubscriptionId
	m.preConsumedTokens = res.PreConsumedTokens
	return nil
}

func (m *MeteredSubscriptionFunding) Settle(_ int) error { return nil }

func (m *MeteredSubscriptionFunding) Refund() error {
	if m.preConsumedTokens <= 0 {
		return nil
	}
	return refundWithRetry(func() error { return model.RefundMeteredTokens(m.requestId) })
}

// MeteredTokensFromQuota converts actual settlement quota into weighted tokens.
// Kept for compatibility with older callers; the metered billing path now uses
// actual prompt/completion tokens directly instead of quota-derived tokens.
func MeteredTokensFromQuota(quota int) int64 {
	return model.QuotaToWeightedTokens(int64(quota))
}

// meteredBillableTokens returns the token count charged to a metered subscription.
// Uses real upstream usage (total tokens, or prompt+completion) like Rice.
func meteredBillableTokens(usage *dto.Usage) int64 {
	if usage == nil {
		return 0
	}
	if usage.TotalTokens > 0 {
		return int64(usage.TotalTokens)
	}
	return int64(usage.PromptTokens + usage.CompletionTokens)
}

// NewMeteredSubscriptionBillingSession creates a session backed by a metered_token subscription.
// Wallet fallback is intentionally handled by NewBillingSession, not here.
func NewMeteredSubscriptionBillingSession(c *gin.Context, relayInfo *relaycommon.RelayInfo, preConsumedQuota int) (*BillingSession, *types.NewAPIError) {
	_ = preConsumedQuota // 按实际 token 计费，不再用 quota 估算预扣量
	modelName := relayInfo.GetBillingModelName()
	if modelName == "" {
		modelName = relayInfo.OriginModelName
	}
	// 按实际 token 计费：预扣用估算的 prompt token，结算时按真实 usage 多退少补。
	estimated := int64(relayInfo.GetEstimatePromptTokens())
	if estimated <= 0 {
		estimated = 1
	}
	sub, _, err := model.FindMeteredTokenSubscription(relayInfo.UserId, relayInfo.UsingGroup, modelName)
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
	}
	if sub == nil {
		return nil, types.NewErrorWithStatusCode(
			fmt.Errorf("没有匹配的按量 Token 订阅"),
			types.ErrorCodeInsufficientUserQuota, 403,
			types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
	}
	session := &BillingSession{
		relayInfo: relayInfo,
		funding: &MeteredSubscriptionFunding{
			requestId:       relayInfo.RequestId,
			userId:          relayInfo.UserId,
			group:           relayInfo.UsingGroup,
			modelName:       modelName,
			estimatedTokens: estimated,
		},
		preConsumedTokens: estimated,
	}
	if apiErr := session.preConsume(c, 0); apiErr != nil {
		return nil, apiErr
	}
	session.preConsumedTokens = estimated
	session.syncRelayInfo()
	return session, nil
}

// errors is used by future validation paths; keep import stable.
var _ = errors.New
