package controller

import (
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

const (
	pelicanQueueSize      = 256
	pelicanWorkers        = 2
	pelicanTimeout        = 240 * time.Second
	pelicanMaxPromptChars = 8000
	pelicanMaxTargets     = 200
	pelicanMaxSVGBytes    = 1 << 20
)

var (
	pelicanQueue     chan int64
	pelicanQueueOnce sync.Once

	pelicanSVGExtractRe    = regexp.MustCompile(`(?is)<svg[\s\S]*?</svg>`)
	pelicanSVGScriptRe     = regexp.MustCompile(`(?is)<script[\s\S]*?</script>`)
	pelicanSVGForeignRe    = regexp.MustCompile(`(?is)<foreignObject[\s\S]*?</foreignObject>`)
	pelicanSVGIframeRe     = regexp.MustCompile(`(?is)<iframe[\s\S]*?</iframe>`)
	pelicanSVGEventAttrRe  = regexp.MustCompile(`(?is)\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)`)
	pelicanSVGJavascriptRe = regexp.MustCompile(`(?is)javascript:`)
)

// StartPelicanWorkers 启动自行车测试的生成队列和后台调度。
func StartPelicanWorkers() {
	pelicanQueueOnce.Do(func() {
		if err := model.EnsurePelicanSeedPools(); err != nil {
			common.SysError("pelican: seed prompt pools failed: " + err.Error())
		}
		if err := model.RecoverInterruptedPelicanDrawings(); err != nil {
			common.SysError("pelican: recover interrupted drawings failed: " + err.Error())
		}
		pelicanQueue = make(chan int64, pelicanQueueSize)
		for i := range pelicanWorkers {
			go func(worker int) {
				for id := range pelicanQueue {
					runPelicanDrawing(id)
				}
				common.SysError(fmt.Sprintf("pelican worker %d exited", worker))
			}(i)
		}
		queue := pelicanQueue
		go func() {
			ids, err := model.ListQueuedPelicanDrawingIDs()
			if err != nil {
				common.SysError("pelican: load queued drawings failed: " + err.Error())
				return
			}
			for _, id := range ids {
				queue <- id
			}
		}()
		go pelicanSchedulerLoop()
		common.SysLog(fmt.Sprintf("pelican workers started: %d", pelicanWorkers))
	})
}

func enqueuePelicanDrawing(id int64) error {
	StartPelicanWorkers()
	select {
	case pelicanQueue <- id:
		return nil
	default:
		return fmt.Errorf("生成队列已满，请稍后重试")
	}
}

func pelicanSchedulerLoop() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for range ticker.C {
		queueScheduledPelicanDrawings()
	}
}

func queueScheduledPelicanDrawings() {
	settings, err := model.GetPelicanSettings()
	if err != nil || !settings.Enabled || len(settings.Targets) == 0 {
		return
	}
	if settings.IntervalMinutes <= 0 {
		return
	}
	now := time.Now().Unix()
	interval := int64(settings.IntervalMinutes) * 60
	for _, target := range settings.Targets {
		active, err := model.HasActivePelicanDrawing(target.Group, target.Model)
		if err != nil || active {
			continue
		}
		last, err := model.LastPelicanDrawingAt(target.Group, target.Model)
		if err != nil || (last > 0 && now-last < interval) {
			continue
		}
		_, _ = queuePelicanTarget(target, 0, "schedule", settings)
	}
}

