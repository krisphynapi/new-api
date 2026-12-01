package operation_setting

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func withEpayProviders(t *testing.T, raw string) {
	t.Helper()
	prev := EpayProviders
	t.Cleanup(func() { EpayProviders = prev })
	require.NoError(t, UpdateEpayProvidersByJsonString(raw))
}

func TestUpdateEpayProvidersDropsIncomplete(t *testing.T) {
	withEpayProviders(t, `[
		{"id":"p1","name":"主用","address":"https://a.example.com/","pid":"1001","key":"k1","enabled":true},
		{"id":"","name":"缺 id","address":"https://b.example.com","pid":"1002","key":"k2","enabled":true},
		{"id":"p3","name":"缺密钥","address":"https://c.example.com","pid":"1003","key":"","enabled":true},
		{"id":"p4","address":"https://d.example.com","pid":"1004","key":"k4","enabled":false}
	]`)
	require.Len(t, EpayProviders, 2)

	assert.Equal(t, "p1", EpayProviders[0].Id)
	assert.Equal(t, "https://a.example.com", EpayProviders[0].Address, "地址尾部斜杠应被去掉")

	assert.Equal(t, "p4", EpayProviders[1].Id)
	assert.Equal(t, "p4", EpayProviders[1].Name, "名称为空时回退到 id")
	assert.False(t, EpayProviders[1].Enabled)
}

func TestEpayProviderLookup(t *testing.T) {
	withEpayProviders(t, `[
		{"id":"p1","name":"主用","address":"https://a.example.com","pid":"1001","key":"k1","enabled":true},
		{"id":"p2","name":"备用","address":"https://b.example.com","pid":"1002","key":"k2","enabled":false}
	]`)

	require.NotNil(t, GetEpayProvider("p1"))
	assert.Equal(t, "1001", GetEpayProvider("p1").Pid)
	assert.Nil(t, GetEpayProvider("nope"))
	assert.Nil(t, GetEpayProvider("  "))

	require.NotNil(t, GetEpayProviderByPid("1002"))
	assert.Equal(t, "p2", GetEpayProviderByPid("1002").Id)
	assert.Nil(t, GetEpayProviderByPid("9999"))

	enabled := EnabledEpayProviders()
	require.Len(t, enabled, 1)
	assert.Equal(t, "p1", enabled[0].Id)
	assert.True(t, HasEnabledEpayProvider())
}

func TestUpdateEpayProvidersEmptyClears(t *testing.T) {
	withEpayProviders(t, `[{"id":"p1","address":"https://a.example.com","pid":"1","key":"k","enabled":true}]`)
	require.Len(t, EpayProviders, 1)
	require.NoError(t, UpdateEpayProvidersByJsonString(""))
	assert.Empty(t, EpayProviders)
	assert.False(t, HasEnabledEpayProvider())
}
