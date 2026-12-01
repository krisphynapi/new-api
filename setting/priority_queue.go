package setting

import (
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
)

// PriorityQueueOptionKey 并发/优先级（spec 191）。
//
// 这是「付费高优先级」的落地层：给不同分组设置不同的**在途并发额度**与
// **排队优先级**。额度满时高优先级分组优先获得空出来的槽位，低优先级分组
// 要么排队等待（可设超时），要么直接被拒绝（429 + Retry-After）。
//
// 存单个 option（整段 JSON），与 model_monitor_config 的做法一致：
// 解析结果按原始字符串缓存，配置没变就不重复 Unmarshal。
const PriorityQueueOptionKey = "priority_queue_setting"

var (
	errPriorityQueueNegative   = errors.New("并发数与排队超时不能为负数")
	errPriorityQueueEmptyGroup = errors.New("分组名不能为空")
)

// PriorityGroupRule 单个分组的并发与优先级规则。
type PriorityGroupRule struct {
	// Concurrency 该分组的在途请求上限，<=0 表示不限（只受全局上限约束）。
	Concurrency int `json:"concurrency"`
	// Priority 排队优先级，数值越大越优先拿到空出的槽位（默认 0）。
	Priority int `json:"priority"`
	// QueueTimeoutMs 该分组的排队等待上限（毫秒）。<=0 表示不排队，满了直接拒绝。
	QueueTimeoutMs int `json:"queue_timeout_ms"`
	// PassConcurrency 优先通行证用户在该分组的**预留并发**（spec 224）。
	// 通行证用户只受这个额度约束，不受分组并发与全站并发限制，
	// 因此免费用户把额度占满时，付费通行证用户依然能进（真正的「任何情况下优先」）。
	// <=0 时回退到分组的 Concurrency。
	PassConcurrency int `json:"pass_concurrency"`
}

// PriorityQueueSetting 全局配置。
type PriorityQueueSetting struct {
	// Enabled 总开关，默认关闭：关闭时中间件直接放行，行为与升级前完全一致。
	Enabled bool `json:"enabled"`
	// GlobalConcurrency 全站在途请求总上限，<=0 表示不限。
	GlobalConcurrency int `json:"global_concurrency"`
	// DefaultConcurrency 未单独配置的分组的在途上限，<=0 表示不限。
	DefaultConcurrency int `json:"default_concurrency"`
	// DefaultQueueTimeoutMs 未单独配置的分组的排队等待上限（毫秒）。
	DefaultQueueTimeoutMs int `json:"default_queue_timeout_ms"`
	// Groups 分组 → 规则。
	Groups map[string]PriorityGroupRule `json:"groups"`
}

// DefaultPriorityQueueSetting 默认全关，避免升级瞬间改变线上行为。
func DefaultPriorityQueueSetting() PriorityQueueSetting {
	return PriorityQueueSetting{
		Enabled:               false,
		GlobalConcurrency:     0,
		DefaultConcurrency:    0,
		DefaultQueueTimeoutMs: 0,
		Groups:                map[string]PriorityGroupRule{},
	}
}

// priorityQueueActive 快路径标记：中继热路径只需读这个原子量，
// 不必每个请求都去抢 option 读写锁。
var priorityQueueActive atomic.Bool

// PriorityQueueActive 配置是否真的会限制流量（热路径用）。
func PriorityQueueActive() bool {
	return priorityQueueActive.Load()
}

var (
	priorityQueueSettingCache   PriorityQueueSetting
	priorityQueueSettingRaw     string
	priorityQueueSettingInited  bool
	priorityQueueSettingRWMutex sync.RWMutex
)

// RefreshPriorityQueueActive 重新解析一次配置并同步快路径标记。
// 由配置保存接口与启动流程调用，保证热路径标记永远与配置一致。
func RefreshPriorityQueueActive() {
	GetPriorityQueueSetting()
}

// GetPriorityQueueSetting 返回当前生效的配置（按 option 原文缓存）。
func GetPriorityQueueSetting() PriorityQueueSetting {
	common.OptionMapRWMutex.RLock()
	raw := strings.TrimSpace(common.OptionMap[PriorityQueueOptionKey])
	common.OptionMapRWMutex.RUnlock()

	priorityQueueSettingRWMutex.RLock()
	if priorityQueueSettingInited && raw == priorityQueueSettingRaw {
		cached := priorityQueueSettingCache
		priorityQueueSettingRWMutex.RUnlock()
		priorityQueueActive.Store(cached.LimitsEnabled())
		return cached
	}
	priorityQueueSettingRWMutex.RUnlock()

	parsed := ParsePriorityQueueSetting(raw)

	priorityQueueSettingRWMutex.Lock()
	priorityQueueSettingCache = parsed
	priorityQueueSettingRaw = raw
	priorityQueueSettingInited = true
	priorityQueueSettingRWMutex.Unlock()
	priorityQueueActive.Store(parsed.LimitsEnabled())
	return parsed
}