// queuePelicanTarget 创建一条落库任务并加入服务端队列。返回 nil, nil 表示同分组模型已有任务在运行。
func queuePelicanTarget(target model.PelicanTarget, preferredPromptID int64, trigger string, settings model.PelicanSettingsPayload) (*model.PelicanDrawing, error) {
	target.Group = strings.TrimSpace(target.Group)
	target.Model = strings.TrimSpace(target.Model)
	if target.Group == "" || target.Model == "" {
		return nil, fmt.Errorf("请先选择分组和模型")
	}
	if target.ModelDisplay == "" {
		target.ModelDisplay = target.Model
	}
	active, err := model.HasActivePelicanDrawing(target.Group, target.Model)
	if err != nil {
		return nil, err
	}
	if active {
		return nil, nil
	}
	var prompt *model.PelicanPrompt
	if preferredPromptID > 0 {
		prompt, err = model.PickPelicanPrompt(preferredPromptID)
	} else {
		prompt, err = model.PickPelicanPoolPrompt()
	}
	if err != nil {
		return nil, err
	}
	maxTokens := max(0, settings.MaxTokens)
	effort := strings.TrimSpace(settings.Effort)
	if effort == "" {
		effort = model.PelicanDefaultEffort
	}
	reviewStatus := model.PelicanReviewPending
	if trigger == "schedule" {
		reviewStatus = model.PelicanReviewAuto
	}
	row := &model.PelicanDrawing{
		Group:        target.Group,
		Model:        target.Model,
		ModelDisplay: target.ModelDisplay,
		PromptId:     prompt.Id,
		PromptTitle:  prompt.Title,
		Prompt:       prompt.Prompt,
		Effort:       effort,
		MaxTokens:    maxTokens,
		Status:       "queued",
		Trigger:      trigger,
		ReviewStatus: reviewStatus,
		CreatedAt:    time.Now().Unix(),
	}
	if err := model.CreatePelicanDrawing(row); err != nil {
		return nil, err
	}
	if prompt.Id > 0 {
		_ = model.TouchPelicanPrompt(prompt.Id)
	}
	if err := enqueuePelicanDrawing(row.Id); err != nil {
		_ = model.UpdatePelicanDrawingFields(row.Id, map[string]any{
			"status": "failed", "error": common.CleanErrorMessage(err.Error()), "finished_at": time.Now().Unix(),
		})
		return nil, err
	}
	return row, nil
}

func runPelicanDrawing(id int64) {
	defer func() {
		if recovered := recover(); recovered != nil {
			common.SysError(fmt.Sprintf("pelican drawing %d panic: %v", id, recovered))
			_ = model.UpdatePelicanDrawingFields(id, map[string]any{
				"status": "failed", "error": "生成任务异常", "finished_at": time.Now().Unix(),
			})
		}
	}()
	start := time.Now()
	row, claimed, err := model.ClaimQueuedPelicanDrawing(id, start.Unix())
	if err != nil || !claimed || row == nil {
		return
	}
	text, err := samplePelicanText(row.Group, row.Model, row.Prompt, row.MaxTokens, row.Effort)
	if err != nil {
		_ = model.UpdatePelicanDrawingFields(id, map[string]any{
			"status": "failed", "error": common.CleanErrorMessage(err.Error()), "duration_ms": time.Since(start).Milliseconds(),
			"finished_at": time.Now().Unix(),
		})
		return
	}
	svg := extractPelicanSVG(text)
	if svg == "" {
		_ = model.UpdatePelicanDrawingFields(id, map[string]any{
			"status": "failed", "error": "未解析到 SVG 成品", "duration_ms": time.Since(start).Milliseconds(),
			"finished_at": time.Now().Unix(),
		})
		return
	}
	_ = model.UpdatePelicanDrawingFields(id, map[string]any{
		"status": "done", "svg": svg, "error": "", "duration_ms": time.Since(start).Milliseconds(),
		"finished_at": time.Now().Unix(),
	})
}

func extractPelicanSVG(text string) string {
	raw := text
	if match := pelicanSVGExtractRe.FindString(text); match != "" {
		raw = match
	}
	if !strings.Contains(strings.ToLower(raw), "<svg") {
		return ""
	}
	raw = pelicanSVGScriptRe.ReplaceAllString(raw, "")
	raw = pelicanSVGForeignRe.ReplaceAllString(raw, "")
	raw = pelicanSVGIframeRe.ReplaceAllString(raw, "")
	raw = pelicanSVGEventAttrRe.ReplaceAllString(raw, "")
	raw = pelicanSVGJavascriptRe.ReplaceAllString(raw, "")
	return strings.TrimSpace(raw)
}

