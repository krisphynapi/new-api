package controller

// 指纹检测的流式采样与实时进度。
//
// 为什么单独一层：任务队列版原来只在「一条挑战跑完」时才动一次进度条，
// 用户看不到模型正在吐字。这里改成边收边记：
//   - 上游用 stream=true 请求，逐块把增量文本写进内存里的 live 状态；
//   - 已解析数字数按 150ms 节流重算，进度 = 采样阶段 5%→85% 里按
//     「第几条挑战 + 本条已吐比例」连续推进；
//   - 轮询接口把 live 状态覆盖到 DB 里的 job 上，前端就能实时看到正文。
//
// 内存态只活在进程里：任务结束即删。DB 里仍只在每条挑战结束时写全文，
// 避免每来一块就写一次库。

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/fingerprint"
)

// fingerprintUsage 是上游返回的 token 用量。指纹检测每条挑战都是真实计费的调用，
// 把用量带回来，页面才能显示这一趟花了多少。
type fingerprintUsage struct {
	PromptTokens     int `json:"prompt_tokens"`
	CompletionTokens int `json:"completion_tokens"`
	TotalTokens      int `json:"total_tokens"`
}

func (u *fingerprintUsage) empty() bool {
	return u == nil || (u.PromptTokens == 0 && u.CompletionTokens == 0 && u.TotalTokens == 0)
}

// live 采样阶段的舞台：一条挑战占 1/3，采样整体占进度的 5%→85%。
const (
	fingerprintLiveParseInterval = 150 * time.Millisecond
	fingerprintLivePersistEvery  = 5 * time.Second
	fingerprintSamplingFromPct   = 5
	fingerprintSamplingToPct     = 85
)

type fingerprintLiveJob struct {
	mu          sync.Mutex
	id          int64
	count       int
	expected    []int
	texts       []string
	parsed      []int
	status      []string
	errs        []string
	usages      []*fingerprintUsage
	lastParseAt time.Time
	lastSaveAt  time.Time
}

var fingerprintLiveJobs sync.Map // jobID -> *fingerprintLiveJob

func newFingerprintLiveJob(id int64, challenges []fingerprintChallenge) *fingerprintLiveJob {
	live := &fingerprintLiveJob{
		id:       id,
		count:    len(challenges),
		expected: make([]int, len(challenges)),
		texts:    make([]string, len(challenges)),
		parsed:   make([]int, len(challenges)),
		status:   make([]string, len(challenges)),
		errs:     make([]string, len(challenges)),
		usages:   make([]*fingerprintUsage, len(challenges)),
	}
	for index, item := range challenges {
		live.expected[index] = item.ExpectedCount
		live.status[index] = "pending"
	}
	fingerprintLiveJobs.Store(id, live)
	return live
}

func dropFingerprintLiveJob(id int64) {
	fingerprintLiveJobs.Delete(id)
}

// append 记录一次上游增量。text 是这条挑战从头到现在的全量文本，
// 数字计数按 150ms 节流重算，避免每来一个 token 就跑一次正则。
func (live *fingerprintLiveJob) append(index int, text string) {
	if live == nil || index < 0 || index >= live.count {
		return
	}
	live.mu.Lock()
	live.texts[index] = text
	live.status[index] = "running"
	reparse := time.Since(live.lastParseAt) >= fingerprintLiveParseInterval
	if reparse {
		live.lastParseAt = time.Now()
	}
	live.mu.Unlock()
	if reparse {
		parsed := len(fingerprint.ParseNumbers(text))
		live.mu.Lock()
		if parsed > live.parsed[index] {
			live.parsed[index] = parsed
		}
		live.mu.Unlock()
	}
	live.persistProgress()
}

// reset 在换渠道重试时清空这一条的残留正文。
func (live *fingerprintLiveJob) reset(index int) {
	if live == nil || index < 0 || index >= live.count {
		return
	}
	live.mu.Lock()
	live.texts[index] = ""
	live.parsed[index] = 0
	live.status[index] = "running"
	live.errs[index] = ""
	live.mu.Unlock()
}