// ParsePriorityQueueSetting 解析（空/非法时回退默认值）。
func ParsePriorityQueueSetting(raw string) PriorityQueueSetting {
	out := DefaultPriorityQueueSetting()
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return out
	}
	var parsed PriorityQueueSetting
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		common.SysError("failed to parse " + PriorityQueueOptionKey + ": " + err.Error())
		return out
	}
	out.Enabled = parsed.Enabled
	out.GlobalConcurrency = parsed.GlobalConcurrency
	out.DefaultConcurrency = parsed.DefaultConcurrency
	out.DefaultQueueTimeoutMs = parsed.DefaultQueueTimeoutMs
	if parsed.Groups != nil {
		out.Groups = parsed.Groups
	}
	return out
}

// ResolvePriorityRule 取某个分组的有效规则（未配置时用默认值）。
func (s PriorityQueueSetting) ResolvePriorityRule(group string) PriorityGroupRule {
	name := strings.TrimSpace(group)
	if rule, ok := s.Groups[name]; ok {
		if rule.Concurrency == 0 {
			rule.Concurrency = s.DefaultConcurrency
		}
		if rule.QueueTimeoutMs == 0 {
			rule.QueueTimeoutMs = s.DefaultQueueTimeoutMs
		}
		if rule.PassConcurrency <= 0 {
			rule.PassConcurrency = rule.Concurrency
		}
		return rule
	}
	return PriorityGroupRule{
		Concurrency:     s.DefaultConcurrency,
		Priority:        0,
		QueueTimeoutMs:  s.DefaultQueueTimeoutMs,
		PassConcurrency: s.DefaultConcurrency,
	}
}

// LimitsEnabled 配置是否真的会限制流量（关着或者全都不限时走快路径）。
func (s PriorityQueueSetting) LimitsEnabled() bool {
	if !s.Enabled {
		return false
	}
	if s.GlobalConcurrency > 0 {
		return true
	}
	if s.DefaultConcurrency > 0 {
		return true
	}
	for _, rule := range s.Groups {
		if rule.Concurrency > 0 || rule.PassConcurrency > 0 {
			return true
		}
	}
	return false
}

// CheckPriorityQueueJSON 校验并规范化配置 JSON，返回可入库的字符串。
func CheckPriorityQueueJSON(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		raw = "{}"
	}
	var parsed PriorityQueueSetting
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return "", err
	}
	if parsed.GlobalConcurrency < 0 || parsed.DefaultConcurrency < 0 {
		return "", errPriorityQueueNegative
	}
	if parsed.DefaultQueueTimeoutMs < 0 {
		return "", errPriorityQueueNegative
	}
	if parsed.Groups == nil {
		parsed.Groups = map[string]PriorityGroupRule{}
	}
	for name, rule := range parsed.Groups {
		trimmed := strings.TrimSpace(name)
		if trimmed == "" {
			return "", errPriorityQueueEmptyGroup
		}
		if trimmed != name {
			delete(parsed.Groups, name)
			parsed.Groups[trimmed] = rule
		}
		rule = parsed.Groups[trimmed]
		if rule.Concurrency < 0 || rule.QueueTimeoutMs < 0 || rule.PassConcurrency < 0 {
			return "", errPriorityQueueNegative
		}
		// 上限：并发 100000、排队 10 分钟、优先级 ±1000，避免误填打爆内存/请求。
		if rule.PassConcurrency > 100000 {
			rule.PassConcurrency = 100000
		}
		if rule.Concurrency > 100000 {
			rule.Concurrency = 100000
		}
		if rule.QueueTimeoutMs > 600000 {
			rule.QueueTimeoutMs = 600000
		}
		if rule.Priority > 1000 {
			rule.Priority = 1000
		}
		if rule.Priority < -1000 {
			rule.Priority = -1000
		}
		parsed.Groups[trimmed] = rule
	}
	encoded, err := json.Marshal(parsed)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// SortedPriorityGroups 返回稳定排序的分组名，供前端展示。
func (s PriorityQueueSetting) SortedPriorityGroups() []string {
	names := make([]string, 0, len(s.Groups))
	for name := range s.Groups {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}