func normalizePelicanUploadSVG(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", fmt.Errorf("请选择 SVG 文件")
	}
	if len(raw) > pelicanMaxSVGBytes*2 {
		return "", fmt.Errorf("SVG 文件过大")
	}
	lower := strings.ToLower(raw)
	if strings.HasPrefix(lower, "data:image/svg+xml") {
		comma := strings.IndexByte(raw, ',')
		if comma < 0 {
			return "", fmt.Errorf("SVG 数据格式无效")
		}
		meta := lower[:comma]
		payload := raw[comma+1:]
		if strings.Contains(meta, ";base64") {
			decoded, err := base64.StdEncoding.DecodeString(payload)
			if err != nil {
				return "", fmt.Errorf("SVG 数据格式无效")
			}
			raw = string(decoded)
		} else {
			escaped, err := url.PathUnescape(payload)
			if err != nil {
				return "", fmt.Errorf("SVG 数据格式无效")
			}
			raw = escaped
		}
	}
	svg := extractPelicanSVG(raw)
	if svg == "" {
		return "", fmt.Errorf("未解析到有效的 SVG")
	}
	lower = strings.ToLower(svg)
	if !strings.HasPrefix(lower, "<svg") || !strings.HasSuffix(lower, "</svg>") {
		return "", fmt.Errorf("SVG 必须以 <svg> 开头并以 </svg> 结尾")
	}
	if len(svg) > pelicanMaxSVGBytes {
		return "", fmt.Errorf("SVG 文件过大")
	}
	decoder := xml.NewDecoder(strings.NewReader(svg))
	decoder.Strict = true
	for {
		if _, err := decoder.Token(); err != nil {
			if err == io.EOF {
				break
			}
			return "", fmt.Errorf("SVG 格式无效")
		}
	}
	return svg, nil
}

func PelicanAdminRandomPrompt(c *gin.Context) {
	if err := model.EnsurePelicanSeedPools(); err != nil {
		common.ApiError(c, err)
		return
	}
	prompt, err := model.PickPelicanPoolPrompt()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"prompt": gin.H{
		"title":  prompt.Title,
		"prompt": prompt.Prompt,
	}})
}

