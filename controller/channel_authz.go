package controller

import "github.com/QuantumNous/new-api/model"

// channelSensitiveChangeSet 说明本次更新动了哪一类敏感字段。
//
// spec 074：原来只有一个 sensitive_write，所以只需要返回 bool；拆成 6 个权限之后
// 必须能区分「改的是密钥 / 上游地址 / 覆盖与高级设置」，才能分别校验对应权限。
type channelSensitiveChangeSet struct {
	// Key 改的是密钥（key / key_mode）
	Key bool
	// BaseURL 改的是上游地址
	BaseURL bool
	// Override 改的是覆盖、OpenAI Organization、渠道类型或高级设置；
	// 也承接「未分类字段」的 fail-closed 兜底。
	Override bool
}

func (s channelSensitiveChangeSet) any() bool {
	return s.Key || s.BaseURL || s.Override
}

func channelSensitiveChanges(channel *PatchChannel, origin *model.Channel, requestData map[string]any) channelSensitiveChangeSet {
	var out channelSensitiveChangeSet
	// 渠道类型决定请求怎么构造 → 归「覆盖与高级设置」
	if _, ok := requestData["type"]; ok && channel.Type != origin.Type {
		out.Override = true
	}
	if _, ok := requestData["key"]; ok && channel.Key != "" && channel.Key != origin.Key {
		out.Key = true
	}
	if _, ok := requestData["base_url"]; ok && !equalStringPtr(channel.BaseURL, origin.BaseURL) {
		out.BaseURL = true
	}
	if _, ok := requestData["openai_organization"]; ok && !equalStringPtr(channel.OpenAIOrganization, origin.OpenAIOrganization) {
		out.Override = true
	}
	if _, ok := requestData["header_override"]; ok && !equalStringPtr(channel.HeaderOverride, origin.HeaderOverride) {
		out.Override = true
	}
	if _, ok := requestData["param_override"]; ok && !equalStringPtr(channel.ParamOverride, origin.ParamOverride) {
		out.Override = true
	}
	if _, ok := requestData["setting"]; ok && !equalStringPtr(channel.Setting, origin.Setting) {
		out.Override = true
	}
	if _, ok := requestData["other"]; ok && channel.Other != origin.Other {
		out.Override = true
	}
	if _, ok := requestData["settings"]; ok && channel.OtherSettings != origin.OtherSettings {
		out.Override = true
	}
	if _, ok := requestData["key_mode"]; ok && channel.KeyMode != nil {
		out.Key = true
	}
	// Fail closed: any field present in the request that is neither a known
	// sensitive field (gated above) nor an explicitly classified non-sensitive
	// field must be treated as sensitive. This keeps a newly added channel field
	// from silently becoming editable by ChannelWrite-only admins until it is
	// consciously classified in channelNonSensitiveFields.
	for field := range requestData {
		if _, ok := channelSensitiveFields[field]; ok {
			continue
		}
		if _, ok := channelNonSensitiveFields[field]; ok {
			continue
		}
		if _, ok := channelOperationalFields[field]; ok {
			continue
		}
		if _, ok := channelReadOnlyFields[field]; ok {
			continue
		}
		// 未分类字段：fail-closed，按最广的「覆盖与高级设置」处理。
		out.Override = true
	}
	return out
}

// channelHasSensitiveChanges 保留原有语义（是否动了任意一类敏感字段），
// 供既有调用方/测试使用；新代码请用 channelSensitiveChanges 做权限细分。
func channelHasSensitiveChanges(channel *PatchChannel, origin *model.Channel, requestData map[string]any) bool {
	return channelSensitiveChanges(channel, origin, requestData).any()
}

// channelSensitiveFields lists the channel fields whose modification requires
// ChannelSensitiveWrite. They are each checked individually in
// channelHasSensitiveChanges with a precise old-vs-new comparison; this set is
// used to exclude them from the fail-closed scan for unknown fields.
var channelSensitiveFields = map[string]struct{}{
	"type":                {},
	"key":                 {},
	"base_url":            {},
	"openai_organization": {},
	"header_override":     {},
	"param_override":      {},
	"setting":             {},
	"other":               {},
	"settings":            {},
	"key_mode":            {},
}

// channelOperationalFields lists fields managed by operation endpoints instead
// of the general channel edit endpoint.
var channelOperationalFields = map[string]struct{}{
	"status": {},
}

// channelReadOnlyFields lists server-managed/accounting fields that the general
// channel edit endpoint must ignore even if a client sends them.
var channelReadOnlyFields = map[string]struct{}{
	"created_time":         {},
	"test_time":            {},
	"response_time":        {},
	"balance":              {},
	"balance_updated_time": {},
	"used_quota":           {},
	"balance_detail":       {},
}

func clearChannelReadOnlyFields(channel *PatchChannel, requestData map[string]any) {
	if _, ok := requestData["created_time"]; ok {
		channel.CreatedTime = 0
	}
	if _, ok := requestData["test_time"]; ok {
		channel.TestTime = 0
	}
	if _, ok := requestData["response_time"]; ok {
		channel.ResponseTime = 0
	}
	if _, ok := requestData["balance"]; ok {
		channel.Balance = 0
	}
	if _, ok := requestData["balance_updated_time"]; ok {
		channel.BalanceUpdatedTime = 0
	}
	if _, ok := requestData["used_quota"]; ok {
		channel.UsedQuota = 0
	}
	if _, ok := requestData["balance_detail"]; ok {
		channel.BalanceDetail = nil
	}
}

// channelNonSensitiveFields lists routing / server-managed channel
// fields a ChannelWrite admin may edit without ChannelSensitiveWrite. When a new
// field is added to model.Channel it must be added to either this set or
// channelSensitiveFields or channelOperationalFields; otherwise it falls through
// to the fail-closed branch and is treated as sensitive. The
// TestChannelFieldsAreClassified guard test enforces this.
var channelNonSensitiveFields = map[string]struct{}{
	"id":                  {},
	"test_model":          {},
	"name":                {},
	"weight":              {},
	"models":              {},
	"group":               {},
	"model_mapping":       {},
	"status_code_mapping": {},
	"priority":            {},
	"auto_ban":            {},
	"other_info":          {},
	"tag":                 {},
	"remark":              {},
	"channel_info":        {},
	"multi_key_mode":      {},
}
