package controller

import (
	"errors"
	"strings"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

var (
	errEpayNotConfigured       = errors.New("当前管理员未配置支付信息")
	errEpayProviderUnavailable = errors.New("该支付通道当前不可用")
)

// newEpayClientForProvider 按多账号配置构造易支付客户端。
func newEpayClientForProvider(p *operation_setting.EpayProvider) *epay.Client {
	if p == nil {
		return nil
	}
	if strings.TrimSpace(p.Address) == "" || strings.TrimSpace(p.Pid) == "" || strings.TrimSpace(p.Key) == "" {
		return nil
	}
	client, err := epay.NewClient(&epay.Config{
		PartnerID: p.Pid,
		Key:       p.Key,
	}, p.Address)
	if err != nil {
		return nil
	}
	return client
}

// resolveEpayClient 根据用户选择的账号 id 返回下单客户端。
// providerId 为空时使用全局旧的单账号配置，保证兼容。
func resolveEpayClient(providerId string) (*epay.Client, string, error) {
	providerId = strings.TrimSpace(providerId)
	if providerId == "" {
		client := GetEpayClient()
		if client == nil {
			return nil, "", errEpayNotConfigured
		}
		return client, "", nil
	}
	provider := operation_setting.GetEpayProvider(providerId)
	if provider == nil || !provider.Enabled {
		return nil, "", errEpayProviderUnavailable
	}
	client := newEpayClientForProvider(provider)
	if client == nil {
		return nil, "", errEpayProviderUnavailable
	}
	return client, provider.Id, nil
}

// epayCallbackClients 汇总回调验签可用的客户端，顺序为：
// 回调 pid 精确匹配 → 订单记录的账号 → 全局旧配置 → 其余启用账号兜底。
func epayCallbackClients(providerIdHint string, pid string) []*epay.Client {
	clients := make([]*epay.Client, 0, 4)
	seen := make(map[string]struct{}, 4)
	add := func(provider *operation_setting.EpayProvider) {
		if provider == nil || !provider.Enabled {
			return
		}
		if _, ok := seen[provider.Id]; ok {
			return
		}
		client := newEpayClientForProvider(provider)
		if client == nil {
			return
		}
		seen[provider.Id] = struct{}{}
		clients = append(clients, client)
	}

	add(operation_setting.GetEpayProviderByPid(pid))
	add(operation_setting.GetEpayProvider(providerIdHint))
	if client := GetEpayClient(); client != nil {
		clients = append(clients, client)
	}
	for _, provider := range operation_setting.EnabledEpayProviders() {
		p := provider
		add(&p)
	}
	return clients
}

// verifyEpayCallback 依次尝试各账号密钥验签，返回第一个通过的客户端。
func verifyEpayCallback(params map[string]string, providerIdHint string, pid string) (*epay.VerifyRes, *epay.Client) {
	for _, client := range epayCallbackClients(providerIdHint, pid) {
		info, err := client.Verify(params)
		if err == nil && info != nil && info.VerifyStatus {
			return info, client
		}
	}
	return nil, nil
}