func PelicanAdminUploadDrawing(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, pelicanMaxSVGBytes*2)
	var req struct {
		Group        string `json:"group"`
		Model        string `json:"model"`
		ModelDisplay string `json:"model_display"`
		PromptTitle  string `json:"prompt_title"`
		Prompt       string `json:"prompt"`
		SVG          string `json:"svg"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	group := strings.TrimSpace(req.Group)
	modelName := strings.TrimSpace(req.Model)
	display := strings.TrimSpace(req.ModelDisplay)
	if display == "" {
		display = modelName
	}
	if group == "" || modelName == "" {
		common.ApiErrorMsg(c, "group and model are required")
		return
	}
	if len([]rune(group)) > 64 || len([]rune(modelName)) > 128 || len([]rune(display)) > 128 {
		common.ApiErrorMsg(c, "group or model is too long")
		return
	}
	title := strings.TrimSpace(req.PromptTitle)
	if title == "" {
		title = "手动上传"
	}
	if len([]rune(title)) > 120 {
		common.ApiErrorMsg(c, "prompt title must be under 120 characters")
		return
	}
	prompt := strings.TrimSpace(req.Prompt)
	if prompt == "" {
		prompt = "管理员手动上传的 SVG 作品"
	}
	if len([]rune(prompt)) > pelicanMaxPromptChars {
		common.ApiErrorMsg(c, "prompt must be under 8000 characters")
		return
	}
	svg, err := normalizePelicanUploadSVG(req.SVG)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	now := time.Now().Unix()
	row := &model.PelicanDrawing{
		Group: group, Model: modelName, ModelDisplay: display,
		PromptTitle: title, Prompt: prompt, Effort: "manual", MaxTokens: 0,
		SVG: svg, Status: "done", Trigger: "upload",
		ReviewStatus: model.PelicanReviewApproved, ReviewedAt: now,
		CreatedAt: now, StartedAt: now, FinishedAt: now,
	}
	if err := model.CreatePelicanDrawing(row); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"drawing": row})
}

func pelicanChannels(group, modelName string) []*model.Channel {
	channels := model.GetChannelsByGroupAndModel(group, modelName)
	if len(channels) == 0 {
		channel, err := model.GetRandomSatisfiedChannel(group, modelName, 0, nil)
		if err == nil && channel != nil {
			channels = []*model.Channel{channel}
		}
	}
	if len(channels) > fingerprintMaxChannels {
		channels = channels[:fingerprintMaxChannels]
	}
	return channels
}

func samplePelicanText(group, modelName, prompt string, maxTokens int, effort string) (string, error) {
	channels := pelicanChannels(group, modelName)
	if len(channels) == 0 {
		return "", fmt.Errorf("no enabled channel serves this group and model")
	}
	maxTokens = max(0, maxTokens)
	var lastErr string
	for _, channel := range channels {
		text, err := requestPelicanText(channel, modelName, prompt, maxTokens, effort)
		if err != nil {
			lastErr = err.Error()
			continue
		}
		return text, nil
	}
	if lastErr == "" {
		lastErr = "no channel could serve the request"
	}
	return "", fmt.Errorf("%s", lastErr)
}

func requestPelicanText(channel *model.Channel, modelName, prompt string, maxTokens int, effort string) (string, error) {
	keys := channel.GetKeys()
	if len(keys) == 0 || strings.TrimSpace(keys[0]) == "" {
		return "", fmt.Errorf("channel %d has no key", channel.Id)
	}
	apiKey := strings.TrimSpace(keys[0])
	upstreamModel := mappedFingerprintModel(channel, modelName)
	base := strings.TrimRight(channel.GetBaseURL(), "/")
	if base == "" {
		return "", fmt.Errorf("channel %d has no base url", channel.Id)
	}
	client := &http.Client{
		Timeout: pelicanTimeout,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	switch channel.Type {
	case 14:
		return requestPelicanAnthropicText(client, base, apiKey, upstreamModel, prompt, maxTokens)
	case 24:
		return requestPelicanGeminiText(client, base, apiKey, upstreamModel, prompt, maxTokens)
	default:
		return requestPelicanOpenAIText(client, base, apiKey, upstreamModel, prompt, maxTokens, effort)
	}
}

func pelicanPostJSON(client *http.Client, endpoint string, headers map[string]string, payload any) ([]byte, error) {
	body, err := common.Marshal(payload)
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Content-Type", "application/json")
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("upstream request failed: %s", sanitizeFingerprintError(err.Error()))
	}
	defer response.Body.Close()
	raw, readErr := io.ReadAll(io.LimitReader(response.Body, 8<<20))
	if readErr != nil {
		return nil, fmt.Errorf("upstream response read failed")
	}
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("upstream HTTP %d: %s", response.StatusCode, sanitizeFingerprintError(extractUpstreamMessage(raw)))
	}
	return raw, nil
}

func requestPelicanOpenAIText(client *http.Client, base, apiKey, modelName, prompt string, maxTokens int, effort string) (string, error) {
	endpoint := fingerprintEndpoint(base, "/chat/completions")
	payload := map[string]any{
		"model":    modelName,
		"messages": []map[string]any{{"role": "user", "content": prompt}},
		"stream":   false,
	}
	if maxTokens > 0 {
		payload["max_tokens"] = maxTokens
	}
	if effort != "" && effort != model.PelicanDefaultEffort {
		payload["reasoning_effort"] = effort
	}
	raw, err := pelicanPostJSON(client, endpoint, map[string]string{"Authorization": "Bearer " + apiKey}, payload)
	if err != nil {
		return "", err
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Content any `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := common.Unmarshal(raw, &parsed); err != nil {
		return "", fmt.Errorf("upstream returned a non-JSON body")
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", fmt.Errorf("upstream error: %s", sanitizeFingerprintError(parsed.Error.Message))
	}
	if len(parsed.Choices) == 0 {
		return "", fmt.Errorf("upstream returned no choices")
	}
	text := contentToText(parsed.Choices[0].Message.Content)
	if strings.TrimSpace(text) == "" {
		return "", fmt.Errorf("upstream returned empty text")
	}
	return text, nil
}

func requestPelicanAnthropicText(client *http.Client, base, apiKey, modelName, prompt string, maxTokens int) (string, error) {
	endpoint := fingerprintEndpoint(base, "/messages")
	payload := map[string]any{
		"model":    modelName,
		"messages": []map[string]any{{"role": "user", "content": prompt}},
	}
	if maxTokens > 0 {
		payload["max_tokens"] = maxTokens
	}
	raw, err := pelicanPostJSON(client, endpoint, map[string]string{
		"x-api-key":         apiKey,
		"anthropic-version": "2023-06-01",
	}, payload)
	if err != nil {
		return "", err
	}
	var parsed struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := common.Unmarshal(raw, &parsed); err != nil {
		return "", fmt.Errorf("upstream returned a non-JSON body")
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", fmt.Errorf("upstream error: %s", sanitizeFingerprintError(parsed.Error.Message))
	}
	var builder strings.Builder
	for _, block := range parsed.Content {
		if block.Type == "text" && block.Text != "" {
			builder.WriteString(block.Text)
		}
	}
	text := builder.String()
	if strings.TrimSpace(text) == "" {
		return "", fmt.Errorf("upstream returned empty text")
	}
	return text, nil
}

