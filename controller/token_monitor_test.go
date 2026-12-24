package controller

import (
	"net/http"
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAddTokenPersistsAndValidatesMonitorConfig(t *testing.T) {
	configureTokenAutoGroupsTest(t, "5", `["default","vip"]`)
	user := setupTokenAutoGroupsControllerTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.TokenMonitorState{}))

	request := baseAutoTokenRequest("monitor-create")
	request["monitor_config"] = map[string]any{
		"enabled":                     true,
		"billing_enabled":             true,
		"billing_window_n":            8,
		"billing_max_high":            2,
		"billing_threshold_usd":       2.5,
		"cache_enabled":               true,
		"cache_window_n":              6,
		"cache_max_low":               1,
		"cache_consecutive_low":       3,
		"cache_hit_threshold_percent": 35.5,
	}
	ctx, recorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodPost, "/api/token/", request, user.Id)
	AddToken(ctx)
	response := decodeAPIResponse(t, recorder)
	require.True(t, response.Success, response.Message)

	var token model.Token
	require.NoError(t, model.DB.Where("name = ?", "monitor-create").First(&token).Error)
	cfg := token.GetMonitorConfig()
	assert.True(t, cfg.Enabled)
	assert.Equal(t, 8, cfg.BillingWindowN)
	assert.Equal(t, 2, cfg.BillingMaxHigh)
	assert.Equal(t, 2.5, cfg.BillingThresholdUSD)
	assert.Equal(t, 6, cfg.CacheWindowN)
	assert.Equal(t, 1, cfg.CacheMaxLow)
	assert.Equal(t, 3, cfg.CacheConsecutiveLow)
	assert.Equal(t, 35.5, cfg.CacheHitThresholdPercent)

	invalid := baseAutoTokenRequest("monitor-invalid")
	invalidConfig := request["monitor_config"].(map[string]any)
	invalid["monitor_config"] = map[string]any{
		"enabled":                     true,
		"billing_enabled":             true,
		"billing_window_n":            5,
		"billing_max_high":            4,
		"billing_threshold_usd":       1.5,
		"cache_enabled":               true,
		"cache_window_n":              10,
		"cache_max_low":               4,
		"cache_consecutive_low":       1001,
		"cache_hit_threshold_percent": invalidConfig["cache_hit_threshold_percent"],
	}
	ctx, recorder = newTokenAutoGroupsAuthenticatedContext(t, http.MethodPost, "/api/token/", invalid, user.Id)
	AddToken(ctx)
	response = decodeAPIResponse(t, recorder)
	assert.False(t, response.Success)
	assert.Equal(t, "Consecutive low-hit requests must be between 0 and 1000", response.Message)
	var count int64
	require.NoError(t, model.DB.Model(&model.Token{}).Where("name = ?", "monitor-invalid").Count(&count).Error)
	assert.Zero(t, count)
}

func TestUpdateTokenTracksMonitorStartedAt(t *testing.T) {
	configureTokenAutoGroupsTest(t, "5", `["default","vip"]`)
	user := setupTokenAutoGroupsControllerTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.TokenMonitorState{}))

	createReq := baseAutoTokenRequest("monitor-start-track")
	createReq["group"] = "default"
	ctx, recorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodPost, "/api/token/", createReq, user.Id)
	AddToken(ctx)
	require.True(t, decodeAPIResponse(t, recorder).Success)

	var token model.Token
	require.NoError(t, model.DB.Where("name = ?", "monitor-start-track").First(&token).Error)
	assert.Zero(t, token.MonitorStartedAt, "new keys are created with monitoring off")
	assert.False(t, token.GetMonitorConfig().Enabled)
	assert.False(t, token.GetMonitorConfig().BillingEnabled)
	assert.False(t, token.GetMonitorConfig().CacheEnabled)
	assert.Equal(t, 65.0, token.GetMonitorConfig().CacheHitThresholdPercent)
	assert.Equal(t, 5, token.GetMonitorConfig().CacheConsecutiveLow)

	updateMonitor := func(name string, cfg map[string]any) {
		t.Helper()
		body := baseAutoTokenRequest(name)
		body["id"] = token.Id
		body["group"] = "default"
		body["monitor_config"] = cfg
		updateCtx, updateRecorder := newTokenAutoGroupsAuthenticatedContext(t, http.MethodPut, "/api/token/", body, user.Id)
		UpdateToken(updateCtx)
		assert.True(t, decodeAPIResponse(t, updateRecorder).Success)
		require.NoError(t, model.DB.First(&token, "id = ?", token.Id).Error)
	}

	// Enabling only billing monitoring starts the guardian clock.
	updateMonitor("monitor-start-track", map[string]any{
		"enabled":                     true,
		"billing_enabled":             true,
		"billing_window_n":            10,
		"billing_max_high":            4,
		"billing_threshold_usd":       1.5,
		"cache_enabled":               false,
		"cache_window_n":              10,
		"cache_max_low":               4,
		"cache_hit_threshold_percent": 50,
	})
	assert.Positive(t, token.MonitorStartedAt)
	assert.True(t, token.GetMonitorConfig().BillingEnabled)
	assert.False(t, token.GetMonitorConfig().CacheEnabled)

	// Editing an active rule restarts statistics but not the guarding duration.
	require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", token.Id).Update("monitor_started_at", 1000).Error)
	updateMonitor("monitor-start-track", map[string]any{
		"enabled":                     true,
		"billing_enabled":             true,
		"billing_window_n":            12,
		"billing_max_high":            3,
		"billing_threshold_usd":       2,
		"cache_enabled":               false,
		"cache_window_n":              10,
		"cache_max_low":               4,
		"cache_hit_threshold_percent": 50,
	})
	assert.Equal(t, int64(1000), token.MonitorStartedAt)

	// Turning both rules off stops the guardian clock.
	updateMonitor("monitor-start-track", map[string]any{
		"enabled":                     false,
		"billing_enabled":             false,
		"billing_window_n":            12,
		"billing_max_high":            3,
		"billing_threshold_usd":       2,
		"cache_enabled":               false,
		"cache_window_n":              10,
		"cache_max_low":               4,
		"cache_hit_threshold_percent": 50,
	})
	assert.Zero(t, token.MonitorStartedAt)
}
