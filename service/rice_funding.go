package service

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// BillingSourceRice Rice「大白饭」计费来源。
const BillingSourceRice = "rice"

// RiceFunding 以 Rice 额度为资金来源实现 FundingSource。
// Rice 余额以 token 记账；通用的 quota 预扣/结算不参与 Rice，
// 实际 token 用量由 BillingSession.Settle 在结算时统一处理。
type RiceFunding struct {
	userId int
}

func (r *RiceFunding) Source() string { return BillingSourceRice }

// PreConsume 是通用 quota 预扣入口；Rice 的预扣在 newRiceBillingSession 里按 token 完成。
func (r *RiceFunding) PreConsume(_ int) error { return nil }

// Settle 是通用 quota 结算入口；Rice 由 BillingSession.Settle 的 Rice 分支处理。
func (r *RiceFunding) Settle(_ int) error { return nil }

// Refund 是通用 quota 退款入口；Rice 由 BillingSession.Refund 的 Rice 分支处理。
func (r *RiceFunding) Refund() error { return nil }

// riceBillableTokens 返回一次请求计入 Rice 额度的 token 数。
// 优先使用上游返回的 total_tokens；缺失时退回 prompt + completion。
func riceBillableTokens(usage *dto.Usage) int64 {
	if usage == nil {
		return 0
	}
	if usage.TotalTokens > 0 {
		return int64(usage.TotalTokens)
	}
	return int64(usage.PromptTokens + usage.CompletionTokens)
}

// newRiceBillingSession 为 Rice 分组请求创建计费会话。
// 不触碰钱包与订阅；先按预估 prompt token 预扣，结算时再按实际 token 多退少补。
func newRiceBillingSession(c *gin.Context, relayInfo *relaycommon.RelayInfo, preConsumedQuota int) (*BillingSession, *types.NewAPIError) {
	_ = preConsumedQuota // Rice 不使用 quota 预扣
	rb, err := model.GetRiceBalanceReadOnly(int64(relayInfo.UserId))
	if err != nil {
		return nil, types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
	}
	available := model.RiceAvailableTokens(rb)
	if available <= 0 {
		return nil, types.NewErrorWithStatusCode(
			fmt.Errorf("今日大白饭已吃完，请明日再来（上海时间 0 点重置）"),
			types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
			types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
	}

	estimated := int64(relayInfo.GetEstimatePromptTokens())
	if estimated <= 0 {
		estimated = 1
	}
	// 先签到后使用：只对 Rice 请求生效，不影响钱包/订阅流量。
	if operation_setting.IsRiceCheckinRequired() {
		// 跨天宽限：上海时间 0-10 点之间，昨日签到仍然放行，跨天任务不断流；
		// 10 点起必须完成当日签到。额度用尽照常拒绝。
		checked, err := model.HasRiceCheckinPass(relayInfo.UserId)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
		}
		if !checked {
			msg := "请先完成今日签到，才能使用大白饭额度（每天 0-10 点为跨天宽限时段：昨日已签到可继续使用，请在 10 点前完成当日签到）"
			if operation_setting.IsCheckinQQOnly() {
				msg = "请先在 QQ 群发送 /签到（需先在「安全与访问 → 账号绑定」绑定 QQ），才能使用大白饭额度（每天 0-10 点为跨天宽限时段：昨日已签到可继续使用）"
			}
			return nil, types.NewErrorWithStatusCode(
				fmt.Errorf("%s", msg),
				types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
				types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
	}
	// 模型级日额度（个人 / 全站）。
	modelName := relayInfo.GetBillingModelName()
	if modelName == "" {
		modelName = relayInfo.OriginModelName
	}
	if err := model.CheckRiceModelQuota(int64(relayInfo.UserId), modelName, estimated); err != nil {
		var quotaErr *model.RiceModelQuotaError
		if errors.As(err, &quotaErr) {
			return nil, types.NewErrorWithStatusCode(
				fmt.Errorf("%s（模型 %s，今日已用 %d / 上限 %d tokens）", quotaErr.Error(), quotaErr.ModelName, quotaErr.Used, quotaErr.Limit),
				types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
				types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		return nil, types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
	}
	if estimated > available {
		return nil, types.NewErrorWithStatusCode(
			fmt.Errorf("今日大白饭不足：剩余 %d tokens，本次请求预估 %d tokens", available, estimated),
			types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
			types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
	}
	// 全站当日总量上限：到顶后所有 Rice 请求都拒绝，邀请获得的永久额度仍保留展示。
	if capTokens := model.RiceSiteCapTokens(); capTokens > 0 {
		used, err := model.GetRiceDailyTotalUsed()
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
		}
		if used+estimated > capTokens {
			return nil, types.NewErrorWithStatusCode(
				fmt.Errorf("今日全站大白饭已到上限（%d tokens），请明日再来", capTokens),
				types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
				types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
	}
	if err := model.TryConsumeRiceQuota(int64(relayInfo.UserId), estimated); err != nil {
		return nil, types.NewErrorWithStatusCode(
			fmt.Errorf("今日大白饭额度不足，无法受理本次请求：%s", err.Error()),
			types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
			types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
	}

	relayInfo.UserQuota = int(available - estimated)
	session := &BillingSession{
		relayInfo:         relayInfo,
		funding:           &RiceFunding{userId: relayInfo.UserId},
		preConsumedTokens: estimated,
	}
	session.syncRelayInfo()
	logger.LogInfo(c, fmt.Sprintf("Rice 计费: 用户 %d 预扣 %d tokens（剩余 %d，分组 %s）",
		relayInfo.UserId, estimated, relayInfo.UserQuota, relayInfo.UsingGroup))
	return session, nil
}
