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
package service

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ticket_setting"
)

// TicketBotAnswer 是一次机器人问答的结果。
type TicketBotAnswer struct {
	Content string `json:"content"`
	// Matched 是本次引用的知识条目数，0 表示没有命中任何条目。
	Matched int `json:"matched"`
	// Sources 是命中的知识条目标题，便于在前端展示"依据"。
	Sources []string `json:"sources"`
	// FromKnowledge 表示该回复完全来自知识库，没有调用外部模型。
	FromKnowledge bool `json:"from_knowledge"`
}

// maxKnowledgeContentChars 限制单条知识进入提示词的字符数，避免提示词过长。
const maxKnowledgeContentChars = 1500

// maxBotResponseChars 限制机器人回复长度。
const maxBotResponseChars = 4000

// AnswerTicketQuestion 生成机器人的回复。
//
// 流程：先用关键词检索知识库，再把命中的条目连同用户问题一起交给站长配置的
// 推理接口生成答案。若推理接口不可用或返回空，退回"直接引用知识库内容"的
// 保守回答，保证工单始终有回应。
func AnswerTicketQuestion(ctx context.Context, question, category string) (*TicketBotAnswer, error) {
	setting := ticket_setting.GetSetting()
	if !setting.IsConfigured() {
		return nil, fmt.Errorf("ticket bot is not configured")
	}

	entries, err := model.SearchTicketKnowledge(question, category, setting.GetKnowledgeTopK())
	if err != nil {
		common.SysError("ticket knowledge search failed: " + err.Error())
		entries = nil
	}

	if len(entries) == 0 {
		return &TicketBotAnswer{
			Content: "暂时没有在知识库里找到与这个问题直接相关的内容，已经把问题转给管理员处理，请补充一下具体现象（例如报错码、请求 ID、发生时间），这样能更快定位。",
			Matched: 0,
			Sources: []string{},
		}, nil
	}

	sources := make([]string, 0, len(entries))
	for _, entry := range entries {
		sources = append(sources, entry.Title)
	}

	prompt := buildTicketBotPrompt(question, entries, setting)
	content, callErr := callTicketBotModel(ctx, setting, prompt)
	if callErr != nil {
		common.SysError("ticket bot model call failed: " + callErr.Error())
		return &TicketBotAnswer{
			Content:       buildKnowledgeFallback(entries),
			Matched:       len(entries),
			Sources:       sources,
			FromKnowledge: true,
		}, nil
	}
	content = strings.TrimSpace(content)
	if content == "" {
		content = buildKnowledgeFallback(entries)
		return &TicketBotAnswer{
			Content:       content,
			Matched:       len(entries),
			Sources:       sources,
			FromKnowledge: true,
		}, nil
	}
	if len([]rune(content)) > maxBotResponseChars {
		content = string([]rune(content)[:maxBotResponseChars])
	}
	return &TicketBotAnswer{
		Content: content,
		Matched: len(entries),
		Sources: sources,
	}, nil
}

// buildTicketBotPrompt 组装提示词：知识条目是唯一事实来源。
func buildTicketBotPrompt(question string, entries []*model.TicketKnowledge, setting ticket_setting.TicketBotSetting) string {
	var sb strings.Builder
	sb.WriteString(setting.SystemPrompt)
	sb.WriteString("\n\n【知识库内容】\n")
	for i, entry := range entries {
		content := entry.Content
		if len([]rune(content)) > maxKnowledgeContentChars {
			content = string([]rune(content)[:maxKnowledgeContentChars]) + "…"
		}
		fmt.Fprintf(&sb, "%d. %s\n%s\n", i+1, entry.Title, content)
	}
	sb.WriteString("\n【用户问题】\n")
	sb.WriteString(question)
	sb.WriteString("\n\n请用中文简洁作答；如果知识库不足以回答，请直接说明无法解答并建议补充信息，不要编造。")
	return sb.String()
}

// buildKnowledgeFallback 在模型不可用时直接引用知识库内容。
func buildKnowledgeFallback(entries []*model.TicketKnowledge) string {
	var sb strings.Builder
	sb.WriteString("根据知识库，找到以下相关内容：\n")
	for i, entry := range entries {
		content := entry.Content
		if len([]rune(content)) > maxKnowledgeContentChars {
			content = string([]rune(content)[:maxKnowledgeContentChars]) + "…"
		}
		fmt.Fprintf(&sb, "%d. %s\n%s\n", i+1, entry.Title, content)
	}
	sb.WriteString("\n如果仍无法解决，请在工单里补充具体信息（报错码、请求 ID、发生时间），管理员会继续跟进。")
	return sb.String()
}

type ticketBotChatRequest struct {
	Model       string             `json:"model"`
	Messages    []ticketBotMessage `json:"messages"`
	Temperature *float64           `json:"temperature,omitempty"`
	MaxTokens   int                `json:"max_tokens,omitempty"`
}

type ticketBotMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type ticketBotChatResponse struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// callTicketBotModel 调用站长配置的推理接口（OpenAI 兼容协议）。
func callTicketBotModel(ctx context.Context, setting ticket_setting.TicketBotSetting, prompt string) (string, error) {
	endpoint := normalizeTicketBotEndpoint(setting.BaseURL)
	body := ticketBotChatRequest{
		Model: setting.Model,
		Messages: []ticketBotMessage{
			{Role: "user", Content: prompt},
		},
		MaxTokens: setting.MaxTokens,
	}
	if setting.Temperature > 0 {
		temperature := setting.Temperature
		body.Temperature = &temperature
	}
	payload, err := common.Marshal(body)
	if err != nil {
		return "", err
	}

	requestCtx, cancel := context.WithTimeout(ctx, time.Duration(setting.GetTimeoutSeconds())*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(requestCtx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+setting.APIKey)

	client := GetSSRFProtectedHTTPClient()
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("ticket bot endpoint returned status %d: %s", resp.StatusCode, truncateForError(string(raw)))
	}
	var parsed ticketBotChatResponse
	if err := common.Unmarshal(raw, &parsed); err != nil {
		return "", err
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", fmt.Errorf("ticket bot endpoint error: %s", parsed.Error.Message)
	}
	if len(parsed.Choices) == 0 {
		return "", fmt.Errorf("ticket bot endpoint returned no choices")
	}
	return parsed.Choices[0].Message.Content, nil
}

// normalizeTicketBotEndpoint 把用户填的地址补成完整的 chat/completions 地址。
func normalizeTicketBotEndpoint(baseURL string) string {
	endpoint := strings.TrimSpace(baseURL)
	if endpoint == "" {
		return endpoint
	}
	if !strings.HasPrefix(endpoint, "http://") && !strings.HasPrefix(endpoint, "https://") {
		endpoint = "https://" + endpoint
	}
	trimmed := strings.TrimRight(endpoint, "/")
	if strings.HasSuffix(trimmed, "/chat/completions") {
		return trimmed
	}
	return trimmed + "/chat/completions"
}

func truncateForError(text string) string {
	text = strings.TrimSpace(text)
	if len(text) > 200 {
		return text[:200]
	}
	return text
}