func requestPelicanGeminiText(client *http.Client, base, apiKey, modelName, prompt string, maxTokens int) (string, error) {
	endpoint := base
	if strings.HasSuffix(base, "/v1beta") {
		endpoint = base + "/models/" + url.PathEscape(modelName) + ":generateContent"
	} else {
		endpoint = base + "/v1beta/models/" + url.PathEscape(modelName) + ":generateContent"
	}
	endpoint += "?key=" + url.QueryEscape(apiKey)
	payload := map[string]any{
		"contents": []map[string]any{{"parts": []map[string]any{{"text": prompt}}}},
	}
	if maxTokens > 0 {
		payload["generationConfig"] = map[string]any{"maxOutputTokens": maxTokens}
	}
	raw, err := pelicanPostJSON(client, endpoint, nil, payload)
	if err != nil {
		return "", err
	}
	var parsed struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := common.Unmarshal(raw, &parsed); err != nil {
		return "", fmt.Errorf("upstream returned a non-JSON body")
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", fmt.Errorf("upstream error: %s", sanitizeFingerprintError(parsed.Error.Message))
	}
	var builder strings.Builder
	for _, candidate := range parsed.Candidates {
		for _, part := range candidate.Content.Parts {
			builder.WriteString(part.Text)
		}
	}
	text := builder.String()
	if strings.TrimSpace(text) == "" {
		return "", fmt.Errorf("upstream returned empty text")
	}
	return text, nil
}

func PelicanGroups(c *gin.Context) {
	groups, err := model.ListPelicanGroups(model.PelicanGroupPreviewLimit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"groups": groups})
}

func PelicanDrawings(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "24"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))
	group := strings.TrimSpace(c.Query("group"))
	page, err := model.ListPelicanDrawings(group, limit, offset)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, page)
}

func PelicanDrawingDetail(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid drawing id")
		return
	}
	row, err := model.GetPelicanDrawing(id)
	if err != nil || row.Status != "done" || !model.IsPelicanReviewPublic(row.ReviewStatus) {
		common.ApiErrorMsg(c, "drawing not found")
		return
	}
	common.ApiSuccess(c, gin.H{"drawing": gin.H{
		"id": row.Id, "group": row.Group, "model": row.Model, "model_display": row.ModelDisplay,
		"prompt_title": row.PromptTitle, "prompt": row.Prompt, "effort": row.Effort,
		"max_tokens": row.MaxTokens, "duration_ms": row.DurationMs, "created_at": row.CreatedAt,
		"image": base64.StdEncoding.EncodeToString([]byte(row.SVG)),
	}})
}

func PelicanAdminDrawingDetail(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid drawing id")
		return
	}
	row, err := model.GetPelicanDrawing(id)
	if err != nil {
		common.ApiErrorMsg(c, "drawing not found")
		return
	}
	image := ""
	if row.Status == "done" && row.SVG != "" {
		image = base64.StdEncoding.EncodeToString([]byte(row.SVG))
	}
	common.ApiSuccess(c, gin.H{"drawing": gin.H{
		"id": row.Id, "group": row.Group, "model": row.Model, "model_display": row.ModelDisplay,
		"prompt_title": row.PromptTitle, "prompt": row.Prompt, "effort": row.Effort,
		"max_tokens": row.MaxTokens, "duration_ms": row.DurationMs, "created_at": row.CreatedAt,
		"status": row.Status, "error": row.Error, "trigger": row.Trigger,
		"review_status": row.ReviewStatus, "reviewed_at": row.ReviewedAt,
		"started_at": row.StartedAt, "finished_at": row.FinishedAt, "image": image,
	}})
}

func PelicanAdminPrompts(c *gin.Context) {
	_ = model.EnsurePelicanSeedPrompts()
	rows, err := model.ListPelicanPrompts()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"prompts": rows})
}