func (live *fingerprintLiveJob) finish(index int, status, message, text string, parsed int, usage *fingerprintUsage) {
	if live == nil || index < 0 || index >= live.count {
		return
	}
	live.mu.Lock()
	defer live.mu.Unlock()
	live.status[index] = status
	live.errs[index] = message
	if text != "" {
		live.texts[index] = text
	}
	if parsed > live.parsed[index] {
		live.parsed[index] = parsed
	}
	live.usages[index] = usage
}

func (live *fingerprintLiveJob) snapshot() (texts []string, parsed []int, status []string, errs []string, usages []*fingerprintUsage, expected []int) {
	live.mu.Lock()
	defer live.mu.Unlock()
	texts = append([]string(nil), live.texts...)
	parsed = append([]int(nil), live.parsed...)
	status = append([]string(nil), live.status...)
	errs = append([]string(nil), live.errs...)
	usages = append([]*fingerprintUsage(nil), live.usages...)
	expected = append([]int(nil), live.expected...)
	return
}

// progress 把「第几条 + 本条已吐比例」折算成 5%→85% 的采样进度。
func (live *fingerprintLiveJob) progress() int {
	if live == nil || live.count == 0 {
		return fingerprintSamplingFromPct
	}
	live.mu.Lock()
	done := 0
	ratio := 0.0
	for index := 0; index < live.count; index++ {
		expected := live.expected[index]
		switch live.status[index] {
		case "done", "failed":
			done++
		case "running":
			if expected > 0 {
				ratio = float64(live.parsed[index]) / float64(expected)
				if ratio > 0.999 {
					ratio = 0.999
				}
			}
		}
	}
	live.mu.Unlock()
	span := float64(fingerprintSamplingToPct - fingerprintSamplingFromPct)
	value := fingerprintSamplingFromPct + int((float64(done)+ratio)/float64(live.count)*span)
	if value > fingerprintSamplingToPct-1 {
		value = fingerprintSamplingToPct - 1
	}
	return value
}

// persistProgress 每 5 秒把进度落一次库，任务列表和重启后的残留状态不至于完全不动。
// 正文不落库，只在每条结束时写。
func (live *fingerprintLiveJob) persistProgress() {
	if live == nil {
		return
	}
	live.mu.Lock()
	if time.Since(live.lastSaveAt) < fingerprintLivePersistEvery {
		live.mu.Unlock()
		return
	}
	live.lastSaveAt = time.Now()
	live.mu.Unlock()
	value := live.progress()
	_ = model.UpdateFingerprintJobFields(live.id, map[string]any{"progress": value})
}

// overlayFingerprintLive 用内存态覆盖 DB 里的任务详情：进度、各条正文、解析计数、用量。
// 提示词、模型名沿用 DB 里已存的那份，live 只覆盖会变的部分。
func overlayFingerprintLive(job *model.FingerprintJob) any {
	base := decodeJSONField(job.Samples)
	raw, ok := fingerprintLiveJobs.Load(job.Id)
	if !ok {
		return base
	}
	live, ok := raw.(*fingerprintLiveJob)
	if !ok {
		return base
	}
	stored, _ := base.([]any)
	texts, parsed, status, errs, usages, expected := live.snapshot()
	samples := make([]map[string]any, 0, len(texts))
	for index := range texts {
		sample := map[string]any{
			"index":          index,
			"expected_count": expected[index],
			"status":         status[index],
			"parsed_numbers": parsed[index],
		}
		if index < len(stored) {
			if item, ok := stored[index].(map[string]any); ok {
				for _, key := range []string{"prompt", "model", "channel_id"} {
					if value, exists := item[key]; exists && value != nil {
						sample[key] = value
					}
				}
			}
		}
		if texts[index] != "" {
			sample["text"] = texts[index]
		}
		if errs[index] != "" {
			sample["error"] = errs[index]
		}
		if usages[index] != nil {
			sample["usage"] = usages[index]
		}
		samples = append(samples, sample)
	}
	if progress := live.progress(); progress > job.Progress {
		job.Progress = progress
	}
	return samples
}

