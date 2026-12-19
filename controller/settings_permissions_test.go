package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSettingsSectionAuthorization(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}))
	require.NoError(t, authz.Init(db))
	previousOptions := common.OptionMap
	common.OptionMap = map[string]string{
		"Notice": "site notice", "PasswordLoginEnabled": "true", "PayAddress": "https://payment.example.com", "payment_setting.amount_discount": "{}", "refund_setting.enabled": "true", "SiteKind": "root-kind", "qqbot.token": "bot-token-secret", "AccessTokenEncryptionSecret": "pat-encryption-secret", "future.setting": "root value", "console_setting.future": "unknown content", "SMTPToken": "email-secret", "ticket_setting.api_key": "bot-secret", "ResendApiKey": "resend-secret", "ModelRatio": "{}", "ServerAddress": "https://site.example.com",
	}
	t.Cleanup(func() { common.OptionMap = previousOptions })
	const adminID = 9007
	require.NoError(t, authz.SetUserPermissions(adminID, authz.PermissionsMap{authz.ResourceSettingsSite: {authz.ActionRead: true}}))
	request := func(method, key string, role int, scopes []string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set("id", adminID)
			c.Set("role", role)
			if scopes != nil {
				c.Set("access_token_id", 1)
				c.Set("access_token_scopes", scopes)
			}
		})
		engine.GET("/api/option/", middleware.RequireSettingsOptions(authz.ActionRead), GetOptions)
		engine.PUT("/api/option/", middleware.RequireSettingsOptions(authz.ActionWrite), UpdateOption)
		body := ""
		if method == http.MethodPut {
			raw, err := common.Marshal(OptionUpdateRequest{Key: key, Value: "changed"})
			require.NoError(t, err)
			body = string(raw)
		}
		engine.ServeHTTP(recorder, httptest.NewRequest(method, "/api/option/", strings.NewReader(body)))
		return recorder
	}
	t.Run("site reader sees only its section", func(t *testing.T) {
		response := request(http.MethodGet, "", common.RoleAdminUser, nil)
		require.Equal(t, http.StatusOK, response.Code)
		var payload struct {
			Data []model.Option `json:"data"`
		}
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &payload))
		keys := map[string]string{}
		for _, option := range payload.Data {
			keys[option.Key] = option.Value
		}
		assert.Equal(t, map[string]string{"Notice": "site notice", "ServerAddress": "https://site.example.com"}, keys)
		assert.Equal(t, http.StatusForbidden, request(http.MethodPut, "Notice", common.RoleAdminUser, nil).Code)
	})
	t.Run("all section grants retain sensitive root boundaries", func(t *testing.T) {
		permissions := authz.PermissionsMap{authz.ResourceOption: {authz.ActionRead: true, authz.ActionWrite: true, authz.ActionPricingWrite: true}}
		for _, permission := range authz.SettingsReadPermissions() {
			permissions[permission.Resource] = map[string]bool{authz.ActionRead: true, authz.ActionWrite: true}
		}
		require.NoError(t, authz.SetUserPermissions(adminID, permissions))
		for _, key := range []string{"PasswordLoginEnabled", "fetch_setting.allow_private_ip", "PayAddress", "payment_setting.amount_discount", "refund_setting.enabled", "refund_setting.ratio_basis_points", "StripeUnitPrice", "EpayProviders", "WaffoReturnUrl", "email_template.security_body", "SMTPServer", "WorkerUrl", "ServerAddress", "TaskPublicAddress", "TaskPluginEnabled", "future.setting", "console_setting.future", "SiteKind", "qqbot.token", "AccessTokenEncryptionSecret"} {
			assert.Equal(t, http.StatusForbidden, request(http.MethodPut, key, common.RoleAdminUser, nil).Code, key)
		}
		response := request(http.MethodGet, "", common.RoleAdminUser, nil)
		require.Equal(t, http.StatusOK, response.Code)
		for _, value := range []string{"PasswordLoginEnabled", "PayAddress", "payment_setting.amount_discount", "refund_setting.enabled", "SiteKind", "qqbot.token", "bot-token-secret", "pat-encryption-secret", "future.setting", "console_setting.future", "email-secret", "resend-secret", "bot-secret", "ResendKeyConfigured"} {
			assert.NotContains(t, response.Body.String(), value)
		}
		assert.Contains(t, response.Body.String(), "ticket_setting.api_key_configured")
	})
	t.Run("PAT scopes restrict each returned and written key", func(t *testing.T) {
		response := request(http.MethodGet, "", common.RoleAdminUser, []string{"settings_site:read"})
		require.Equal(t, http.StatusOK, response.Code)
		assert.Contains(t, response.Body.String(), "Notice")
		assert.NotContains(t, response.Body.String(), "ModelRatio")
		assert.NotContains(t, response.Body.String(), "CompletionRatioMeta")
		assert.NotContains(t, response.Body.String(), "ticket_setting.api_key_configured")
		assert.Equal(t, http.StatusForbidden, request(http.MethodGet, "", common.RoleAdminUser, []string{"option:read"}).Code)
		assert.Equal(t, http.StatusForbidden, request(http.MethodPut, "ModelRatio", common.RoleAdminUser, []string{"settings_site:write", "option:pricing_write"}).Code)
		assert.Equal(t, http.StatusForbidden, request(http.MethodPut, "grok.violation_deduction_enabled", common.RoleAdminUser, []string{"settings_models:write"}).Code)
		assert.Equal(t, http.StatusForbidden, request(http.MethodPut, "empty_output_refund_setting.enabled", common.RoleAdminUser, []string{"settings_models:write"}).Code)
	})
	t.Run("monitor settings need only model settings write", func(t *testing.T) {
		require.NoError(t, authz.SetUserPermissions(adminID, authz.PermissionsMap{authz.ResourceSettingsModels: {authz.ActionWrite: true}, authz.ResourceOption: {authz.ActionPricingWrite: false, authz.ActionComplianceWrite: false}}))
		for _, key := range []string{"model_monitor_config", "group_ratio_setting.monitor_excluded_groups"} {
			assert.Equal(t, http.StatusOK, request(http.MethodPut, key, common.RoleAdminUser, []string{"settings_models:write"}).Code, key)
		}
		assert.Equal(t, http.StatusForbidden, request(http.MethodPut, "grok.violation_deduction_enabled", common.RoleAdminUser, nil).Code)
	})
	t.Run("group save rejects a mixed section payload before storage", func(t *testing.T) {
		require.NoError(t, authz.SetUserPermissions(adminID, authz.PermissionsMap{authz.ResourceSettingsModels: {authz.ActionWrite: false}, authz.ResourceSettingsBilling: {authz.ActionWrite: true}, authz.ResourceOption: {authz.ActionPricingWrite: true}}))
		response := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(response)
		context.Set("id", adminID)
		context.Set("role", common.RoleAdminUser)
		context.Set("access_token_id", 1)
		context.Set("access_token_scopes", []string{"settings_billing:write", "option:pricing_write"})
		context.Request = httptest.NewRequest(http.MethodPut, "/api/option/groups", strings.NewReader(`{"values":{"GroupRatio":"{}","group_ratio_setting.monitor_excluded_groups":"[]"}}`))
		SaveGroupSettings(context)
		assert.Equal(t, http.StatusForbidden, response.Code)
	})
	t.Run("root session sees unknown values and can write", func(t *testing.T) {
		response := request(http.MethodGet, "", common.RoleRootUser, nil)
		require.Equal(t, http.StatusOK, response.Code)
		assert.Contains(t, response.Body.String(), "future.setting")
		assert.Contains(t, response.Body.String(), "PasswordLoginEnabled")
		assert.Contains(t, response.Body.String(), "PayAddress")
		assert.NotContains(t, response.Body.String(), "email-secret")
		assert.Equal(t, http.StatusOK, request(http.MethodPut, "future.setting", common.RoleRootUser, nil).Code)
		assert.Equal(t, "changed", common.OptionMap["future.setting"])
		assert.Equal(t, http.StatusOK, request(http.MethodPut, "Notice", common.RoleRootUser, nil).Code)
		assert.Equal(t, "changed", common.OptionMap["Notice"])
		scoped := request(http.MethodGet, "", common.RoleRootUser, []string{"settings_site:read"})
		assert.Contains(t, scoped.Body.String(), "Notice")
		assert.NotContains(t, scoped.Body.String(), "future.setting")
		assert.NotContains(t, scoped.Body.String(), "PayAddress")
	})
}