type pelicanPromptRequest struct {
	Title   *string `json:"title"`
	Prompt  *string `json:"prompt"`
	Enabled *bool   `json:"enabled"`
	Sort    *int    `json:"sort"`
}

func (req *pelicanPromptRequest) normalizeTitle(value string) string {
	title := strings.TrimSpace(value)
	if title == "" {
		title = "骑单车"
	}
	runes := []rune(title)
	if len(runes) > 40 {
		title = string(runes[:40])
	}
	return title
}

func PelicanAdminCreatePrompt(c *gin.Context) {
	var req pelicanPromptRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil || req.Prompt == nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	prompt := strings.TrimSpace(*req.Prompt)
	if prompt == "" || len([]rune(prompt)) > pelicanMaxPromptChars {
		common.ApiErrorMsg(c, "prompt is required and must be under 8000 characters")
		return
	}
	row := &model.PelicanPrompt{Prompt: prompt, Enabled: true}
	if req.Title != nil {
		row.Title = req.normalizeTitle(*req.Title)
	} else {
		row.Title = "骑单车"
	}
	if req.Enabled != nil {
		row.Enabled = *req.Enabled
	}
	if req.Sort != nil {
		row.Sort = *req.Sort
	} else {
		rows, _ := model.ListPelicanPrompts()
		maxSort := 0
		for _, item := range rows {
			if item.Sort > maxSort {
				maxSort = item.Sort
			}
		}
		row.Sort = maxSort + 1
	}
	if err := model.CreatePelicanPrompt(row); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"prompt": row})
}

func PelicanAdminUpdatePrompt(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid prompt id")
		return
	}
	if _, err := model.GetPelicanPrompt(id); err != nil {
		common.ApiErrorMsg(c, "prompt not found")
		return
	}
	var req pelicanPromptRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	fields := map[string]any{}
	if req.Title != nil {
		fields["title"] = req.normalizeTitle(*req.Title)
	}
	if req.Prompt != nil {
		prompt := strings.TrimSpace(*req.Prompt)
		if prompt == "" || len([]rune(prompt)) > pelicanMaxPromptChars {
			common.ApiErrorMsg(c, "prompt is required and must be under 8000 characters")
			return
		}
		fields["prompt"] = prompt
	}
	if req.Enabled != nil {
		fields["enabled"] = *req.Enabled
	}
	if req.Sort != nil {
		fields["sort"] = *req.Sort
	}
	if len(fields) == 0 {
		common.ApiErrorMsg(c, "nothing to update")
		return
	}
	if err := model.UpdatePelicanPromptFields(id, fields); err != nil {
		common.ApiError(c, err)
		return
	}
	row, _ := model.GetPelicanPrompt(id)
	common.ApiSuccess(c, gin.H{"prompt": row})
}

func PelicanAdminDeletePrompt(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid prompt id")
		return
	}
	deleted, err := model.DeletePelicanPrompt(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}

func PelicanAdminPool(c *gin.Context) {
	if err := model.EnsurePelicanSeedPools(); err != nil {
		common.ApiError(c, err)
		return
	}
	rows, err := model.ListPelicanPoolItems()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows})
}

type pelicanPoolItemRequest struct {
	Category *string `json:"category"`
	Name     *string `json:"name"`
	Hint     *string `json:"hint"`
	Unit     *string `json:"unit"`
	Enabled  *bool   `json:"enabled"`
	Sort     *int    `json:"sort"`
}

func pelicanPoolCategoryValid(category string) bool {
	switch category {
	case model.PelicanPoolCategorySubject, model.PelicanPoolCategoryStyle, model.PelicanPoolCategoryScene:
		return true
	default:
		return false
	}
}

