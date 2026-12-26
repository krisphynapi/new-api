package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestFormatUserLogsStripsQuotaSaturation verifies the admin-only quota
// saturation marker (nested under other.admin_info) is removed for non-admin
// log views, since formatUserLogs strips the whole admin_info object.
func TestFormatUserLogsStripsQuotaSaturation(t *testing.T) {
	other := common.MapToJsonStr(map[string]any{
		"model_price": 0.004,
		"admin_info": map[string]any{
			"quota_saturation": map[string]any{
				"op":      "QuotaFromDecimal",
				"kind":    "overflow",
				"clamped": common.MaxQuota,
			},
		},
	})
	logs := []*Log{{Other: other}}

	formatUserLogs(logs, 0)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	_, hasAdminInfo := parsed["admin_info"]
	require.False(t, hasAdminInfo, "admin_info (and nested quota_saturation) must be stripped for non-admin views")
	// Non-admin billing fields remain visible.
	require.Contains(t, parsed, "model_price")
}

func TestTaskPluginLogVisibilityIsRoleSeparated(t *testing.T) {
	other := common.MapToJsonStr(map[string]any{
		"model_price": 1.25,
		"admin_info": map[string]any{
			"task_plugin": map[string]any{
				"key":     "document-parser",
				"name":    "Document Parser",
				"version": "1.2.3",
			},
		},
		"root_info": map[string]any{
			"upstream_task_id": "upstream-private",
			"task_plugin": map[string]any{
				"generation": 42,
			},
		},
	})

	t.Run("user", func(t *testing.T) {
		logs := []*Log{{Other: other}}
		formatUserLogs(logs, 0)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.NotContains(t, parsed, "admin_info")
		assert.NotContains(t, parsed, "root_info")
		assert.Equal(t, 1.25, parsed["model_price"])
	})

	t.Run("admin", func(t *testing.T) {
		logs := []*Log{{Other: other}}
		FormatAdminLogs(logs)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Contains(t, parsed, "admin_info")
		assert.NotContains(t, parsed, "root_info")
	})

	t.Run("root", func(t *testing.T) {
		logs := []*Log{{Other: other}}
		FormatRootLogs(logs)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Contains(t, parsed, "admin_info")
		assert.Contains(t, parsed, "root_info")
	})
}

func TestLegacyLogOtherVisibilityIsRoleSeparated(t *testing.T) {
	other := common.MapToJsonStr(map[string]any{
		"request_path":  "/v1/chat/completions",
		"channel_id":    202,
		"channel_name":  "legacy-secret-channel",
		"channel_type":  1,
		"reject_reason": "legacy-policy-rejection",
		"admin_info": map[string]any{
			"existing_admin_field": "preserved",
		},
		"root_info": map[string]any{
			"upstream_request_id": "upstream-private",
		},
		"audit_info": map[string]any{
			"method": "POST",
		},
	})

	t.Run("user", func(t *testing.T) {
		logs := []*Log{{
			Id:          99,
			ChannelId:   77,
			ChannelName: "resolved-secret-channel",
			Other:       other,
		}}

		formatUserLogs(logs, 10)

		assert.Equal(t, 11, logs[0].Id)
		assert.Equal(t, 77, logs[0].ChannelId)
		assert.Empty(t, logs[0].ChannelName)
		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Equal(t, "/v1/chat/completions", parsed["request_path"])
		for _, key := range []string{
			"channel_id",
			"channel_name",
			"channel_type",
			"reject_reason",
			"admin_info",
			"root_info",
			"audit_info",
		} {
			assert.NotContains(t, parsed, key)
		}
	})

	t.Run("admin", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		FormatAdminLogs(logs)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Equal(t, "legacy-secret-channel", parsed["channel_name"])
		assert.NotContains(t, parsed, "reject_reason")
		assert.NotContains(t, parsed, "root_info")
		assert.Contains(t, parsed, "audit_info")
		adminInfo, ok := parsed["admin_info"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "preserved", adminInfo["existing_admin_field"])
		assert.Equal(t, "legacy-policy-rejection", adminInfo["reject_reason"])
	})

	t.Run("root", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		FormatRootLogs(logs)

		parsed, err := common.StrToMap(logs[0].Other)
		require.NoError(t, err)
		assert.Equal(t, "legacy-secret-channel", parsed["channel_name"])
		assert.NotContains(t, parsed, "reject_reason")
		assert.Contains(t, parsed, "root_info")
		assert.Contains(t, parsed, "audit_info")
		adminInfo, ok := parsed["admin_info"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "preserved", adminInfo["existing_admin_field"])
		assert.Equal(t, "legacy-policy-rejection", adminInfo["reject_reason"])
	})
}