func TestDedicatedSettingsRouteAuthorization(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, authz.Init(db))
	const adminID = 9017
	grants := authz.PermissionsMap{authz.ResourceOption: {authz.ActionPricingWrite: true, authz.ActionComplianceWrite: true}}
	for _, permission := range authz.SettingsReadPermissions() {
		grants[permission.Resource] = map[string]bool{authz.ActionRead: true, authz.ActionWrite: true}
	}
	require.NoError(t, authz.SetUserPermissions(adminID, grants))
	for _, tc := range []struct {
		method, path string
		scopes       []string
		role, want   int
	}{
		{"GET", "/api/option/request_policy", []string{"settings_policy:read"}, common.RoleAdminUser, 200},
		{"PATCH", "/api/option/request_policy", []string{"settings_site:write"}, common.RoleAdminUser, 403},
		{"PUT", "/api/option/groups", []string{"settings_billing:write"}, common.RoleAdminUser, 403},
		{"PUT", "/api/option/groups", []string{"settings_billing:write", "option:pricing_write"}, common.RoleAdminUser, 200},
		{"GET", "/api/option/model_pricing", []string{"settings_billing:read"}, common.RoleAdminUser, 200},
		{"POST", "/api/ratio_sync/fetch", []string{"settings_billing:write", "option:pricing_write"}, common.RoleAdminUser, 200},
		{"POST", "/api/option/announcement-image", []string{"settings_content:write"}, common.RoleAdminUser, 200},
		{"GET", "/api/option/email-pool", []string{"settings_operations:read"}, common.RoleAdminUser, 403},
		{"PUT", "/api/option/passkey/domains", []string{"settings_auth:write"}, common.RoleAdminUser, 403},
		{"POST", "/api/custom-oauth-provider/", []string{"settings_auth:write"}, common.RoleAdminUser, 403},
		{"POST", "/api/option/payment_compliance", []string{"settings_billing:write", "option:compliance_write"}, common.RoleAdminUser, 403},
		{"GET", "/api/option/waffo-pancake/catalog", []string{"settings_billing:read"}, common.RoleAdminUser, 403},
		{"POST", "/api/option/waffo-pancake/save", []string{"settings_billing:write", "option:compliance_write"}, common.RoleAdminUser, 403},
		{"POST", "/api/option/waffo-pancake/save", []string{"settings_billing:write", "option:compliance_write"}, common.RoleAdminUser, 403},
		{"GET", "/api/option/email-pool", []string{"settings_operations:read"}, common.RoleRootUser, 200},
		{"PUT", "/api/option/passkey/domains", nil, common.RoleRootUser, 200},
	} {
		t.Run(tc.method+tc.path, func(t *testing.T) {
			engine := gin.New()
			engine.Use(func(c *gin.Context) {
				c.Set("id", adminID)
				c.Set("role", tc.role)
				if tc.scopes != nil {
					c.Set("access_token_id", 1)
					c.Set("access_token_scopes", tc.scopes)
				}
			})
			engine.Handle(tc.method, tc.path, middleware.RequireSettingsRoute(), func(c *gin.Context) { c.Status(http.StatusOK) })
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(tc.method, tc.path, nil))
			assert.Equal(t, tc.want, recorder.Code)
		})
	}
}