func PelicanAdminCreatePoolItem(c *gin.Context) {
	if err := model.EnsurePelicanSeedPools(); err != nil {
		common.ApiError(c, err)
		return
	}
	var req pelicanPoolItemRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	category := ""
	if req.Category != nil {
		category = strings.TrimSpace(*req.Category)
	}
	if !pelicanPoolCategoryValid(category) {
		common.ApiErrorMsg(c, "invalid pool category")
		return
	}
	name := ""
	if req.Name != nil {
		name = strings.TrimSpace(*req.Name)
	}
	if name == "" || len([]rune(name)) > 40 {
		common.ApiErrorMsg(c, "name is required and must be under 40 characters")
		return
	}
	hint := ""
	if req.Hint != nil {
		hint = strings.TrimSpace(*req.Hint)
	}
	if len([]rune(hint)) > 160 {
		common.ApiErrorMsg(c, "hint must be under 160 characters")
		return
	}
	unit := ""
	if category == model.PelicanPoolCategorySubject {
		if req.Unit != nil {
			unit = strings.TrimSpace(*req.Unit)
		}
		if unit == "" {
			unit = "一只"
		}
		if len([]rune(unit)) > 8 {
			common.ApiErrorMsg(c, "unit must be under 8 characters")
			return
		}
	}
	rows, err := model.ListPelicanPoolItems()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	maxSort := 0
	for _, item := range rows {
		if item.Category == category {
			if strings.EqualFold(item.Name, name) {
				common.ApiErrorMsg(c, "this pool item already exists")
				return
			}
			if item.Sort > maxSort {
				maxSort = item.Sort
			}
		}
	}
	sortValue := maxSort + 1
	if req.Sort != nil {
		sortValue = *req.Sort
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	row := &model.PelicanPoolItem{
		Category: category, Name: name, Hint: hint, Unit: unit,
		Enabled: enabled, Sort: sortValue, IsBuiltin: false,
	}
	if err := model.CreatePelicanPoolItem(row); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"item": row})
}

func PelicanAdminUpdatePoolItem(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid pool item id")
		return
	}
	row, err := model.GetPelicanPoolItem(id)
	if err != nil {
		common.ApiErrorMsg(c, "pool item not found")
		return
	}
	var req pelicanPoolItemRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	fields := map[string]any{}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" || len([]rune(name)) > 40 {
			common.ApiErrorMsg(c, "name is required and must be under 40 characters")
			return
		}
		rows, err := model.ListPelicanPoolItems()
		if err != nil {
			common.ApiError(c, err)
			return
		}
		for _, item := range rows {
			if item.Id != row.Id && item.Category == row.Category && strings.EqualFold(item.Name, name) {
				common.ApiErrorMsg(c, "this pool item already exists")
				return
			}
		}
		fields["name"] = name
	}
	if req.Hint != nil {
		hint := strings.TrimSpace(*req.Hint)
		if len([]rune(hint)) > 160 {
			common.ApiErrorMsg(c, "hint must be under 160 characters")
			return
		}
		fields["hint"] = hint
	}
	if req.Unit != nil && row.Category == model.PelicanPoolCategorySubject {
		unit := strings.TrimSpace(*req.Unit)
		if unit == "" {
			unit = "一只"
		}
		if len([]rune(unit)) > 8 {
			common.ApiErrorMsg(c, "unit must be under 8 characters")
			return
		}
		fields["unit"] = unit
	}
	if req.Sort != nil {
		fields["sort"] = *req.Sort
	}
	if req.Enabled != nil {
		if !*req.Enabled && row.Enabled {
			count, err := model.CountEnabledPelicanPoolItems(row.Category)
			if err != nil {
				common.ApiError(c, err)
				return
			}
			if count <= 1 {
				common.ApiErrorMsg(c, "each prompt pool must keep at least one enabled item")
				return
			}
		}
		fields["enabled"] = *req.Enabled
	}
	if len(fields) == 0 {
		common.ApiErrorMsg(c, "nothing to update")
		return
	}
	if err := model.UpdatePelicanPoolItemFields(id, fields); err != nil {
		common.ApiError(c, err)
		return
	}
	updated, _ := model.GetPelicanPoolItem(id)
	common.ApiSuccess(c, gin.H{"item": updated})
}

func PelicanAdminDeletePoolItem(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid pool item id")
		return
	}
	row, err := model.GetPelicanPoolItem(id)
	if err != nil {
		common.ApiErrorMsg(c, "pool item not found")
		return
	}
	if row.IsBuiltin {
		common.ApiErrorMsg(c, "builtin pool items can only be disabled")
		return
	}
	if row.Enabled {
		count, err := model.CountEnabledPelicanPoolItems(row.Category)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if count <= 1 {
			common.ApiErrorMsg(c, "each prompt pool must keep at least one enabled item")
			return
		}
	}
	deleted, err := model.DeletePelicanPoolItem(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}

