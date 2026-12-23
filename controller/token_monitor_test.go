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
	assert.Equal(t, 35.5, cfg.CacheHitThresholdPercent)

	invalid := baseAutoTokenRequest("monitor-invalid")
	invalidConfig := request["monitor_config"].(map[string]any)
	invalid["monitor_config"] = map[string]any{
		"enabled":                     true,
		"billing_enabled":             true,
		"billing_window_n":            5,
		"billing_max_high":            5,
		"billing_threshold_usd":       1.5,
		"cache_enabled":               true,
		"cache_window_n":              10,
		"cache_max_low":               4,
		"cache_hit_threshold_percent": invalidConfig["cache_hit_threshold_percent"],
	}
	ctx, recorder = newTokenAutoGroupsAuthenticatedContext(t, http.MethodPost, "/api/token/", invalid, user.Id)
	AddToken(ctx)
	response = decodeAPIResponse(t, recorder)
	assert.False(t, response.Success)
	var count int64
	require.NoError(t, model.DB.Model(&model.Token{}).Where("name = ?", "monitor-invalid").Count(&count).Error)
	assert.Zero(t, count)
}