func TestSettingsScopedPATRequest(t *testing.T) {
	user, _ := setupAccessTokenAudit(t)
	originalOptions := common.OptionMap
	common.OptionMap = map[string]string{"Notice": "visible site notice", "ModelRatio": "{}", "payment_setting.amount_options": "[1]"}
	t.Cleanup(func() { common.OptionMap = originalOptions })
	require.NoError(t, authz.SetUserPermissions(user.Id, authz.PermissionsMap{authz.ResourceSettingsSite: {authz.ActionRead: true, authz.ActionWrite: true}, authz.ResourceSettingsBilling: {authz.ActionRead: true, authz.ActionWrite: true}, authz.ResourceSettingsModels: {authz.ActionRead: true, authz.ActionWrite: true}, authz.ResourceOption: {authz.ActionPricingWrite: true}}))
	engine := gin.New()
	engine.GET("/api/option/", middleware.UserAuth(), middleware.RequireSettingsOptions(authz.ActionRead), GetOptions)
	engine.PUT("/api/option/", middleware.UserAuth(), middleware.RequireSettingsOptions(authz.ActionWrite), UpdateOption)
	engine.GET("/api/model-monitor/config", middleware.UserAuth(), middleware.RequireSettingsRoute(), ModelMonitorConfig)
	engine.PUT("/api/option/groups", middleware.UserAuth(), middleware.RequireSettingsRoute(), SaveGroupSettings)
	reader, _ := createScopedAccessToken(t, user.Id, 0, "settings_site:read")
	response := accessTokenRequest(engine, "GET", "/api/option/", reader, "", "")
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	assert.Contains(t, response.Body.String(), "visible site notice")
	assert.NotContains(t, response.Body.String(), "ModelRatio")
	assert.NotContains(t, response.Body.String(), "payment_setting")
	writer, _ := createScopedAccessToken(t, user.Id, 0, "settings_site:write")
	assert.Equal(t, http.StatusForbidden, accessTokenRequest(engine, "PUT", "/api/option/", writer, "", `{"key":"ModelRatio","value":"{}"}`).Code)
	modelReader, _ := createScopedAccessToken(t, user.Id, 0, "settings_models:read")
	assert.Equal(t, http.StatusOK, accessTokenRequest(engine, "GET", "/api/model-monitor/config", modelReader, "", "").Code)
	assert.Equal(t, http.StatusForbidden, accessTokenRequest(engine, "GET", "/api/model-monitor/config", reader, "", "").Code)
	billingWriter, _ := createScopedAccessToken(t, user.Id, 0, "settings_billing:write", "option:pricing_write")
	assert.Equal(t, http.StatusForbidden, accessTokenRequest(engine, "PUT", "/api/option/groups", billingWriter, "", `{"values":{"GroupRatio":"{}","group_ratio_setting.monitor_excluded_groups":"[]"}}`).Code)
	legacyScope, _ := createScopedAccessToken(t, user.Id, 0, "option:read")
	assert.Equal(t, http.StatusForbidden, accessTokenRequest(engine, "GET", "/api/option/", legacyScope, "", "").Code)
}