func PelicanAdminSettings(c *gin.Context) {
	settings, err := model.GetPelicanSettings()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"settings": settings})
}

func PelicanAdminSaveSettings(c *gin.Context) {
	var payload model.PelicanSettingsPayload
	if err := common.DecodeJson(c.Request.Body, &payload); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	if payload.IntervalMinutes < 0 {
		payload.IntervalMinutes = 0
	}
	if payload.MaxTokens < 0 {
		payload.MaxTokens = 0
	}
	effort := strings.ToLower(strings.TrimSpace(payload.Effort))
	switch effort {
	case "", "default", "low", "medium", "high", "xhigh":
	default:
		common.ApiErrorMsg(c, "invalid effort")
		return
	}
	if effort == "" {
		effort = model.PelicanDefaultEffort
	}
	seen := map[string]bool{}
	targets := make([]model.PelicanTarget, 0, len(payload.Targets))
	for _, target := range payload.Targets {
		target.Group = strings.TrimSpace(target.Group)
		target.Model = strings.TrimSpace(target.Model)
		if target.Group == "" || target.Model == "" {
			continue
		}
		key := target.Group + "\x00" + target.Model
		if seen[key] {
			continue
		}
		seen[key] = true
		if target.ModelDisplay == "" {
			target.ModelDisplay = target.Model
		}
		targets = append(targets, target)
		if len(targets) >= pelicanMaxTargets {
			break
		}
	}
	payload.Effort = effort
	payload.Targets = targets
	if err := model.SavePelicanSettings(payload); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"settings": payload})
}

func PelicanAdminRun(c *gin.Context) {
	var req struct {
		PromptId *int64 `json:"prompt_id"`
		Group    string `json:"group"`
		Model    string `json:"model"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	group := strings.TrimSpace(req.Group)
	modelName := strings.TrimSpace(req.Model)
	if group == "" || modelName == "" {
		common.ApiErrorMsg(c, "请选择要测试的分组和模型")
		return
	}
	settings, err := model.GetPelicanSettings()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var preferred int64
	if req.PromptId != nil {
		preferred = *req.PromptId
	}
	row, err := queuePelicanTarget(model.PelicanTarget{Group: group, Model: modelName}, preferred, "manual", settings)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if row == nil {
		common.ApiErrorMsg(c, "该分组和模型已有任务正在进行中，请等待完成")
		return
	}
	common.ApiSuccess(c, gin.H{"queued": 1, "drawing_id": row.Id})
}

func PelicanAdminDrawings(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	rows, err := model.ListPelicanAdminDrawings(limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"drawings": rows})
}

func PelicanAdminReviewDrawing(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid drawing id")
		return
	}
	row, err := model.GetPelicanDrawing(id)
	if err != nil || row.Status != "done" {
		common.ApiErrorMsg(c, "only completed drawings can be reviewed")
		return
	}
	var req struct {
		Decision string `json:"decision"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	var status string
	switch strings.ToLower(strings.TrimSpace(req.Decision)) {
	case "approve":
		status = model.PelicanReviewApproved
	case "reject":
		status = model.PelicanReviewRejected
	default:
		common.ApiErrorMsg(c, "invalid review decision")
		return
	}
	if err := model.UpdatePelicanDrawingFields(id, map[string]any{
		"review_status": status,
		"reviewed_at":   time.Now().Unix(),
	}); err != nil {
		common.ApiError(c, err)
		return
	}
	updated, err := model.GetPelicanDrawing(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"drawing": updated})
}

func PelicanAdminRetryDrawing(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid drawing id")
		return
	}
	row, err := model.GetPelicanDrawing(id)
	if err != nil || row.Status != "failed" {
		common.ApiErrorMsg(c, "only failed drawings can be retried")
		return
	}
	if err := model.UpdatePelicanDrawingFields(id, map[string]any{
		"status": "queued", "error": "", "duration_ms": 0, "started_at": 0, "finished_at": 0,
		"created_at": time.Now().Unix(), "svg": "",
	}); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := enqueuePelicanDrawing(id); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, gin.H{"id": id})
}

func PelicanAdminDeleteDrawing(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid drawing id")
		return
	}
	deleted, err := model.DeletePelicanDrawing(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}
