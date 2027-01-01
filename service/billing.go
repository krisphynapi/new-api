package service

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	hosttypes "github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
)

const (
	BillingSourceWallet       = "wallet"
	BillingSourceSubscription = "subscription"
)

// PreConsumeBilling 根据用户计费偏好创建 BillingSession 并执行预扣费。
// 会话存储在 relayInfo.Billing 上，供后续 Settle / Refund 使用。
// 会话已存在时（任务重试换到另一个渠道）把预扣补到 preConsumedQuota，
// 和首次预扣一样必须由余额覆盖。
func PreConsumeBilling(c *gin.Context, preConsumedQuota int, relayInfo *relaycommon.RelayInfo) *types.NewAPIError {
	if relayInfo != nil && relayInfo.QuotaClamp != nil {
		return types.NewErrorWithStatusCode(
			relayInfo.QuotaClamp,
			types.ErrorCodeModelPriceError,
			http.StatusBadRequest,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if preConsumedQuota < 0 {
		return types.NewErrorWithStatusCode(
			fmt.Errorf("pre-consume quota cannot be negative: %d", preConsumedQuota),
			types.ErrorCodeModelPriceError,
			http.StatusBadRequest,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if relayInfo != nil && relayInfo.Billing != nil {
		if err := relayInfo.Billing.ReserveBeforeSubmit(preConsumedQuota); err != nil {
			var apiErr *types.NewAPIError
			if errors.As(err, &apiErr) {
				return apiErr
			}
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
		return nil
	}
	session, apiErr := NewBillingSession(c, relayInfo, preConsumedQuota)
	if apiErr != nil {
		return apiErr
	}
	relayInfo.Billing = session
	return nil
}

// ---------------------------------------------------------------------------
// SettleBilling — 后结算辅助函数
// ---------------------------------------------------------------------------

// SettleBilling 执行计费结算。如果 RelayInfo 上有 BillingSession 则通过 session 结算，
// 否则回退到旧的 PostConsumeQuota 路径（兼容按次计费等场景）。
// SwitchBillingForRetry reconciles the funding session against the selected
// channel group before an attempt is sent. It returns without changes when the
// funding source is unchanged; otherwise it releases the old reservation and
// starts a new session at the selected group's price.
func SwitchBillingForRetry(c *gin.Context, relayInfo *relaycommon.RelayInfo, priceData hosttypes.PriceData) *types.NewAPIError {
	if relayInfo == nil {
		return types.NewError(fmt.Errorf("relayInfo is nil"), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}
	// Replace the initial estimate with the price of the group actually selected
	// for this attempt; settlement then follows the successful attempt's group.
	relayInfo.PriceData = priceData
	wantRice := operation_setting.IsRiceGroup(relayInfo.UsingGroup)
	wantPass := model.IsConcurrencyPassGroup(relayInfo.UsingGroup)

	if relayInfo.Billing == nil {
		if priceData.FreeModel && !wantPass {
			return nil
		}
		quota := priceData.QuotaToPreConsume
		if wantRice || wantPass {
			quota = 0 // Rice uses its token ledger; day pass uses concurrency leases
		}
		return PreConsumeBilling(c, quota, relayInfo)
	}

	haveRice := relayInfo.Billing.Source() == BillingSourceRice
	havePass := relayInfo.Billing.Source() == BillingSourceConcurrencyPass
	if haveRice && !wantRice && !wantPass && !priceData.FreeModel {
		token, err := model.GetTokenById(relayInfo.TokenId)
		if err != nil {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
		allowRiceFallback, err := token.GetAllowRiceFallback()
		if err != nil || !allowRiceFallback {
			return types.NewErrorWithStatusCode(errors.New("Rice wallet fallback is not enabled for this API token"), types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
	}
	if wantRice == haveRice && wantPass == havePass {
		if !wantRice && !wantPass {
			// Same paid source but a possibly different group price: top the
			// reservation up. The final charge is settled by actual usage.
			if err := relayInfo.Billing.Reserve(priceData.QuotaToPreConsume); err != nil {
				return types.NewError(err, types.ErrorCodeInsufficientUserQuota, types.ErrOptionWithSkipRetry())
			}
			relayInfo.FinalPreConsumedQuota = relayInfo.Billing.GetPreConsumedQuota()
		}
		return nil
	}

	// Funding source changes across groups (Rice/day-pass/paid). Release the old
	// reservation synchronously so nothing is left double-held or refunded by a
	// later failure handler.
	if err := relayInfo.Billing.ReleaseForRetry(); err != nil {
		return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
	}
	if priceData.FreeModel && !wantRice && !wantPass {
		return nil
	}
	quota := priceData.QuotaToPreConsume
	if wantRice || wantPass {
		quota = 0
	}
	return PreConsumeBilling(c, quota, relayInfo)
}

func SettleBilling(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, actualQuota int) error {
	if relayInfo.Billing != nil {
		preConsumed := relayInfo.Billing.GetPreConsumedQuota()
		delta := actualQuota - preConsumed

		if delta > 0 {
			logger.LogInfo(ctx, common.LogText("charging the difference after pre-consume: %s (actual %s, pre-consumed %s)",
				logger.FormatQuota(delta),
				logger.FormatQuota(actualQuota),
				logger.FormatQuota(preConsumed),
			))
		} else if delta < 0 {
			logger.LogInfo(ctx, common.LogText("refunding the difference after pre-consume: %s (actual %s, pre-consumed %s)",
				logger.FormatQuota(-delta),
				logger.FormatQuota(actualQuota),
				logger.FormatQuota(preConsumed),
			))
		} else {
			logger.LogInfo(ctx, common.LogText("pre-consumed quota matches the actual quota, no adjustment: %s (per-request billing)",
				logger.FormatQuota(actualQuota),
			))
		}

		if err := relayInfo.Billing.Settle(actualQuota); err != nil {
			return err
		}

		// 发送额度通知（订阅计费使用订阅剩余额度）
		if actualQuota != 0 {
			if relayInfo.BillingSource == BillingSourceSubscription {
				checkAndSendSubscriptionQuotaNotify(relayInfo)
			} else {
				checkAndSendQuotaNotify(relayInfo, actualQuota-preConsumed, preConsumed)
			}
		}
		RefreshPassTimeSavingAsync(relayInfo.UserId)
		return nil
	}

	// 回退：无 BillingSession 时使用旧路径
	quotaDelta := actualQuota - relayInfo.FinalPreConsumedQuota
	if quotaDelta != 0 {
		if err := PostConsumeQuota(relayInfo, quotaDelta, relayInfo.FinalPreConsumedQuota, true); err != nil {
			return err
		}
	}
	RefreshPassTimeSavingAsync(relayInfo.UserId)
	return nil
}
