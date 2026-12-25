package perfmetrics

import (
	"context"
	"errors"
	"net/http"
	"strings"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
)

type Outcome string

const (
	OutcomeSuccess Outcome = "success"
	OutcomeFailure Outcome = "failure"
	OutcomeIgnored Outcome = "ignored"
)

// ClassifyRelayOutcome decides whether one finished relay counts as a health
// sample. Business rejections and cancellations during generation are not
// samples; a stream already completed normally without errors remains eligible
// after its context is canceled, and so does an error-free non-stream response,
// since a proxy may close the connection right after it is written.
// Classification is independent of retries, channel disabling and billing.
func ClassifyRelayOutcome(ctx context.Context, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) Outcome {
	if info == nil || info.PerformanceBusinessRejection {
		return OutcomeIgnored
	}
	stream := info.StreamStatus.OutcomeSnapshot()
	completedNormally := apiErr == nil
	if info.StreamStatus != nil {
		completedNormally = completedNormally &&
			stream.Response == relaycommon.ResponseOutcomeCompleted &&
			(stream.EndReason == relaycommon.StreamEndReasonEOF || stream.EndReason == relaycommon.StreamEndReasonDone) &&
			!stream.HasErrors && info.StreamStatus.EndError == nil
	}
	if ctx != nil && ctx.Err() == context.Canceled && !completedNormally {
		return OutcomeIgnored
	}
	if apiErr != nil && errors.Is(apiErr, context.Canceled) {
		return OutcomeIgnored
	}
	if isIgnoredImageFailure(info, apiErr, stream) {
		return OutcomeIgnored
	}
	if stream.Response == relaycommon.ResponseOutcomeFailed {
		return OutcomeFailure
	}
	if apiErr != nil {
		root := rootAPIError(apiErr)
		local := root.GetErrorType() == types.ErrorTypeNewAPIError
		return classifyFailure(local, string(root.GetErrorCode()))
	}
	deadlineExceeded := info.StreamStatus != nil && errors.Is(info.StreamStatus.EndError, context.DeadlineExceeded)
	if stream.Response == relaycommon.ResponseOutcomeCancelled || stream.EndReason == relaycommon.StreamEndReasonPingFail {
		return OutcomeIgnored
	}
	if stream.EndReason == relaycommon.StreamEndReasonClientGone && !deadlineExceeded {
		return OutcomeIgnored
	}
	if stream.Response == relaycommon.ResponseOutcomeIncomplete {
		switch stream.IncompleteReason {
		case "max_output_tokens", "max_tokens":
			return OutcomeSuccess
		case "content_filter", "safety", "content_policy_violation":
			return OutcomeIgnored
		default:
			return OutcomeFailure
		}
	}
	if stream.HasErrors || deadlineExceeded {
		return OutcomeFailure
	}
	switch stream.EndReason {
	case relaycommon.StreamEndReasonTimeout, relaycommon.StreamEndReasonScannerErr, relaycommon.StreamEndReasonPanic:
		return OutcomeFailure
	}
	if stream.ExpectsTerminal && stream.Response == relaycommon.ResponseOutcomeUnknown && stream.EndReason != relaycommon.StreamEndReasonDone {
		return OutcomeFailure
	}
	return OutcomeSuccess
}

// rootAPIError follows host wrappers back to the error that describes what
// actually happened, e.g. an upstream credential error re-wrapped as a local
// invalid request.
func rootAPIError(apiErr *types.NewAPIError) *types.NewAPIError {
	for {
		var inner *types.NewAPIError
		if !errors.As(apiErr.Unwrap(), &inner) || inner == apiErr {
			return apiErr
		}
		apiErr = inner
	}
}

// Image-generation content moderation/risk-control responses (HTTP 400) and
// upstream internal errors (HTTP 500) are not model availability samples. Keep
// counting real availability failures such as 429/503 for image models.
func isIgnoredImageFailure(info *relaycommon.RelayInfo, apiErr *types.NewAPIError, stream relaycommon.StreamOutcome) bool {
	if info == nil || !isImageModel(info.OriginModelName) {
		return false
	}
	ignored := func(status int) bool {
		return status == http.StatusBadRequest || status == http.StatusInternalServerError
	}
	if apiErr != nil && ignored(rootAPIError(apiErr).StatusCode) {
		return true
	}
	return ignored(stream.ErrorStatus)
}

func classifyFailure(local bool, code string) Outcome {
	if !local {
		// Every upstream error, including 400 invalid-request responses, makes
		// the attempt a failed health sample. Only local pre-flight business
		// rejections stay out of the success-rate denominator.
		return OutcomeFailure
	}
	code = strings.ToLower(code)
	if strings.HasPrefix(code, "violation_fee.") {
		return OutcomeIgnored
	}
	switch types.ErrorCode(code) {
	case types.ErrorCodeInvalidRequest, types.ErrorCodeSensitiveWordsDetected, types.ErrorCodeReadRequestBodyFailed,
		types.ErrorCodeConvertRequestFailed, types.ErrorCodeAccessDenied, types.ErrorCodeBadRequestBody,
		types.ErrorCodeInsufficientUserQuota, types.ErrorCodePreConsumeTokenQuotaFailed, types.ErrorCodePromptBlocked:
		return OutcomeIgnored
	}
	return OutcomeFailure
}