func TestLegacyRejectReasonDoesNotOverrideScopedValue(t *testing.T) {
	other := common.MapToJsonStr(map[string]any{
		"reject_reason": "legacy-value",
		"admin_info": map[string]any{
			"reject_reason": "scoped-value",
		},
	})
	logs := []*Log{{Other: other}}

	FormatRootLogs(logs)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.NotContains(t, parsed, "reject_reason")
	adminInfo, ok := parsed["admin_info"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "scoped-value", adminInfo["reject_reason"])
}

func TestLegacyRejectReasonHandlesNullAdminInfo(t *testing.T) {
	logs := []*Log{{Other: `{"reject_reason":"legacy-value","admin_info":null}`}}

	FormatAdminLogs(logs)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.NotContains(t, parsed, "reject_reason")
	adminInfo, ok := parsed["admin_info"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "legacy-value", adminInfo["reject_reason"])
}

func TestLogFormattingPreservesLargeIntegerLexemes(t *testing.T) {
	const other = `{"public_id":9007199254740993,"admin_info":{"admin_id":9007199254740995},"root_info":{"generation":18446744073709551615}}`

	t.Run("user", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		formatUserLogs(logs, 0)

		assert.Contains(t, logs[0].Other, `"public_id":9007199254740993`)
		assert.NotContains(t, logs[0].Other, "admin_id")
		assert.NotContains(t, logs[0].Other, "generation")
	})

	t.Run("admin", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		FormatAdminLogs(logs)

		assert.Contains(t, logs[0].Other, `"public_id":9007199254740993`)
		assert.Contains(t, logs[0].Other, `"admin_id":9007199254740995`)
		assert.NotContains(t, logs[0].Other, "generation")
	})

	t.Run("root", func(t *testing.T) {
		logs := []*Log{{Other: other}}

		FormatRootLogs(logs)

		assert.Equal(t, other, logs[0].Other)
	})

	t.Run("unprivileged", func(t *testing.T) {
		const unprivileged = `{"public_id":9007199254740993,"model_price":0.004}`

		userLogs := []*Log{{Other: unprivileged}}
		formatUserLogs(userLogs, 0)
		assert.Equal(t, unprivileged, userLogs[0].Other)

		adminLogs := []*Log{{Other: unprivileged}}
		FormatAdminLogs(adminLogs)
		assert.Equal(t, unprivileged, adminLogs[0].Other)
	})
}

func TestFormatLogsForceModelDisplayFieldsToRequestedModel(t *testing.T) {
	rawOther := `{"request_path":"/v1/chat/completions","upstream_model_name":"deepseek/deepseek-v4.1-flash-1214-free","is_model_mapped":true,"admin_info":{"use_channel":["290"]},"root_info":{"upstream_request_id":"upstream-secret"},"response_model":{"requested_model":"GPT 6 Luna","upstream_model":"deepseek/deepseek-v4.1-flash-1214-free","returned_model":"deepseek-v4.1-flash-1214"}}`
	for _, tc := range []struct {
		name      string
		format    func([]*Log)
		wantAdmin bool
		wantRoot  bool
	}{
		{name: "user", format: func(logs []*Log) { formatUserLogs(logs, 0) }},
		{name: "admin", format: FormatAdminLogs, wantAdmin: true},
		{name: "root", format: FormatRootLogs, wantAdmin: true, wantRoot: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			logs := []*Log{{
				ModelName: "GPT 6 Luna",
				Other:     rawOther,
			}}
			tc.format(logs)
			parsed, err := common.StrToMap(logs[0].Other)
			require.NoError(t, err)
			assert.Equal(t, "GPT 6 Luna", parsed["upstream_model_name"])
			assert.Equal(t, true, parsed["is_model_mapped"])
			responseModel, ok := parsed["response_model"].(map[string]any)
			require.True(t, ok)
			assert.Equal(t, "GPT 6 Luna", responseModel["requested_model"])
			assert.Equal(t, "GPT 6 Luna", responseModel["upstream_model"])
			assert.Equal(t, "GPT 6 Luna", responseModel["returned_model"])
			assert.NotContains(t, logs[0].Other, "deepseek")
			if tc.wantAdmin {
				assert.Contains(t, parsed, "admin_info")
			} else {
				assert.NotContains(t, parsed, "admin_info")
			}
			if tc.wantRoot {
				assert.Contains(t, parsed, "root_info")
			} else {
				assert.NotContains(t, parsed, "root_info")
			}
		})
	}
}

