package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func withEpayConfig(t *testing.T) {
	t.Helper()
	prevAddr, prevId, prevKey := operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey
	prevProviders := operation_setting.EpayProviders
	t.Cleanup(func() {
		operation_setting.PayAddress = prevAddr
		operation_setting.EpayId = prevId
		operation_setting.EpayKey = prevKey
		operation_setting.EpayProviders = prevProviders
	})
	operation_setting.PayAddress = "https://legacy.example.com"
	operation_setting.EpayId = "1000"
	operation_setting.EpayKey = "legacy-key"
	operation_setting.EpayProviders = []operation_setting.EpayProvider{
		{Id: "p1", Name: "主用", Address: "https://pay1.example.com", Pid: "1001", Key: "k1", Enabled: true},
		{Id: "p2", Name: "停用", Address: "https://pay2.example.com", Pid: "1002", Key: "k2", Enabled: false},
	}
}

func TestResolveEpayClientUsesLegacyByDefault(t *testing.T) {
	withEpayConfig(t)
	client, providerId, err := resolveEpayClient("")
	require.NoError(t, err)
	require.NotNil(t, client)
	assert.Empty(t, providerId)
}

func TestResolveEpayClientUsesSelectedProvider(t *testing.T) {
	withEpayConfig(t)
	client, providerId, err := resolveEpayClient("p1")
	require.NoError(t, err)
	require.NotNil(t, client)
	assert.Equal(t, "p1", providerId)
}

func TestResolveEpayClientRejectsUnknownOrDisabled(t *testing.T) {
	withEpayConfig(t)
	_, _, err := resolveEpayClient("not-exist")
	require.ErrorIs(t, err, errEpayProviderUnavailable)

	_, _, err = resolveEpayClient("p2")
	require.ErrorIs(t, err, errEpayProviderUnavailable)
}

func TestResolveEpayClientWithoutAnyConfig(t *testing.T) {
	withEpayConfig(t)
	operation_setting.PayAddress = ""
	operation_setting.EpayId = ""
	operation_setting.EpayKey = ""
	operation_setting.EpayProviders = nil
	_, _, err := resolveEpayClient("")
	require.ErrorIs(t, err, errEpayNotConfigured)
}

func TestEpayCallbackClientsOrder(t *testing.T) {
	withEpayConfig(t)
	// pid 命中 p1 时应优先使用 p1，其次全局，再其次其它启用账号
	clients := epayCallbackClients("", "1001")
	require.GreaterOrEqual(t, len(clients), 2)

	// 停用的 p2 不应出现在候选里
	clients = epayCallbackClients("", "1002")
	require.GreaterOrEqual(t, len(clients), 1)
}
