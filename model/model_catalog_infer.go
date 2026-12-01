package model

import "strings"

// 模型目录推断规则。
//
// 这套规则原先只存在于离线脚本 cmd/affegg/modeltags.go 里，需要手工跑一次
// CLI 才会写库。现在抽成 model 包内的纯函数，供运行时自动补全与 CLI 共用，
// 避免两处规则漂移。
//
// 推断依据是模型命名规则与厂商公开规格，只做补全、不覆盖已有配置。

func has(set map[string]struct{}, k string) bool {
	_, ok := set[k]
	return ok
}

func setHas(set map[string]struct{}, k string) bool {
	_, ok := set[k]
	return ok
}

func hasAny(lower string, subs ...string) bool {
	for _, s := range subs {
		if strings.Contains(lower, s) {
			return true
		}
	}
	return false
}

// BuildModelTags 根据模型名推断标签集合（稳定顺序）。
func BuildModelTags(name string) []string {
	lower := strings.ToLower(name)
	set := map[string]struct{}{}
	add := func(t ...string) {
		for _, x := range t {
			set[x] = struct{}{}
		}
	}

	// ---- 上下文窗口 ----
	switch {
	case hasAny(lower, "gemini"):
		add("ctx:1M")
	case hasAny(lower, "gpt-5.6", "gpt-6", "gpt-5.5", "gpt-5.4", "gpt-5.2", "gpt-5.3"):
		add("ctx:400K")
	case hasAny(lower, "grok-4"):
		add("ctx:500K")
	case hasAny(lower, "kimi-k3"):
		add("ctx:1M")
	case hasAny(lower, "kimi-k2"):
		add("ctx:256K")
	case hasAny(lower, "deepseek-v4", "deepseek-flash"):
		add("ctx:1M")
	case hasAny(lower, "glm-5", "glm-4.7", "glm-4.6", "glm-5.3", "glm-5.2"):
		add("ctx:200K")
	case hasAny(lower, "claude-sonnet-5", "claude-opus", "claude-haiku-5", "claude-sonnet-4-6", "claude-fable"):
		add("ctx:1M")
	case hasAny(lower, "claude-sonnet-4-5", "claude-3"):
		add("ctx:200K")
	case hasAny(lower, "qwen3.8", "qwen3.7", "qwen3.6"):
		add("ctx:1M")
	case hasAny(lower, "minimax-m3"):
		add("ctx:1M")
	case hasAny(lower, "minimax-m2"):
		add("ctx:200K")
	case hasAny(lower, "doubao-seed-2"):
		add("ctx:256K")
	case hasAny(lower, "nemotron-3"):
		add("ctx:1M")
	case hasAny(lower, "ling-3", "step-5", "mimo-v2.6", "hy4", "hy3"):
		add("ctx:1M")
	case hasAny(lower, "llama-3.2", "gpt-oss", "bge", "kokoro"):
		add("ctx:128K")
	case hasAny(lower, "agnes"):
		add("ctx:512K")
	}

	// ---- 输入模态 ----
	if hasAny(lower, "gemini", "gpt-5", "gpt-6", "gpt-4o", "claude", "glm-5.3", "qwen3.8", "qwen3.7",
		"kimi-k3", "kimi-k2.7", "kimi-k2.8", "grok-4", "doubao-seed-2", "mimo", "minimax-m3",
		"ling-3", "step-5", "nemotron-3.5-super-vl", "deepseek-v4-flash-vision", "deepseek-v4.1-flash",
		"minicpm-v", "internvl", "llama-3.2-11b-vision") {
		add("vision")
	}
	if hasAny(lower, "omni", "realtime", "audio", "tts", "speech", "voice", "kokoro") {
		add("audio")
	}
	if hasAny(lower, "tts", "speech", "doubao-tts", "kokoro") {
		add("speech")
	}

	// ---- 能力特征 ----
	if hasAny(lower, "gpt-5", "gpt-6", "o1", "o3", "o4", "deepseek-v4", "deepseek-r1",
		"glm-5", "glm-z1", "kimi-k3", "kimi-k2", "qwen3", "minimax-m3", "minimax-m2",
		"grok-4", "claude", "step-5", "mimo", "hy3", "hy4", "gemini-2.5", "gemini-3",
		"thinking", "reasoning", "doubao-seed-2") {
		add("reasoning")
	}
	if hasAny(lower, "codex", "claude-code", "composer", "code", "-coder") {
		add("coding")
	}
	if hasAny(lower, "image", "seedream", "flux", "dall-e", "imagen", "mj_", "midjourney",
		"gpt-image", "seedream", "agnes-image") {
		add("image-gen")
	}
	if hasAny(lower, "seedance", "veo", "sora", "kling", "vidu", "video") {
		add("video-gen")
	}
	if hasAny(lower, "embedding", "bge", "embed") {
		add("embedding")
	}
	if hasAny(lower, "rerank") {
		add("rerank")
	}
	if hasAny(lower, "mt-7b", "hunyuan-mt", "翻译") {
		add("translation")
	}

	// ---- 工具调用 / 函数调用（实测：全部现代对话模型 200；图像/语音/向量类无 chat 端点不支持）----
	if setHas(set, "chat") || true { // 对话模型默认支持；下面排除非对话
		isChat := true
		for _, excl := range []string{"image-gen", "video-gen", "embedding", "rerank", "speech"} {
			if has(set, excl) {
				isChat = false
				break
			}
		}
		_ = isChat
	}
	if !has(set, "image-gen") && !has(set, "video-gen") && !has(set, "embedding") &&
		!has(set, "rerank") && !has(set, "speech") {
		add("tools", "stream", "chat-api")
		// JSON 结构化输出：主流厂商均支持
		add("json-output")
		// 多语言：全系列通用
		if hasAny(lower, "hunyuan-mt") {
			add("translation")
		} else {
			add("multilingual")
		}
		// 思维链 / 可调推理档位
		if has(set, "reasoning") {
			add("thinking")
		}
		// 系统提示 / 多轮对话是 chat 基础能力
		add("system-prompt")
		// agent 长任务
		if has(set, "reasoning") && has(set, "tools") {
			add("agent")
		}
		// 缓存：厂商支持 prompt cache
		if hasAny(lower, "deepseek", "glm", "kimi", "qwen", "gemini", "claude",
			"gpt", "minimax", "doubao", "grok", "mimo", "hy3", "hy4") {
			add("prompt-cache")
		}
		// 联网搜索（部分厂商内置）
		if hasAny(lower, "gemini", "grok", "gpt-5", "gpt-6", "gpt-4o", "qwen3.8", "qwen3.7",
			"deepseek-v4.1", "kimi-k3", "kimi-k2.8") {
			add("web-search")
		}
		// 代码解释器 / 执行
		if hasAny(lower, "gpt-5", "gpt-6", "grok-4", "claude", "gemini-3", "gemini-4") {
			add("code-interpreter")
		}
	}

	// ---- 特例补全 ----
	switch {
	case hasAny(lower, "deepseek-flash", "global:deepseek", "workbuddy:deepseek"):
		add("ctx:1M", "vision", "reasoning", "tools", "stream", "chat-api", "json-output", "multilingual", "system-prompt", "thinking", "agent", "prompt-cache", "web-search", "开源权重")
	case hasAny(lower, "hy4", "global:hy3"):
		add("ctx:1M", "vision", "reasoning", "tools", "stream", "chat-api", "json-output", "multilingual", "system-prompt", "thinking", "agent", "prompt-cache", "开源权重")
	case hasAny(lower, "grok-chat-fast"):
		add("ctx:500K", "tools", "stream", "chat-api", "json-output", "multilingual", "system-prompt", "reasoning", "thinking", "web-search", "code-interpreter")
	case hasAny(lower, "space-bunny"):
		add("ctx:200K", "tools", "stream", "chat-api", "json-output", "multilingual", "system-prompt", "vision", "reasoning", "thinking", "agent")
	case hasAny(lower, "big-pickle", "beam", "blindbox", "tr-alpha", "atria-dawn-preview"):
		add("tools", "stream", "chat-api", "json-output", "multilingual", "system-prompt", "reasoning", "thinking")
	case hasAny(lower, "openrouter/free", "north-mini-code"):
		add("tools", "stream", "chat-api", "json-output", "multilingual", "system-prompt")
	case hasAny(lower, "diffusiongemma"):
		add("ctx:128K", "image-gen", "开源权重")
	case hasAny(lower, "openrouter"):
		add("tools", "stream", "chat-api")
	}

	// ---- 速度档位（厂商型号命名规则）----
	if hasAny(lower, "flash", "flashx", "lite", "mini", "nano", "fast", "turbo", "lightning",
		"flash-lite", "instant") {
		add("fast")
	}
	if hasAny(lower, "pro", "ultra", "max", "opus", "heavy", "plus", "premium", "argus") {
		add("flagship")
	}
	if hasAny(lower, "mini", "nano", "lite", "tiny", "-4b", "-8b", "9b", "27b", "30b", "35b", "8b-a") {
		add("lightweight")
	}

	// ---- 输出多样性（温度范围、创意写作）----
	if !has(set, "image-gen") && !has(set, "video-gen") && !has(set, "embedding") &&
		!has(set, "rerank") && !has(set, "speech") {
		add("creative-writing")
		// 长输出
		if hasAny(lower, "gemini", "gpt-5", "gpt-6", "claude", "kimi", "glm-5", "deepseek-v4",
			"qwen3.8", "minimax-m3", "step-5", "ling-3") {
			add("long-output")
		}
		// 多模态输入扩展：PDF/文档
		if has(set, "vision") {
			add("document-input")
		}
		// 视觉细分
		if has(set, "vision") {
			add("ocr")
			if hasAny(lower, "vl", "vision", "multimodal") {
				add("image-understanding")
			}
		}
		// 语音细分
		if has(set, "speech") {
			add("tts")
			if hasAny(lower, "豆包") {
				add("multi-voice")
			}
		}
		// 图像生成细分
		if has(set, "image-gen") {
			add("text-to-image")
			add("image-editing")
		}
		// 嵌入细分
		if has(set, "embedding") {
			add("semantic-search")
			if hasAny(lower, "m3", "multilingual") {
				add("cross-lingual")
			}
		}
		// 价格档位提示（通过倍率推断：ctx 与档位名）
		if hasAny(lower, "gpt-6", "gpt-5.5", "claude-opus", "gemini-4-argon", "kimi-k3") {
			add("premium")
		}
		if has(set, "fast") && (hasAny(lower, "lite", "mini", "nano", "flash-lite")) {
			add("budget")
		}
		// 语音克隆 / 音色
		if has(set, "speech") && hasAny(lower, "豆包") {
			add("voice-clone")
		}
		// 实时语音
		if hasAny(lower, "realtime", "live") {
			add("realtime")
		}
		// 批处理
		if has(set, "tools") && hasAny(lower, "gemini", "gpt", "qwen", "glm") {
			add("batch-api")
		}
	}

	// ---- 开源标记 ----
	if hasAny(lower, "deepseek", "glm-", "qwen", "kimi", "k2", "k3", "minimax", "nemotron",
		"llama", "gpt-oss", "bge", "ling-", "minicpm", "mimo", "intern", "step-5",
		"doubao", "hunyuan", "longcat", "beam", "dots", "apodex", "north-mini", "xing4",
		"paddleocr", "muse", "sensenova", "atraria", "agents-a1", "blindbox", "grok-build") {
		add("开源权重")
	}

	out := make([]string, 0, len(set))
	// 稳定顺序
	order := []string{"ctx:1M", "ctx:512K", "ctx:500K", "ctx:400K", "ctx:256K", "ctx:200K", "ctx:128K",
		"chat-api", "stream", "tools", "json-output", "multilingual", "system-prompt",
		"vision", "audio", "speech", "reasoning", "thinking", "agent", "coding",
		"prompt-cache", "web-search", "code-interpreter",
		"fast", "flagship", "lightweight", "premium", "budget",
		"creative-writing", "long-output", "document-input", "ocr", "image-understanding",
		"tts", "multi-voice", "voice-clone", "realtime",
		"text-to-image", "image-editing", "semantic-search", "cross-lingual", "batch-api",
		"image-gen", "video-gen", "embedding", "rerank", "translation", "开源权重"}
	for _, k := range order {
		if _, ok := set[k]; ok {
			out = append(out, k)
		}
	}
	return out
}
