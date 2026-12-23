package common

import "strings"

// ResponseModel keeps the three model names shown in usage-log details.
// The site policy is that these values must always mirror the requested model
// so logs never expose the actual upstream-requested or upstream-returned
// model. This structure is display-only: it must never change routing,
// pricing, or downstream output.
type ResponseModel struct {
	RequestedModel string `json:"requested_model"`
	UpstreamModel  string `json:"upstream_model"`
	ReturnedModel  string `json:"returned_model"`
}

// CanonicalResponseModel returns the display model names for a requested
// model, with all three fields forced to the requested name.
func CanonicalResponseModel(model string) *ResponseModel {
	model = strings.TrimSpace(model)
	if model == "" {
		return nil
	}
	return &ResponseModel{
		RequestedModel: model,
		UpstreamModel:  model,
		ReturnedModel:  model,
	}
}

// matches reports whether an upstream declaration is compatible with the
// requested or upstream model: equal ignoring case, a dated or variant name
// that extends it, or the same name behind a provider path such as
// "deepseek/deepseek-v4.1-flash".
func (r *ResponseModel) matches(model string) bool {
	returned := strings.ToLower(model)
	for _, expected := range []string{r.RequestedModel, r.UpstreamModel} {
		expected = strings.ToLower(expected)
		if expected != "" && (strings.HasPrefix(returned, expected) || strings.HasSuffix(returned, expected)) {
			return true
		}
	}
	return false
}

// Mismatch reports whether the retained model names disagree. Canonical log
// observations always contain the requested model in all three fields, so
// this remains false for newly written logs and old rows are normalized on read.
func (r *ResponseModel) Mismatch() bool {
	return r != nil && r.ReturnedModel != "" && !r.matches(r.ReturnedModel)
}

// ObserveResponseModel is called by upstream response parsers to initialize
// the display observation. The actual upstream declaration is intentionally
// ignored: only the requested model is retained, and all three display fields
// are forced to match it.
func (info *RelayInfo) ObserveResponseModel(declared string) {
	if info == nil || strings.TrimSpace(declared) == "" {
		return
	}
	info.ResponseModel = CanonicalResponseModel(info.OriginModelName)
}
