package operation_setting

import (
	"strings"

	"github.com/QuantumNous/new-api/setting/config"
)

// AutoSmartModelName 触发智能模型路由的请求模型名。
const AutoSmartModelName = "auto"

// AutoModelSetting auto 智能模型配置。
// 开启后，请求模型名为 auto 时不再走渠道静态映射，而是在候选池内按
// 渠道健康分动态选出真实模型并把请求改写为该模型。
// 计费固定按 auto 本身的倍率（BillingModelName 保持 auto），用户价格无感。
type AutoModelSetting struct {
	Enabled bool `json:"enabled"`
	// Pool 候选模型白名单。只放对话类模型；不在任何目标分组中的模型会被忽略。
	Pool []string `json:"pool"`
}

var autoModelSetting = AutoModelSetting{
	Enabled: true,
	// 默认池按本实例测试库真实存在的对话模型生成，避免照搬参考仓库的模型名
	// 后一个渠道都匹配不到。管理员可在控制台继续增删。
	Pool: []string{
		"claude-opus-4.8",
		"claude-sonnet-5",
		"claude-opus-5",
		"claude-sonnet-5.5",
		"gpt-5.6-sol",
		"gpt-6.1-sol",
		"grok-4.7",
		"deepseek-v4.1-flash",
		"glm-5.3",
		"glm-5.3-flash",
		"qwen3.8-max",
		"qwen4-max-preview",
		"minimax-m2.5",
	},
}

func init() {
	config.GlobalConfig.Register("auto_model_setting", &autoModelSetting)
}

// Normalize 去掉空项、auto 自身和重复项，避免候选池出现无效模型。
func (s *AutoModelSetting) Normalize() {
	pool := make([]string, 0, len(s.Pool))
	seen := make(map[string]bool, len(s.Pool))
	for _, model := range s.Pool {
		model = strings.TrimSpace(model)
		if model == "" || model == AutoSmartModelName || seen[model] {
			continue
		}
		seen[model] = true
		pool = append(pool, model)
	}
	s.Pool = pool
}

// GetAutoModelSetting 返回归一化后的 auto 智能模型配置快照。
// 归一化作用在副本上，避免每个请求都写全局配置造成并发读写竞争。
func GetAutoModelSetting() *AutoModelSetting {
	setting := autoModelSetting
	setting.Normalize()
	return &setting
}
