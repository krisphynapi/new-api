/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package ticket_setting

import "github.com/QuantumNous/new-api/setting/config"

// APIKeyOptionKey 是机器人推理接口密钥对应的 option key。
//
// 该键命中后端敏感键过滤（api_key 后缀），/api/option/ 不会回显明文。
const APIKeyOptionKey = "ticket_setting.api_key"

// ApiKeyConfiguredOptionKey 是只读的「密钥是否已配置」标志，由后端派生。
const ApiKeyConfiguredOptionKey = "ticket_setting.api_key_configured"

// TicketBotSetting 是工单机器人的配置。
//
// 机器人的推理接口完全由站长自行配置：可以指向站内的 OpenAI 兼容接口，
// 也可以指向站外的任意服务，因此这里只保存连接信息，不做任何硬编码。
type TicketBotSetting struct {
	// Enabled 是否启用机器人自动回复。
	Enabled bool `json:"enabled"`
	// BaseURL 推理接口地址（OpenAI 兼容的 /v1/chat/completions）。
	BaseURL string `json:"base_url"`
	// APIKey 推理接口密钥。
	APIKey string `json:"api_key"`
	// Model 使用的模型名。
	Model string `json:"model"`
	// SystemPrompt 系统提示词，约束机器人只依据知识库回答。
	SystemPrompt string `json:"system_prompt"`
	// KnowledgeTopK 每次检索带回的知识条目条数。
	KnowledgeTopK int `json:"knowledge_top_k"`
	// AutoReplyEnabled 是否在用户建单时自动回复一次。
	AutoReplyEnabled bool `json:"auto_reply_enabled"`
	// TimeoutSeconds 调用推理接口的超时时间。
	TimeoutSeconds int `json:"timeout_seconds"`
	// Temperature 采样温度，0 表示用服务端默认值。
	Temperature float64 `json:"temperature"`
	// MaxTokens 单次回复的最大 token 数，0 表示用服务端默认值。
	MaxTokens int `json:"max_tokens"`
}

var defaultTicketBotSetting = TicketBotSetting{
	Enabled:          false,
	BaseURL:          "",
	APIKey:           "",
	Model:            "gpt-4o-mini",
	SystemPrompt:     "你是本站的客服助手。只依据提供的知识库条目回答问题；如果知识库没有相关内容，请明确说明暂时无法解答，并建议用户补充工单描述或联系管理员。不要编造站点规则、额度数值和价格。",
	KnowledgeTopK:    3,
	AutoReplyEnabled: true,
	TimeoutSeconds:   30,
	Temperature:      0.2,
	MaxTokens:        800,
}

var ticketBotSetting = defaultTicketBotSetting

func init() {
	config.GlobalConfig.Register("ticket_setting", &ticketBotSetting)
}

// GetSetting 返回机器人配置副本。
func GetSetting() TicketBotSetting {
	return ticketBotSetting
}

// GetBotSetting 返回机器人配置指针，供设置页更新使用。
func GetBotSetting() *TicketBotSetting {
	return &ticketBotSetting
}

// IsConfigured 判断机器人是否可以真正发起调用：开关打开且地址/密钥/模型齐全。
func (s TicketBotSetting) IsConfigured() bool {
	return s.Enabled && s.BaseURL != "" && s.APIKey != "" && s.Model != ""
}

// GetKnowledgeTopK 返回本次检索要带回的知识条数。
func (s TicketBotSetting) GetKnowledgeTopK() int {
	if s.KnowledgeTopK <= 0 {
		return defaultTicketBotSetting.KnowledgeTopK
	}
	if s.KnowledgeTopK > 10 {
		return 10
	}
	return s.KnowledgeTopK
}

// GetTimeoutSeconds 返回调用超时（秒），并限制在合理区间内。
func (s TicketBotSetting) GetTimeoutSeconds() int {
	if s.TimeoutSeconds <= 0 {
		return defaultTicketBotSetting.TimeoutSeconds
	}
	if s.TimeoutSeconds > 180 {
		return 180
	}
	return s.TimeoutSeconds
}
