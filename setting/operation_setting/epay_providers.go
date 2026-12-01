package operation_setting

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// EpayProvider 一个易支付（或兼容易支付协议）账号。
// PayMethods 里的条目通过 provider 字段引用这里的 id；留空则使用全局旧的
// PayAddress/EpayId/EpayKey 配置，保证向后兼容。
type EpayProvider struct {
	Id      string `json:"id"`
	Name    string `json:"name"`
	Address string `json:"address"`
	Pid     string `json:"pid"`
	Key     string `json:"key"`
	Enabled bool   `json:"enabled"`
}

// EpayProviders 多账号列表（管理端维护，不下发给普通用户）。
var EpayProviders = []EpayProvider{}

// UpdateEpayProvidersByJsonString 从 JSON 覆盖多账号列表，自动清理不完整条目。
func UpdateEpayProvidersByJsonString(jsonString string) error {
	providers := make([]EpayProvider, 0)
	if strings.TrimSpace(jsonString) != "" {
		if err := common.Unmarshal([]byte(jsonString), &providers); err != nil {
			return err
		}
	}
	cleaned := make([]EpayProvider, 0, len(providers))
	seen := make(map[string]struct{}, len(providers))
	for _, p := range providers {
		p.Id = strings.TrimSpace(p.Id)
		p.Name = strings.TrimSpace(p.Name)
		p.Address = strings.TrimRight(strings.TrimSpace(p.Address), "/")
		p.Pid = strings.TrimSpace(p.Pid)
		p.Key = strings.TrimSpace(p.Key)
		if p.Id == "" || p.Address == "" || p.Pid == "" || p.Key == "" {
			continue
		}
		if _, dup := seen[p.Id]; dup {
			continue
		}
		seen[p.Id] = struct{}{}
		if p.Name == "" {
			p.Name = p.Id
		}
		cleaned = append(cleaned, p)
	}
	EpayProviders = cleaned
	return nil
}

// EpayProviders2JsonString 序列化多账号列表。
func EpayProviders2JsonString() string {
	jsonBytes, err := common.Marshal(EpayProviders)
	if err != nil {
		return "[]"
	}
	return string(jsonBytes)
}

// GetEpayProvider 按 id 查找账号。
func GetEpayProvider(id string) *EpayProvider {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil
	}
	for i := range EpayProviders {
		if EpayProviders[i].Id == id {
			return &EpayProviders[i]
		}
	}
	return nil
}

// GetEpayProviderByPid 按易支付商户号查找账号（用于回调时选择验签密钥）。
func GetEpayProviderByPid(pid string) *EpayProvider {
	pid = strings.TrimSpace(pid)
	if pid == "" {
		return nil
	}
	for i := range EpayProviders {
		if EpayProviders[i].Pid == pid {
			return &EpayProviders[i]
		}
	}
	return nil
}

// EnabledEpayProviders 返回启用中的账号。
func EnabledEpayProviders() []EpayProvider {
	out := make([]EpayProvider, 0, len(EpayProviders))
	for _, p := range EpayProviders {
		if p.Enabled {
			out = append(out, p)
		}
	}
	return out
}

// HasEnabledEpayProvider 是否存在启用中的多账号配置。
func HasEnabledEpayProvider() bool {
	for _, p := range EpayProviders {
		if p.Enabled {
			return true
		}
	}
	return false
}