// fingerprintUsageTotal 汇总各条用量，页面显示一趟检测实际消耗的 token。
func fingerprintUsageTotal(samples []fingerprintJobSample) *fingerprintUsage {
	total := &fingerprintUsage{}
	seen := false
	for _, sample := range samples {
		if sample.Usage == nil {
			continue
		}
		seen = true
		total.PromptTokens += sample.Usage.PromptTokens
		total.CompletionTokens += sample.Usage.CompletionTokens
		total.TotalTokens += sample.Usage.TotalTokens
	}
	if !seen {
		return nil
	}
	if total.TotalTokens == 0 {
		total.TotalTokens = total.PromptTokens + total.CompletionTokens
	}
	return total
}

// sampleFingerprintOnceStreaming 按分组挑渠道，边流边回写 live，返回完整文本。
func sampleFingerprintOnceStreaming(group, modelName, prompt string, live *fingerprintLiveJob, index int) (string, string, int, *fingerprintUsage, error) {
	channels := model.GetChannelsByGroupAndModel(group, modelName)
	if len(channels) == 0 {
		channel, err := model.GetRandomSatisfiedChannel(group, modelName, 0, nil)
		if err != nil || channel == nil {
			return "", "", 0, nil, fmt.Errorf("no enabled channel serves this group and model")
		}
		channels = []*model.Channel{channel}
	}
	var lastErr string
	for attempt, channel := range channels {
		if attempt >= fingerprintMaxChannels {
			break
		}
		live.reset(index)
		text, upstreamModel, usage, err := streamFingerprintSample(channel, modelName, prompt, func(partial string) {
			live.append(index, partial)
		})
		if err != nil {
			lastErr = err.Error()
			continue
		}
		return text, upstreamModel, channel.Id, usage, nil
	}
	if lastErr == "" {
		lastErr = "no channel could serve the request"
	}
	return "", "", 0, nil, fmt.Errorf("%s", lastErr)
}

