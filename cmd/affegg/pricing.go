package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// usdPerMillion 将「美元/百万 tokens」换算为本系统 ModelRatio。
// 系统约定：ratio = USD/1M ÷ (8 × 500000 / 1000000)，即 1 ratio = $1.6/1M。
const ratioUnit = 8.0 * 500000 / 1000000

type priceSpec struct {
	Name   string
	Input  float64 // USD / 1M tokens，0 表示不设
	Output float64 // USD / 1M tokens，0 表示按输入价计（无输出计费）
	Image  float64 // USD / 张，>0 时写 ModelPrice
	Note   string
}

func ratioFor(usdPerMillion float64) float64 {
	v := usdPerMillion / ratioUnit
	return float64(int(v*1e6+0.5)) / 1e6
}

func completionFor(in, out float64) float64 {
	if in <= 0 || out <= 0 {
		return 0
	}
	return float64(int(out/in*1e4+0.5)) / 1e4
}

func runPricing(apply bool) {
	model.InitDB()
	common.RedisEnabled = false

	specs := []priceSpec{
		// OpenAI
		{Name: "gpt-5.5", Input: 5, Output: 30, Note: "OpenAI 官方标准价"},
		{Name: "gpt-5.6-luna", Input: 0.2, Output: 1.2, Note: "OpenAI 官方标准价"},
		{Name: "gpt-5.6-sol", Input: 4, Output: 20, Note: "OpenAI 官方标准价"},
		{Name: "gpt-5.6-terra", Input: 2, Output: 12, Note: "OpenAI 官方标准价"},
		{Name: "gpt-6.1-sol", Input: 2, Output: 10, Note: "OpenAI 官方标准价"},
		{Name: "gpt-6-astra", Input: 10, Output: 50, Note: "OpenAI 官方标准价"},
		{Name: "gpt-image-1.5", Image: 0.034, Note: "OpenAI 官方 1024x1024 中等质量单图价"},
		{Name: "gpt-image-2", Image: 0.21072, Note: "OpenAI 官方 1024x1024 高质量单图价"},
		{Name: "gpt-image-2.5", Image: 0.21072, Note: "OpenAI 官方 1024x1024 高质量单图价"},
		{Name: "gpt-image-2.5-flare", Image: 0.21072, Note: "OpenAI 官方 1024x1024 高质量单图价"},
		{Name: "gpt-image-2.5-sunburst", Image: 0.21072, Note: "OpenAI 官方 1024x1024 高质量单图价"},
		// Gemini
		{Name: "gemini-2.5-flash-lite", Input: 0.1, Output: 0.4, Note: "Google 官方标准价"},
		{Name: "gemini-3.1-flash-lite", Input: 0.25, Output: 1.5, Note: "Google 官方标准价"},
		{Name: "gemini-3.1-pro", Input: 2, Output: 12, Note: "Google 官方标准价（≤200K）"},
		{Name: "gemini-3.5-flash", Input: 1.5, Output: 9, Note: "Google 官方标准价"},
		{Name: "gemini-3.5-flash-lite", Input: 0.3, Output: 2.5, Note: "Google 官方标准价"},
		{Name: "gemini-3.6-flash", Input: 0.75, Output: 3.75, Note: "Google 官方推广价（至 2026-12-31）"},
		{Name: "gemini-3.7-flash", Input: 0.75, Output: 3.75, Note: "Google 官方推广价（至 2026-12-31）"},
		{Name: "gemini-3.8-flash", Input: 0.75, Output: 3.75, Note: "Google 官方推广价（至 2026-12-31）"},
		{Name: "gemini-3-flash", Input: 0.5, Output: 3, Note: "Google 官方标准价"},
		{Name: "gemini-4-argon", Input: 2, Output: 10, Note: "Google 官方标准价（至 2026-11-30）"},
		// Anthropic
		{Name: "claude-haiku-5-5", Input: 0.1, Output: 0.5, Note: "Anthropic 官方标准价（≤100K）"},
		{Name: "claude-sonnet-4-6", Input: 3, Output: 15, Note: "Anthropic 官方标准价"},
		{Name: "claude-sonnet-5", Input: 2, Output: 10, Note: "Anthropic 官方标准价"},
		{Name: "claude-sonnet-5-5", Input: 2, Output: 10, Note: "Anthropic 官方标准价"},
		{Name: "claude-opus-4-6-thinking", Input: 5, Output: 25, Note: "Anthropic 官方标准价（思考令牌计入输出）"},
		// xAI
		{Name: "grok-4.20-multi-agent-0309", Input: 1.25, Output: 2.5, Note: "xAI 官方标准价（<200K）"},
		{Name: "grok-4.20-0309-reasoning", Input: 1.25, Output: 2.5, Note: "xAI 官方标准价（<200K）"},
		{Name: "grok-4.20-0309-non-reasoning", Input: 1.25, Output: 2.5, Note: "xAI 官方标准价（<200K）"},
		{Name: "grok-4.3", Input: 1.25, Output: 2.5, Note: "xAI 官方标准价（<200K）"},
		{Name: "grok-4.5", Input: 2, Output: 6, Note: "xAI 官方标准价（<200K）"},
		{Name: "grok-4.6", Input: 2, Output: 6, Note: "xAI 官方标准价（<200K）"},
		{Name: "grok-4.7", Input: 2, Output: 6, Note: "xAI 官方标准价（<200K）"},
		{Name: "grok-build-0.1", Input: 1, Output: 2, Note: "xAI 官方标准价（<200K）"},
		// DeepSeek（官方美元价）
		{Name: "deepseek-flash", Input: 0.225, Output: 0.9, Note: "DeepSeek 官方 V4.1-Flash 峰谷中间价"},
		{Name: "deepseek-v4.1-flash", Input: 0.225, Output: 0.9, Note: "DeepSeek 官方 V4.1-Flash 峰谷中间价"},
		{Name: "DeepSeek-V4.1-Flash", Input: 0.225, Output: 0.9, Note: "DeepSeek 官方 V4.1-Flash 峰谷中间价"},
		{Name: "deepseek-v4-flash", Input: 0.225, Output: 0.9, Note: "旧名由 V4.1-Flash 服务，按 Flash 中间价"},
		{Name: "deepseek-v4-flash-0731", Input: 0.225, Output: 0.9, Note: "旧名由 V4.1-Flash 服务，按 Flash 中间价"},
		{Name: "deepseek-v4-flash-vision", Input: 0.225, Output: 0.9, Note: "V4-Flash-Vision，按 Flash 中间价"},
		{Name: "deepseek-v4-pro", Input: 0.99, Output: 2.97, Note: "DeepSeek 官方 V4-Pro 峰谷中间价"},
		{Name: "deepseek-v4-pro-0813", Input: 0.99, Output: 2.97, Note: "DeepSeek 官方 V4-Pro 峰谷中间价"},
		{Name: "workbuddy:deepseek-v4.1-flash", Input: 0.225, Output: 0.9, Note: "DeepSeek V4.1-Flash 渠道别名"},
		{Name: "workbuddy(unlimited):deepseek-v4.1-flash", Input: 0.225, Output: 0.9, Note: "DeepSeek V4.1-Flash 渠道别名"},
		// 智谱（官方人民币价，按 7.3 折算）
		{Name: "glm-4.5", Input: 0.6, Output: 2.2, Note: "智谱官方 $0.6/$2.2"},
		{Name: "glm-4.5-air", Input: 0.2, Output: 1.1, Note: "智谱官方 $0.2/$1.1"},
		{Name: "glm-4.6", Input: 0.6, Output: 2.2, Note: "智谱官方 $0.6/$2.2"},
		{Name: "glm-4.7", Input: 0.6, Output: 2.2, Note: "智谱官方 $0.6/$2.2"},
		{Name: "glm-5", Input: 1, Output: 3.2, Note: "智谱官方 $1/$3.2"},
		{Name: "glm-5.2", Input: 1.4, Output: 4.4, Note: "智谱官方 $1.4/$4.4"},
		{Name: "glm-5.3", Input: 1.4, Output: 4.4, Note: "智谱官方 $1.4/$4.4"},
		{Name: "glm-5.3-flash", Input: 0.15, Output: 0.5, Note: "智谱官方 $0.15/$0.5"},
		{Name: "glm-5.3-flashx", Input: 0.37, Output: 1.25, Note: "智谱官方 $0.37/$1.25"},
		// Kimi
		{Name: "kimi-k3", Input: 20.0 / 7.3, Output: 100.0 / 7.3, Note: "月之暗面官方 ¥20/¥100"},
		{Name: "kimi-k2.7-code", Input: 6.5 / 7.3, Output: 27.0 / 7.3, Note: "月之暗面官方 ¥6.5/¥27"},
		{Name: "kimi-k2.8-preview", Input: 6.5 / 7.3, Output: 27.0 / 7.3, Note: "腾讯 TokenHub ¥6.5/¥27"},
		// 豆包
		{Name: "doubao-seed-2.1-pro", Input: 6.0 / 7.3, Output: 30.0 / 7.3, Note: "火山方舟官方 ¥6/¥30"},
		{Name: "doubao-seed-2-1-pro", Input: 6.0 / 7.3, Output: 30.0 / 7.3, Note: "火山方舟官方 ¥6/¥30"},
		{Name: "doubao-seed-2.1-lite", Input: 3.0 / 7.3, Output: 15.0 / 7.3, Note: "火山方舟 2.1 Turbo 档（Lite 按 Turbo 半价档）"},
		{Name: "doubao-seed-2-1-lite", Input: 3.0 / 7.3, Output: 15.0 / 7.3, Note: "火山方舟 2.1 Turbo 档"},
		{Name: "doubao-seed-2.0-mini", Input: 0.2 / 7.3, Output: 2.0 / 7.3, Note: "火山方舟官方 ¥0.2/¥2（≤32K）"},
		{Name: "doubao-seed-2-0-mini", Input: 0.2 / 7.3, Output: 2.0 / 7.3, Note: "火山方舟官方 ¥0.2/¥2（≤32K）"},
		// Qwen（百炼人民币价）
		{Name: "qwen3.7-flash", Input: 0.2 / 7.3, Output: 0.8 / 7.3, Note: "阿里云百炼 ¥0.2/¥0.8（≤32K）"},
		{Name: "qwen3.8-flash-next", Input: 0.8 / 7.3, Output: 2.7 / 7.3, Note: "阿里云百炼 Qwen3.8-Flash ¥0.8/¥2.7"},
		{Name: "Qwen3.8-Flash-Next", Input: 0.8 / 7.3, Output: 2.7 / 7.3, Note: "阿里云百炼 Qwen3.8-Flash ¥0.8/¥2.7"},
		{Name: "qwen3.8-27b", Input: 0.05 / 7.3 * 1000 / 1000, Output: 0.05 / 7.3, Note: "百炼训练价口径折算，仅占位"},
		// MiniMax
		{Name: "minimax-m3", Input: 2.1 / 7.3, Output: 8.4 / 7.3, Note: "MiniMax 官方折后 ¥2.1/¥8.4（≤512K）"},
		{Name: "MiniMax-M3", Input: 2.1 / 7.3, Output: 8.4 / 7.3, Note: "MiniMax 官方折后 ¥2.1/¥8.4（≤512K）"},
		{Name: "minimax-m2.7", Input: 2.1 / 7.3, Output: 8.4 / 7.3, Note: "MiniMax 官方 ¥2.1/¥8.4"},
		{Name: "MiniMax-M2.7", Input: 2.1 / 7.3, Output: 8.4 / 7.3, Note: "MiniMax 官方 ¥2.1/¥8.4"},
		// 混元
		{Name: "hy3", Input: 1.0 / 7.3, Output: 4.0 / 7.3, Note: "腾讯 TokenHub ¥1/¥4"},
		{Name: "workbuddy:hy3", Input: 1.0 / 7.3, Output: 4.0 / 7.3, Note: "腾讯 TokenHub ¥1/¥4"},
		{Name: "workbuddy(unlimited):hy3", Input: 1.0 / 7.3, Output: 4.0 / 7.3, Note: "腾讯 TokenHub ¥1/¥4"},
		{Name: "hy4-preview", Input: 6.0 / 7.3, Output: 18.0 / 7.3, Note: "腾讯 TokenHub ¥6/¥18"},
		{Name: "workbuddy:hy4-preview", Input: 6.0 / 7.3, Output: 18.0 / 7.3, Note: "腾讯 TokenHub ¥6/¥18"},
		{Name: "workbuddy(unlimited):hy4-preview", Input: 6.0 / 7.3, Output: 18.0 / 7.3, Note: "腾讯 TokenHub ¥6/¥18"},
		// 其他官方
		{Name: "step-5-preview", Input: 7.0 / 7.3, Output: 20.0 / 7.3, Note: "阶跃星辰官方 ¥7/¥20"},
		{Name: "mimo-v2.6-flash", Input: 1.0 / 7.3, Output: 2.0 / 7.3, Note: "小米 MiMo 官方 ¥1/¥2"},
		{Name: "MiMo-V2.6-Flash", Input: 1.0 / 7.3, Output: 2.0 / 7.3, Note: "小米 MiMo 官方 ¥1/¥2"},
		{Name: "Ling-3.1-flash", Input: 0.075, Output: 0.225, Note: "百灵官方限时 2.5 折"},
		{Name: "ling-3.0-flash-sante", Input: 0.075, Output: 0.225, Note: "百灵同架构 flash 档"},
		{Name: "nemotron-3-ultra", Input: 0.5, Output: 2.2, Note: "NVIDIA Nemotron 3 Ultra 官方上线价"},
		{Name: "nemotron-3-super", Input: 0.15, Output: 0.65, Note: "NVIDIA Nemotron 3 Super 供应商价"},
		{Name: "bge-m3", Input: 0.01, Output: 0, Note: "BAAI bge-m3 官方 $0.01/1M（仅输入）"},
		{Name: "bge-large-en-v1.5", Input: 0.01, Output: 0, Note: "BAAI 嵌入模型占位官方价"},
		{Name: "bge-large-zh-v1.5", Input: 0.01, Output: 0, Note: "BAAI 嵌入模型占位官方价"},
		{Name: "bge-reranker-v2-m3", Input: 0.01, Output: 0, Note: "BAAI 重排序模型占位官方价"},
		// Agnes（Flash 系列官方现价 $0，按 list price 计价以避免免费白刷）
		{Name: "agnes-2.0-flash", Input: 0.05, Output: 0.15, Note: "Agnes 官方 list price"},
		{Name: "agnes-2.5-flash", Input: 0.05, Output: 0.15, Note: "Agnes 官方 list price"},
		{Name: "agnes-2.5-pro", Input: 0.45, Output: 0.9, Note: "Agnes 官方 list price"},
		{Name: "agnes-2.5-pro-alpha", Input: 0.45, Output: 0.9, Note: "Agnes 官方 list price"},
		{Name: "agnes-2.5-pro-beta", Input: 0.45, Output: 0.9, Note: "Agnes 官方 list price"},
		{Name: "agnes-3.0-flash", Input: 0.05, Output: 0.15, Note: "Agnes 官方 list price"},
		{Name: "agnes-3.0-flash-max", Input: 0.05, Output: 0.15, Note: "Agnes 官方 list price"},
		{Name: "agnes-3.0-pro", Input: 0.45, Output: 0.9, Note: "Agnes 官方 list price"},
	}

	type out struct {
		Name  string  `json:"model_name"`
		Ratio float64 `json:"ratio,omitempty"`
		Comp  float64 `json:"completion,omitempty"`
		Price float64 `json:"price,omitempty"`
		Note  string  `json:"note"`
	}
	var results []out
	for _, s := range specs {
		o := out{Name: s.Name, Note: s.Note}
		if s.Image > 0 {
			o.Price = s.Image
		} else {
			o.Ratio = ratioFor(s.Input)
			o.Comp = completionFor(s.Input, s.Output)
		}
		results = append(results, o)
	}
	sort.Slice(results, func(i, j int) bool { return results[i].Name < results[j].Name })
	emptyVersion := model.ModelPricingVersion(model.PricingValues{})
	versions := map[string]string{}
	if snap, err := model.GetModelPricingSnapshot(nil); err == nil && snap != nil {
		for _, e := range snap.Entries {
			versions[e.ModelName] = e.Version
		}
	}
	expected := func(name string) string {
		if v, ok := versions[name]; ok && v != "" {
			return v
		}
		return emptyVersion
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", " ")
	if !apply {
		_ = enc.Encode(results)
		fmt.Println("dry-run only")
		return
	}
	var changes []model.ModelPricingChange
	for _, o := range results {
		if o.Price > 0 {
			changes = append(changes, model.ModelPricingChange{
				ModelName:       o.Name,
				ExpectedVersion: expected(o.Name),
				Pricing:         model.PricingValues{"ModelPrice": o.Price},
			})
			continue
		}
		pricing := model.PricingValues{"ModelRatio": o.Ratio}
		if o.Comp > 0 {
			pricing["CompletionRatio"] = o.Comp
		}
		changes = append(changes, model.ModelPricingChange{
			ModelName:       o.Name,
			ExpectedVersion: expected(o.Name),
			Pricing:         pricing,
		})
	}
	pricingChanges(changes)
}
