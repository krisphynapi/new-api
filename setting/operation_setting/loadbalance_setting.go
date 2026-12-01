package operation_setting

import (
	"github.com/QuantumNous/new-api/setting/config"
)

// LoadBalanceSetting 渠道负载均衡的可调参数（智能路由策略使用）。
// 通过 GlobalConfig 注册，控制台保存后热生效。
// ByGroup 为按分组覆盖的策略表（分组名 -> 策略名），
// 未配置的分组回退到全局默认策略（当前为 weighted-random，保持原行为）。
type LoadBalanceSetting struct {
	ByGroup map[string]string `json:"by_group"`
	// SmartTopN 智能路由第一梯队大小：只在得分前 N 名内按分数加权随机，
	// 避免赢者通吃把流量集中到单一渠道。
	SmartTopN int `json:"smart_top_n"`
	// SmartExplorePercent 探索率（百分比）：以此概率忽略得分全量随机，
	// 保证无数据/新渠道能被采样。
	SmartExplorePercent int `json:"smart_explore_percent"`
	// SmartFailCooldownSeconds 失败冷却：渠道失败后在该秒数内得分大幅降权。
	SmartFailCooldownSeconds int `json:"smart_fail_cooldown_seconds"`
	// SmartMinSamples 置信门控：近期样本不足该数时，健康度向中性 0.5 收缩。
	SmartMinSamples int `json:"smart_min_samples"`
	// SmartLoadPenalty 负载惩罚系数 k：负载分 = 1/(1+k*活跃请求数)。
	SmartLoadPenalty float64 `json:"smart_load_penalty"`
	// SmartLatencyHalfLifeMinutes 延迟/成败计数的指数衰减半衰期（分钟）。
	SmartLatencyHalfLifeMinutes float64 `json:"smart_latency_half_life_minutes"`
}

const (
	defaultSmartTopN                = 12
	defaultSmartExplorePercent      = 5
	defaultSmartFailCooldownSeconds = 45
	defaultSmartMinSamples          = 10
	defaultSmartLoadPenalty         = 1.0
	defaultSmartHalfLifeMinutes     = 10
)

var loadBalanceSetting = LoadBalanceSetting{
	// 默认不启用 smart：现有分组名与默认配置不同，避免升级后无感改变线上路由。
	// 管理员可在「请求策略 -> Smart routing」里按分组显式开启。
	ByGroup:                     map[string]string{},
	SmartTopN:                   defaultSmartTopN,
	SmartExplorePercent:         defaultSmartExplorePercent,
	SmartFailCooldownSeconds:    defaultSmartFailCooldownSeconds,
	SmartMinSamples:             defaultSmartMinSamples,
	SmartLoadPenalty:            defaultSmartLoadPenalty,
	SmartLatencyHalfLifeMinutes: defaultSmartHalfLifeMinutes,
}

func init() {
	config.GlobalConfig.Register("loadbalance_setting", &loadBalanceSetting)
}

// Normalize 将越界参数收敛回默认值，保证运行时不会出现除零或极端权重。
func (s *LoadBalanceSetting) Normalize() {
	if s.ByGroup == nil {
		s.ByGroup = map[string]string{}
	}
	s.SmartTopN = clampSmartInt(s.SmartTopN, 1, 64, defaultSmartTopN)
	s.SmartExplorePercent = clampSmartInt(s.SmartExplorePercent, 0, 50, defaultSmartExplorePercent)
	s.SmartFailCooldownSeconds = clampSmartInt(s.SmartFailCooldownSeconds, 0, 600, defaultSmartFailCooldownSeconds)
	s.SmartMinSamples = clampSmartInt(s.SmartMinSamples, 1, 1000, defaultSmartMinSamples)
	if s.SmartLoadPenalty < 0 || s.SmartLoadPenalty > 100 {
		s.SmartLoadPenalty = defaultSmartLoadPenalty
	}
	if s.SmartLatencyHalfLifeMinutes < 0.5 || s.SmartLatencyHalfLifeMinutes > 1440 {
		s.SmartLatencyHalfLifeMinutes = defaultSmartHalfLifeMinutes
	}
}

// GetLoadBalanceSetting 返回归一化后的负载均衡设置快照。
// 归一化作用在副本上，避免每个请求都写全局配置造成并发读写竞争。
func GetLoadBalanceSetting() *LoadBalanceSetting {
	setting := loadBalanceSetting
	setting.Normalize()
	return &setting
}

func clampSmartInt(value, min, max, fallback int) int {
	if value < min || value > max {
		return fallback
	}
	return value
}