// streamFingerprintSample 发一次流式请求并拼出完整文本。
// 上游若无视 stream 直接回 JSON，走非流式兜底解析。
func streamFingerprintSample(channel *model.Channel, modelName, prompt string, onPartial func(string)) (string, string, *fingerprintUsage, error) {
	keys := channel.GetKeys()
	if len(keys) == 0 || strings.TrimSpace(keys[0]) == "" {
		return "", "", nil, fmt.Errorf("channel %d has no key", channel.Id)
	}
	apiKey := strings.TrimSpace(keys[0])
	upstreamModel := mappedFingerprintModel(channel, modelName)
	base := strings.TrimRight(channel.GetBaseURL(), "/")
	if base == "" {
		return "", "", nil, fmt.Errorf("channel %d has no base url", channel.Id)
	}

	ctx, cancel := context.WithTimeout(context.Background(), fingerprintJobSampleTimeout)
	defer cancel()
	client := &http.Client{
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	switch channel.Type {
	case 14: // Anthropic Messages
		return streamAnthropicFingerprint(ctx, client, base, apiKey, upstreamModel, prompt, onPartial)
	case 24: // Gemini generateContent
		return streamGeminiFingerprint(ctx, client, base, apiKey, upstreamModel, prompt, onPartial)
	default:
		return streamOpenAIFingerprint(ctx, client, base, apiKey, upstreamModel, prompt, onPartial)
	}
}

func streamOpenAIFingerprint(ctx context.Context, client *http.Client, base, apiKey, modelName, prompt string, onPartial func(string)) (string, string, *fingerprintUsage, error) {
	endpoint := fingerprintEndpoint(base, "/chat/completions")
	payload := map[string]any{
		"model":       modelName,
		"messages":    []map[string]any{{"role": "user", "content": prompt}},
		"stream":      true,
		"max_tokens":  4096,
		"temperature": 1,
	}
	body, err := common.Marshal(payload)
	if err != nil {
		return "", "", nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", "", nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "text/event-stream")
	request.Header.Set("Authorization", "Bearer "+apiKey)

	response, err := client.Do(request)
	if err != nil {
		return "", "", nil, fmt.Errorf("upstream request failed: %s", sanitizeFingerprintError(err.Error()))
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(response.Body, 1<<20))
		return "", "", nil, fmt.Errorf("upstream HTTP %d: %s", response.StatusCode, sanitizeFingerprintError(extractUpstreamMessage(raw)))
	}

	var builder strings.Builder
	var usage *fingerprintUsage
	upstreamModel := ""

	if !isEventStream(response.Header.Get("Content-Type")) {
		raw, readErr := io.ReadAll(io.LimitReader(response.Body, 4<<20))
		if readErr != nil {
			return "", "", nil, fmt.Errorf("upstream response read failed")
		}
		text, modelNameBack, fallbackUsage, parseErr := parseOpenAICompletion(raw)
		if parseErr != nil {
			return "", "", nil, parseErr
		}
		onPartial(text)
		return text, modelNameBack, fallbackUsage, nil
	}

	var streamErr error
	scanErr := scanServerSentEvents(response.Body, func(_, data string) bool {
		data = strings.TrimSpace(data)
		if data == "" {
			return true
		}
		if data == "[DONE]" {
			return false
		}
		var chunk struct {
			Model   string `json:"model"`
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
				Message struct {
					Content any `json:"content"`
				} `json:"message"`
			} `json:"choices"`
			Usage *fingerprintUsage `json:"usage"`
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := common.Unmarshal([]byte(data), &chunk); err != nil {
			// 上游偶尔夹带非 JSON 的心跳行，跳过即可。
			return true
		}
		if chunk.Error != nil && chunk.Error.Message != "" {
			streamErr = fmt.Errorf("upstream error: %s", sanitizeFingerprintError(chunk.Error.Message))
			return false
		}
		if chunk.Model != "" {
			upstreamModel = chunk.Model
		}
		if chunk.Usage != nil && !chunk.Usage.empty() {
			usage = chunk.Usage
		}
		added := false
		for _, choice := range chunk.Choices {
			if choice.Delta.Content != "" {
				builder.WriteString(choice.Delta.Content)
				added = true
			} else if choice.Message.Content != nil {
				if text := contentToText(choice.Message.Content); text != "" {
					builder.WriteString(text)
					added = true
				}
			}
		}
		if added {
			onPartial(builder.String())
		}
		return true
	})
	if streamErr != nil {
		return "", "", nil, streamErr
	}
	if scanErr != nil {
		return "", "", nil, scanErr
	}
	text := builder.String()
	if strings.TrimSpace(text) == "" {
		return "", "", nil, fmt.Errorf("upstream returned empty text")
	}
	if usage.empty() {
		usage = estimateFingerprintUsage(prompt, text)
	}
	return text, upstreamModel, usage, nil
}

func streamAnthropicFingerprint(ctx context.Context, client *http.Client, base, apiKey, modelName, prompt string, onPartial func(string)) (string, string, *fingerprintUsage, error) {
	endpoint := fingerprintEndpoint(base, "/messages")
	payload := map[string]any{
		"model":      modelName,
		"max_tokens": 8192,
		"stream":     true,
		"messages":   []map[string]any{{"role": "user", "content": prompt}},
	}
	body, err := common.Marshal(payload)
	if err != nil {
		return "", "", nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", "", nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "text/event-stream")
	request.Header.Set("x-api-key", apiKey)
	request.Header.Set("anthropic-version", "2023-06-01")

	response, err := client.Do(request)
	if err != nil {
		return "", "", nil, fmt.Errorf("upstream request failed: %s", sanitizeFingerprintError(err.Error()))
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(response.Body, 1<<20))
		return "", "", nil, fmt.Errorf("upstream HTTP %d: %s", response.StatusCode, sanitizeFingerprintError(extractUpstreamMessage(raw)))
	}

	var builder strings.Builder
	usage := &fingerprintUsage{}
	upstreamModel := ""
	var streamErr error
	scanErr := scanServerSentEvents(response.Body, func(_, data string) bool {
		var chunk struct {
			Type    string `json:"type"`
			Message struct {
				Model string `json:"model"`
				Usage *struct {
					InputTokens  int `json:"input_tokens"`
					OutputTokens int `json:"output_tokens"`
				} `json:"usage"`
			} `json:"message"`
			Delta struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"delta"`
			Usage *struct {
				InputTokens  int `json:"input_tokens"`
				OutputTokens int `json:"output_tokens"`
			} `json:"usage"`
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := common.Unmarshal([]byte(data), &chunk); err != nil {
			return true
		}
		if chunk.Error != nil && chunk.Error.Message != "" {
			streamErr = fmt.Errorf("upstream error: %s", sanitizeFingerprintError(chunk.Error.Message))
			return false
		}
		switch chunk.Type {
		case "message_start":
			if chunk.Message.Model != "" {
				upstreamModel = chunk.Message.Model
			}
			if chunk.Message.Usage != nil {
				usage.PromptTokens = chunk.Message.Usage.InputTokens
				usage.CompletionTokens = chunk.Message.Usage.OutputTokens
			}
		case "content_block_delta":
			if chunk.Delta.Text != "" {
				builder.WriteString(chunk.Delta.Text)
				onPartial(builder.String())
			}
		case "message_delta":
			if chunk.Usage != nil && chunk.Usage.OutputTokens > 0 {
				usage.CompletionTokens = chunk.Usage.OutputTokens
			}
		}
		return true
	})
	if streamErr != nil {
		return "", "", nil, streamErr
	}
	if scanErr != nil {
		return "", "", nil, scanErr
	}
	text := builder.String()
	if strings.TrimSpace(text) == "" {
		return "", "", nil, fmt.Errorf("upstream returned empty text")
	}
	usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
	if usage.empty() {
		usage = estimateFingerprintUsage(prompt, text)
	}
	return text, upstreamModel, usage, nil
}

func streamGeminiFingerprint(ctx context.Context, client *http.Client, base, apiKey, modelName, prompt string, onPartial func(string)) (string, string, *fingerprintUsage, error) {
	endpoint := geminiFingerprintEndpoint(base, modelName) + ":streamGenerateContent?alt=sse&key=" + url.QueryEscape(apiKey)
	payload := map[string]any{
		"contents":         []map[string]any{{"parts": []map[string]any{{"text": prompt}}}},
		"generationConfig": map[string]any{"temperature": 1, "maxOutputTokens": 8192},
	}
	body, err := common.Marshal(payload)
	if err != nil {
		return "", "", nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", "", nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "text/event-stream")

	response, err := client.Do(request)
	if err != nil {
		return "", "", nil, fmt.Errorf("upstream request failed: %s", sanitizeFingerprintError(err.Error()))
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(response.Body, 1<<20))
		return "", "", nil, fmt.Errorf("upstream HTTP %d: %s", response.StatusCode, sanitizeFingerprintError(extractUpstreamMessage(raw)))
	}

	var builder strings.Builder
	usage := &fingerprintUsage{}
	upstreamModel := modelName
	var streamErr error
	scanErr := scanServerSentEvents(response.Body, func(_, data string) bool {
		var chunk struct {
			Candidates []struct {
				Content struct {
					Parts []struct {
						Text string `json:"text"`
					} `json:"parts"`
				} `json:"content"`
			} `json:"candidates"`
			UsageMetadata struct {
				PromptTokenCount     int `json:"promptTokenCount"`
				CandidatesTokenCount int `json:"candidatesTokenCount"`
				TotalTokenCount      int `json:"totalTokenCount"`
			} `json:"usageMetadata"`
			ModelVersion string `json:"modelVersion"`
			Error        *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := common.Unmarshal([]byte(data), &chunk); err != nil {
			return true
		}
		if chunk.Error != nil && chunk.Error.Message != "" {
			streamErr = fmt.Errorf("upstream error: %s", sanitizeFingerprintError(chunk.Error.Message))
			return false
		}
		if chunk.ModelVersion != "" {
			upstreamModel = chunk.ModelVersion
		}
		if chunk.UsageMetadata.TotalTokenCount > 0 {
			usage.PromptTokens = chunk.UsageMetadata.PromptTokenCount
			usage.CompletionTokens = chunk.UsageMetadata.CandidatesTokenCount
			usage.TotalTokens = chunk.UsageMetadata.TotalTokenCount
		}
		added := false
		for _, candidate := range chunk.Candidates {
			for _, part := range candidate.Content.Parts {
				if part.Text != "" {
					builder.WriteString(part.Text)
					added = true
				}
			}
		}
		if added {
			onPartial(builder.String())
		}
		return true
	})
	if streamErr != nil {
		return "", "", nil, streamErr
	}
	if scanErr != nil {
		return "", "", nil, scanErr
	}
	text := builder.String()
	if strings.TrimSpace(text) == "" {
		return "", "", nil, fmt.Errorf("upstream returned empty text")
	}
	usage.TotalTokens = usage.PromptTokens + usage.CompletionTokens
	if usage.empty() {
		usage = estimateFingerprintUsage(prompt, text)
	}
	return text, upstreamModel, usage, nil
}

// geminiFingerprintEndpoint 复刻非流式分支的地址拼装规则，返回不含 :xxx 的模型基址。
func geminiFingerprintEndpoint(base, modelName string) string {
	if strings.Contains(base, ":generateContent") {
		return strings.SplitN(base, ":generateContent", 2)[0]
	}
	if strings.HasSuffix(base, "/v1beta") || strings.HasSuffix(base, "/v1") {
		return base + "/models/" + url.PathEscape(modelName)
	}
	return base + "/v1beta/models/" + url.PathEscape(modelName)
}

func isEventStream(contentType string) bool {
	return strings.Contains(strings.ToLower(contentType), "text/event-stream")
}

// scanServerSentEvents 逐行读 SSE，把 data 字段交给回调；回调返回 false 表示主动结束。
// 兼容 CRLF、多行 data 与没有 event 名的裸 data 流。
func scanServerSentEvents(body io.Reader, handler func(event, data string) bool) error {
	reader := bufio.NewReaderSize(body, 32<<10)
	var event string
	var dataLines []string
	dispatch := func() bool {
		if len(dataLines) == 0 {
			event = ""
			return true
		}
		data := strings.Join(dataLines, "\n")
		dataLines = dataLines[:0]
		keep := handler(event, data)
		event = ""
		return keep
	}
	for {
		line, err := reader.ReadString('\n')
		if len(line) > 0 {
			trimmed := strings.TrimRight(line, "\r\n")
			switch {
			case trimmed == "":
				if !dispatch() {
					return nil
				}
			case strings.HasPrefix(trimmed, "event:"):
				event = strings.TrimSpace(strings.TrimPrefix(trimmed, "event:"))
			case strings.HasPrefix(trimmed, "data:"):
				dataLines = append(dataLines, strings.TrimPrefix(trimmed, "data:"))
			}
		}
		if err != nil {
			if err == io.EOF {
				dispatch()
				return nil
			}
			return fmt.Errorf("upstream stream read failed: %s", sanitizeFingerprintError(err.Error()))
		}
	}
}

// parseOpenAICompletion 兜底解析：上游无视 stream 直接返回完整 JSON 时用。
func parseOpenAICompletion(raw []byte) (string, string, *fingerprintUsage, error) {
	var parsed struct {
		Model   string `json:"model"`
		Choices []struct {
			Message struct {
				Content any `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage *fingerprintUsage `json:"usage"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := common.Unmarshal(raw, &parsed); err != nil {
		return "", "", nil, fmt.Errorf("upstream returned a non-JSON body")
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", "", nil, fmt.Errorf("upstream error: %s", sanitizeFingerprintError(parsed.Error.Message))
	}
	if len(parsed.Choices) == 0 {
		return "", "", nil, fmt.Errorf("upstream returned no choices")
	}
	text := contentToText(parsed.Choices[0].Message.Content)
	if strings.TrimSpace(text) == "" {
		return "", "", nil, fmt.Errorf("upstream returned empty text")
	}
	return text, parsed.Model, parsed.Usage, nil
}

// estimateFingerprintUsage 上游不给 usage 时按字符数估一个，页面标注为估算。
func estimateFingerprintUsage(prompt, text string) *fingerprintUsage {
	promptTokens := len([]rune(prompt))/3 + 1
	completionTokens := len([]rune(text))/3 + 1
	return &fingerprintUsage{
		PromptTokens:     promptTokens,
		CompletionTokens: completionTokens,
		TotalTokens:      promptTokens + completionTokens,
	}
}