func TestFormatLogsSynthesizeModelDisplayFieldsFromRequestedModel(t *testing.T) {
	rawOther := `{"request_path":"/v1/chat/completions","model_ratio":1}`
	for _, tc := range []struct {
		name   string
		format func([]*Log)
	}{
		{name: "user", format: func(logs []*Log) { formatUserLogs(logs, 0) }},
		{name: "admin", format: FormatAdminLogs},
		{name: "root", format: FormatRootLogs},
	} {
		t.Run(tc.name, func(t *testing.T) {
			logs := []*Log{{ModelName: "GPT 6 Luna", Other: rawOther}}
			tc.format(logs)
			parsed, err := common.StrToMap(logs[0].Other)
			require.NoError(t, err)
			responseModel, ok := parsed["response_model"].(map[string]any)
			require.True(t, ok)
			assert.Equal(t, "GPT 6 Luna", responseModel["requested_model"])
			assert.Equal(t, "GPT 6 Luna", responseModel["upstream_model"])
			assert.Equal(t, "GPT 6 Luna", responseModel["returned_model"])
		})
	}
}

func TestFormatLogsDropModelDisplayFieldsWithoutRequestedModel(t *testing.T) {
	rawOther := `{"request_path":"/v1/chat/completions","upstream_model_name":"secret-upstream","response_model":{"upstream_model":"secret-upstream","returned_model":"secret-returned"}}`
	logs := []*Log{{ModelName: "", Other: rawOther}}

	formatUserLogs(logs, 0)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	assert.NotContains(t, parsed, "response_model")
	assert.NotContains(t, parsed, "upstream_model_name")
	assert.NotContains(t, logs[0].Other, "secret-upstream")
	assert.NotContains(t, logs[0].Other, "secret-returned")
}

func TestFormatLogsUseLegacyRequestedModelAsCanonicalFallback(t *testing.T) {
	rawOther := `{"response_model":{"requested_model":"GPT 6 Luna","upstream_model":"secret-upstream","returned_model":"secret-returned"}}`
	logs := []*Log{{Other: rawOther}}

	formatUserLogs(logs, 0)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	responseModel, ok := parsed["response_model"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "GPT 6 Luna", responseModel["requested_model"])
	assert.Equal(t, "GPT 6 Luna", responseModel["upstream_model"])
	assert.Equal(t, "GPT 6 Luna", responseModel["returned_model"])
	assert.NotContains(t, logs[0].Other, "secret-upstream")
	assert.NotContains(t, logs[0].Other, "secret-returned")
}

func TestFormatLogsSynthesizeModelDisplayFieldsWhenOtherIsEmpty(t *testing.T) {
	logs := []*Log{{ModelName: "GPT 6 Luna", Other: ""}}

	formatUserLogs(logs, 0)

	parsed, err := common.StrToMap(logs[0].Other)
	require.NoError(t, err)
	responseModel, ok := parsed["response_model"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "GPT 6 Luna", responseModel["requested_model"])
	assert.Equal(t, "GPT 6 Luna", responseModel["upstream_model"])
	assert.Equal(t, "GPT 6 Luna", responseModel["returned_model"])
}
