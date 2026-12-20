package controller

// 检测中心 · 测试区：连通性 / 工具调用 / 长上下文 / 智商（SVG 校验码）四类服务端测试。
//
// 与模型指纹（fingerprint_*.go）一样，请求由服务端按「分组 + 模型」挑渠道直连上游；
// 任务进单 worker 队列，同一时刻只跑一个测试，前端只负责提交和查看结果。
// 结果写入 fingerprint_probe_jobs，个人测试与全站测试共用一张表；
// 全站测试只公开 done 的结果，不返回测试人，点赞数公开、批评数仅管理员可见。

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"html"
	"io"
	"math"
	"net/http"
	"net/mail"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

const (
	probeTypeConnectivity = "connectivity"
	probeTypeToolCall     = "tool_call"
	probeTypeContext      = "context"
	probeTypeIQ           = "iq"

	probeQueueSize        = 128
	probeMaxActivePerUser = 4
	probeMaxEmailLen      = 254
	probeTextTimeout      = 90 * time.Second
	probeIQTimeout        = 210 * time.Second
	probeContextTimeout   = 210 * time.Second
	probeToolTimeout      = 90 * time.Second
	probeContextChars     = 1_000_000
	probeContextInTokens  = 250_000
	probeContextOutTokens = 6_250 // 输入:输出 = 40:1（每 40 个输入 token 对应 1 个输出 token）
)

type probeJobCreateRequest struct {
	Group        string `json:"group"`
	Model        string `json:"model"`
	ModelDisplay string `json:"model_display"`
	TestType     string `json:"test_type"`
	Email        string `json:"email"`
}

type probeTestResult struct {
	Passed           bool              `json:"passed"`
	Summary          string            `json:"summary"`
	Detail           string            `json:"detail,omitempty"`
	ReplyPreview     string            `json:"reply_preview,omitempty"`
	Code             string            `json:"code,omitempty"`
	CodeChecks       []probeCodeCheck  `json:"code_checks,omitempty"`
	GenerationStatus string            `json:"generation_status,omitempty"`
	ChecksumStatus   string            `json:"checksum_status,omitempty"`
	SVG              string            `json:"svg,omitempty"`
	ToolName         string            `json:"tool_name,omitempty"`
	ToolArgs         string            `json:"tool_args,omitempty"`
	Usage            *fingerprintUsage `json:"usage,omitempty"`
	DurationMs       int64             `json:"duration_ms"`
	Accepted         *bool             `json:"accepted,omitempty"`
}

type probeCodeCheck struct {
	Label  string `json:"label"`
	Found  bool   `json:"found"`
	Length int    `json:"length"`
}

var (
	probeQueue     chan int64
	probeQueueOnce sync.Once

	svgExtractRe    = regexp.MustCompile(`(?is)<svg[\s\S]*?</svg>`)
	svgScriptRe     = regexp.MustCompile(`(?is)<script[\s\S]*?</script>`)
	svgForeignRe    = regexp.MustCompile(`(?is)<foreignObject[\s\S]*?</foreignObject>`)
	svgIframeRe     = regexp.MustCompile(`(?is)<iframe[\s\S]*?</iframe>`)
	svgEventAttrRe  = regexp.MustCompile(`(?is)\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)`)
	svgJavascriptRe = regexp.MustCompile(`(?is)javascript:`)
)

func probeTestLabel(testType string) string {
	switch testType {
	case probeTypeConnectivity:
		return "连通性测试"
	case probeTypeToolCall:
		return "工具调用测试"
	case probeTypeContext:
		return "上下文测试"
	case probeTypeIQ:
		return "智商测试"
	}
	return testType
}

func isProbeTestType(value string) bool {
	switch value {
	case probeTypeConnectivity, probeTypeToolCall, probeTypeContext, probeTypeIQ:
		return true
	}
	return false
}

func randomHex(n int) string {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		// crypto/rand 失败时退化为时间值，测试本身仍可区分口令。
		for i := range buf {
			buf[i] = byte(time.Now().UnixNano() >> uint(i%8*8))
		}
	}
	return hex.EncodeToString(buf)
}

func truncateRunes(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return string(runes[:limit]) + "…"
}

// estimateProbeCosts 返回四类测试在界面弹窗里展示的费用说明。
func estimateProbeCosts(group, modelName string) map[string]gin.H {
	modelRatio, _, _ := ratio_setting.GetModelRatio(modelName)
	groupRatio := ratio_setting.GetGroupRatio(group)
	completionRatio := ratio_setting.GetCompletionRatio(modelName)
	cacheRatio, _ := ratio_setting.GetCacheRatio(modelName)
	cachedTokens := int64(math.Round(float64(probeContextInTokens) * 0.95))
	uncachedTokens := int64(probeContextInTokens) - cachedTokens
	costClover := (float64(uncachedTokens) + float64(cachedTokens)*cacheRatio +
		float64(probeContextOutTokens)*completionRatio) * modelRatio * groupRatio / common.QuotaPerUnit

	return map[string]gin.H{
		probeTypeConnectivity: {
			"test_type": probeTypeConnectivity,
			"kind":      "negligible",
			"text":      "本次测试的费用极低，可以忽略不计",
		},
		probeTypeToolCall: {
			"test_type": probeTypeToolCall,
			"kind":      "negligible",
			"text":      "本次测试的费用极低，可以忽略不计",
		},
		probeTypeContext: {
			"test_type":       probeTypeContext,
			"kind":            "estimated",
			"cost_clover":     costClover,
			"input_tokens":    probeContextInTokens,
			"output_tokens":   probeContextOutTokens,
			"cache_hit_ratio": 0.95,
			"text": fmt.Sprintf(
				"本次测试预计费用约 %.4f 🍀（输入 %d token、输出 %d token，按输入:输出 = 40:1 估算，即每 40 个输入 token 对应 1 个输出 token；输入按 95%% 缓存命中价计算）",
				costClover, probeContextInTokens, probeContextOutTokens,
			),
		},
		probeTypeIQ: {
			"test_type": probeTypeIQ,
			"kind":      "tokens",
			"text":      "本次测试预计消耗 5,000–20,000 token",
		},
		"fingerprint": {
			"test_type": "fingerprint",
			"kind":      "estimated",
			"text":      "本次测试会向上游发送 3 次真实请求（每次约 300 个数字，外加提示词），费用按所选分组与渠道的实际消耗计算",
		},
	}
}

// FingerprintProbePricing 返回当前分组 + 模型下四类测试的费用说明（登录）。
func FingerprintProbePricing(c *gin.Context) {
	group := strings.TrimSpace(c.Query("group"))
	modelName := strings.TrimSpace(c.Query("model"))
	if group == "" || modelName == "" {
		common.ApiErrorMsg(c, "group and model are required")
		return
	}
	common.ApiSuccess(c, gin.H{"tests": estimateProbeCosts(group, modelName)})
}

// CreateFingerprintProbeJob 建一条测试任务并排队（登录）。
func CreateFingerprintProbeJob(c *gin.Context) {
	var req probeJobCreateRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	req.Group = strings.TrimSpace(req.Group)
	req.Model = strings.TrimSpace(req.Model)
	req.ModelDisplay = strings.TrimSpace(req.ModelDisplay)
	req.TestType = strings.TrimSpace(req.TestType)
	req.Email = strings.TrimSpace(req.Email)
	if req.Group == "" || req.Model == "" {
		common.ApiErrorMsg(c, "group and model are required")
		return
	}
	if !isProbeTestType(req.TestType) {
		common.ApiErrorMsg(c, "invalid test_type")
		return
	}
	if req.Email != "" {
		if len(req.Email) > probeMaxEmailLen {
			common.ApiErrorMsg(c, "invalid email")
			return
		}
		parsed, err := mail.ParseAddress(req.Email)
		if err != nil || parsed.Address != req.Email || !strings.Contains(req.Email, "@") {
			common.ApiErrorMsg(c, "invalid email")
			return
		}
	}
	userId := c.GetInt("id")
	active, err := model.CountActiveFingerprintProbeJobs(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if active >= probeMaxActivePerUser {
		common.ApiErrorMsg(c, "任务队列已有进行中的测试，请等当前测试完成")
		return
	}
	if req.ModelDisplay == "" {
		req.ModelDisplay = req.Model
	}
	costs := estimateProbeCosts(req.Group, req.Model)
	costText, _ := costs[req.TestType]["text"].(string)
	now := time.Now().Unix()
	job := &model.FingerprintProbeJob{
		Group:        req.Group,
		Model:        req.Model,
		ModelDisplay: req.ModelDisplay,
		TestType:     req.TestType,
		Status:       "queued",
		CostDisplay:  costText,
		Result:       "{}",
		CreatedAt:    now,
		UserId:       userId,
		Username:     c.GetString("username"),
		Email:        req.Email,
	}
	if err := model.CreateFingerprintProbeJob(job); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := enqueueProbeJob(job.Id); err != nil {
		model.UpdateFingerprintProbeJobFields(job.Id, map[string]any{
			"status": "failed", "error": err.Error(), "finished_at": now,
		})
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, gin.H{"job": probeJobSummary(job, false, false)})
}

func StartFingerprintProbeWorkers() {
	probeQueueOnce.Do(func() {
		if err := model.RecoverInterruptedFingerprintProbeJobs(); err != nil {
			common.SysError("recover interrupted fingerprint probe jobs failed: " + err.Error())
		}
		probeQueue = make(chan int64, probeQueueSize)
		// 单 worker：保证测试串行执行，同一时间不会有两个测试并行打上游。
		go func() {
			for id := range probeQueue {
				runFingerprintProbeJob(id)
			}
		}()
		common.SysLog("fingerprint probe test worker started: 1")
	})
}

func enqueueProbeJob(id int64) error {
	StartFingerprintProbeWorkers()
	select {
	case probeQueue <- id:
		return nil
	default:
		return fmt.Errorf("测试队列已满，请稍后重试")
	}
}

func probeJobSummary(job *model.FingerprintProbeJob, isAdmin bool, personal bool) gin.H {
	result := decodeJSONField(job.Result)
	item := gin.H{
		"id":            job.Id,
		"group":         job.Group,
		"model":         job.Model,
		"model_display": job.ModelDisplay,
		"test_type":     job.TestType,
		"test_label":    probeTestLabel(job.TestType),
		"status":        job.Status,
		"cost_display":  job.CostDisplay,
		"error":         job.Error,
		"result":        result,
		"like_count":    job.LikeCount,
		"created_at":    job.CreatedAt,
		"started_at":    job.StartedAt,
		"finished_at":   job.FinishedAt,
	}
	if isAdmin {
		item["dislike_count"] = job.DislikeCount
	}
	if personal {
		item["email"] = job.Email
	}
	if job.TestType == probeTypeIQ && job.Status == "done" {
		item["render_url"] = fmt.Sprintf("/api/fingerprint/probe/jobs/%d/render", job.Id)
	}
	return item
}

// ListFingerprintProbeJobs 列表：scope=personal（本人全部任务）或 all（全站完成结果）。
func ListFingerprintProbeJobs(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "20"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))
	scope := strings.TrimSpace(c.DefaultQuery("scope", "personal"))
	personal := scope != "all"
	testType := strings.TrimSpace(c.Query("test_type"))
	group := strings.TrimSpace(c.Query("group"))
	modelName := strings.TrimSpace(c.Query("model"))
	if testType != "" && !isProbeTestType(testType) {
		common.ApiErrorMsg(c, "invalid test_type")
		return
	}
	userId := c.GetInt("id")
	isAdmin := c.GetInt("role") >= 10
	jobs, total, err := model.ListFingerprintProbeJobs(userId, personal, testType, group, modelName, limit, offset)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]gin.H, 0, len(jobs))
	for i := range jobs {
		jobs[i].UserId = 0
		jobs[i].Username = ""
		jobs[i].Email = ""
		items = append(items, probeJobSummary(&jobs[i], isAdmin && !personal, personal))
	}
	common.ApiSuccess(c, gin.H{"jobs": items, "total": total})
}

// GetFingerprintProbeJob 读单条任务详情。别人的未完成任务不可见；全站已完成结果公开。
func GetFingerprintProbeJob(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid job id")
		return
	}
	job, err := model.GetFingerprintProbeJob(id)
	if err != nil {
		common.ApiErrorMsg(c, "job not found")
		return
	}
	userId := c.GetInt("id")
	isAdmin := c.GetInt("role") >= 10
	personal := job.UserId == userId
	if !personal && !isAdmin && job.Status != "done" {
		common.ApiErrorMsg(c, "job not found")
		return
	}
	item := probeJobSummary(job, isAdmin, personal)
	if !personal {
		item["email"] = ""
	}
	common.ApiSuccess(c, gin.H{"job": item})
}

// VoteFingerprintProbeJob 给全站测试结果点赞（value=1）或批评（value=-1）。
func VoteFingerprintProbeJob(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid job id")
		return
	}
	var req struct {
		Value int `json:"value"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil || (req.Value != 1 && req.Value != -1) {
		common.ApiErrorMsg(c, "value must be 1 or -1")
		return
	}
	job, err := model.GetFingerprintProbeJob(id)
	if err != nil || job.Status != "done" {
		common.ApiErrorMsg(c, "job not found")
		return
	}
	updated, err := model.VoteFingerprintProbeJob(id, c.GetInt("id"), req.Value)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	resp := gin.H{"like_count": updated.LikeCount}
	if c.GetInt("role") >= 10 {
		resp["dislike_count"] = updated.DislikeCount
	}
	common.ApiSuccess(c, resp)
}

// DeleteFingerprintProbeJob 管理员删除一条全站测试结果（路由层 AdminAuth 兜底）。
func DeleteFingerprintProbeJob(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid job id")
		return
	}
	deleted, err := model.DeleteFingerprintProbeJob(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if deleted == 0 {
		common.ApiErrorMsg(c, "job not found")
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}

// RenderFingerprintProbe 把智商测试产出的 SVG 包在沙箱 HTML 里返回，供展示区 iframe 预览。
func RenderFingerprintProbe(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.Status(http.StatusNotFound)
		return
	}
	job, err := model.GetFingerprintProbeJob(id)
	if err != nil || job.TestType != probeTypeIQ || job.Status != "done" {
		c.Status(http.StatusNotFound)
		return
	}
	var result probeTestResult
	if err := common.UnmarshalJsonStr(job.Result, &result); err != nil || strings.TrimSpace(result.SVG) == "" {
		c.Status(http.StatusNotFound)
		return
	}
	code := strings.TrimSpace(result.Code)
	body := "<!-- verify:" + html.EscapeString(code) + " -->\n" +
		"<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\">" +
		"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
		"<style>*{box-sizing:border-box}html,body{margin:0;padding:0;width:100%;height:100%;background:#0b1220}" +
		"svg{display:block;width:100%;height:100%}</style></head><body>" +
		sanitizeProbeSVG(result.SVG) + "</body></html>"
	c.Header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("Cache-Control", "public, max-age=300")
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(body))
}

func sanitizeProbeSVG(svg string) string {
	svg = svgScriptRe.ReplaceAllString(svg, "")
	svg = svgForeignRe.ReplaceAllString(svg, "")
	svg = svgIframeRe.ReplaceAllString(svg, "")
	svg = svgEventAttrRe.ReplaceAllString(svg, "")
	svg = svgJavascriptRe.ReplaceAllString(svg, "")
	return svg
}

func extractProbeSVG(text string) string {
	match := svgExtractRe.FindString(text)
	if match == "" {
		return ""
	}
	return truncateRunesBytes(sanitizeProbeSVG(match), 800_000)
}

func truncateRunesBytes(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	cut := value[:limit]
	if index := strings.LastIndex(cut, "</svg>"); index >= 0 {
		return cut[:index+len("</svg>")]
	}
	return value
}

func probeChannels(group, modelName string) []*model.Channel {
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

// sampleProbeText 按渠道类型直连上游，返回文本、实际模型、用量和错误。
func sampleProbeText(group, modelName, prompt string, maxTokens int, timeout time.Duration) (string, string, int, *fingerprintUsage, error) {
	channels := probeChannels(group, modelName)
	if len(channels) == 0 {
		return "", "", 0, nil, fmt.Errorf("no enabled channel serves this group and model")
	}
	var lastErr string
	for _, channel := range channels {
		text, upstreamModel, usage, err := requestProbeText(channel, modelName, prompt, maxTokens, timeout)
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

func requestProbeText(channel *model.Channel, modelName, prompt string, maxTokens int, timeout time.Duration) (string, string, *fingerprintUsage, error) {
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
	if maxTokens <= 0 {
		maxTokens = 2048
	}
	client := &http.Client{
		Timeout: timeout,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	switch channel.Type {
	case 14:
		return requestProbeAnthropicText(client, base, apiKey, upstreamModel, prompt, maxTokens)
	case 24:
		return requestProbeGeminiText(client, base, apiKey, upstreamModel, prompt, maxTokens)
	default:
		return requestProbeOpenAIText(client, base, apiKey, upstreamModel, prompt, maxTokens)
	}
}

func probePostJSON(client *http.Client, endpoint string, headers map[string]string, payload any) ([]byte, error) {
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

func requestProbeOpenAIText(client *http.Client, base, apiKey, modelName, prompt string, maxTokens int) (string, string, *fingerprintUsage, error) {
	endpoint := fingerprintEndpoint(base, "/chat/completions")
	payload := map[string]any{
		"model":      modelName,
		"messages":   []map[string]any{{"role": "user", "content": prompt}},
		"stream":     false,
		"max_tokens": maxTokens,
	}
	raw, err := probePostJSON(client, endpoint, map[string]string{"Authorization": "Bearer " + apiKey}, payload)
	if err != nil {
		return "", "", nil, err
	}
	var parsed struct {
		Model   string `json:"model"`
		Choices []struct {
			Message struct {
				Content any `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage *struct {
			PromptTokens     int `json:"prompt_tokens"`
			CompletionTokens int `json:"completion_tokens"`
			TotalTokens      int `json:"total_tokens"`
		} `json:"usage"`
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
	var usage *fingerprintUsage
	if parsed.Usage != nil {
		usage = &fingerprintUsage{
			PromptTokens:     parsed.Usage.PromptTokens,
			CompletionTokens: parsed.Usage.CompletionTokens,
			TotalTokens:      parsed.Usage.TotalTokens,
		}
	}
	return text, parsed.Model, usage, nil
}

func requestProbeAnthropicText(client *http.Client, base, apiKey, modelName, prompt string, maxTokens int) (string, string, *fingerprintUsage, error) {
	endpoint := fingerprintEndpoint(base, "/messages")
	payload := map[string]any{
		"model":      modelName,
		"max_tokens": maxTokens,
		"messages":   []map[string]any{{"role": "user", "content": prompt}},
	}
	raw, err := probePostJSON(client, endpoint, map[string]string{
		"x-api-key":         apiKey,
		"anthropic-version": "2023-06-01",
	}, payload)
	if err != nil {
		return "", "", nil, err
	}
	var parsed struct {
		Model   string `json:"model"`
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Usage *struct {
			InputTokens  int `json:"input_tokens"`
			OutputTokens int `json:"output_tokens"`
		} `json:"usage"`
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
	var builder strings.Builder
	for _, block := range parsed.Content {
		if block.Type == "text" && block.Text != "" {
			builder.WriteString(block.Text)
		}
	}
	text := builder.String()
	if strings.TrimSpace(text) == "" {
		return "", "", nil, fmt.Errorf("upstream returned empty text")
	}
	var usage *fingerprintUsage
	if parsed.Usage != nil {
		usage = &fingerprintUsage{
			PromptTokens:     parsed.Usage.InputTokens,
			CompletionTokens: parsed.Usage.OutputTokens,
			TotalTokens:      parsed.Usage.InputTokens + parsed.Usage.OutputTokens,
		}
	}
	return text, parsed.Model, usage, nil
}

func requestProbeGeminiText(client *http.Client, base, apiKey, modelName, prompt string, maxTokens int) (string, string, *fingerprintUsage, error) {
	endpoint := base
	if strings.HasSuffix(base, "/v1beta") {
		endpoint = base + "/models/" + url.PathEscape(modelName) + ":generateContent"
	} else {
		endpoint = base + "/v1beta/models/" + url.PathEscape(modelName) + ":generateContent"
	}
	endpoint += "?key=" + url.QueryEscape(apiKey)
	payload := map[string]any{
		"contents":         []map[string]any{{"parts": []map[string]any{{"text": prompt}}}},
		"generationConfig": map[string]any{"maxOutputTokens": maxTokens},
	}
	raw, err := probePostJSON(client, endpoint, nil, payload)
	if err != nil {
		return "", "", nil, err
	}
	var parsed struct {
		ModelVersion string `json:"modelVersion"`
		Candidates   []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
		UsageMetadata *struct {
			PromptTokenCount     int `json:"promptTokenCount"`
			CandidatesTokenCount int `json:"candidatesTokenCount"`
			TotalTokenCount      int `json:"totalTokenCount"`
		} `json:"usageMetadata"`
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
	var builder strings.Builder
	for _, candidate := range parsed.Candidates {
		for _, part := range candidate.Content.Parts {
			builder.WriteString(part.Text)
		}
	}
	text := builder.String()
	if strings.TrimSpace(text) == "" {
		return "", "", nil, fmt.Errorf("upstream returned empty text")
	}
	var usage *fingerprintUsage
	if parsed.UsageMetadata != nil {
		usage = &fingerprintUsage{
			PromptTokens:     parsed.UsageMetadata.PromptTokenCount,
			CompletionTokens: parsed.UsageMetadata.CandidatesTokenCount,
			TotalTokens:      parsed.UsageMetadata.TotalTokenCount,
		}
	}
	return text, parsed.ModelVersion, usage, nil
}

// sampleProbeToolCall 发一段原生工具调用请求体，判断上游是否真的返回了工具调用。
func sampleProbeToolCall(group, modelName string, timeout time.Duration) (bool, string, string, string, *fingerprintUsage, error) {
	channels := probeChannels(group, modelName)
	if len(channels) == 0 {
		return false, "", "", "", nil, fmt.Errorf("no enabled channel serves this group and model")
	}
	var lastErr string
	for _, channel := range channels {
		called, toolName, toolArgs, reply, usage, err := requestProbeToolCall(channel, modelName, timeout)
		if err != nil {
			lastErr = err.Error()
			continue
		}
		return called, toolName, toolArgs, reply, usage, nil
	}
	if lastErr == "" {
		lastErr = "no channel could serve the request"
	}
	return false, "", "", "", nil, fmt.Errorf("%s", lastErr)
}

func requestProbeToolCall(channel *model.Channel, modelName string, timeout time.Duration) (bool, string, string, string, *fingerprintUsage, error) {
	keys := channel.GetKeys()
	if len(keys) == 0 || strings.TrimSpace(keys[0]) == "" {
		return false, "", "", "", nil, fmt.Errorf("channel %d has no key", channel.Id)
	}
	apiKey := strings.TrimSpace(keys[0])
	upstreamModel := mappedFingerprintModel(channel, modelName)
	base := strings.TrimRight(channel.GetBaseURL(), "/")
	if base == "" {
		return false, "", "", "", nil, fmt.Errorf("channel %d has no base url", channel.Id)
	}
	client := &http.Client{
		Timeout: timeout,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	parameters := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"city": map[string]any{"type": "string", "description": "City name, e.g. Guangzhou"},
		},
		"required": []string{"city"},
	}
	userPrompt := "What's the weather in Guangzhou right now? Call the get_weather tool with city=\"Guangzhou\"."

	switch channel.Type {
	case 14:
		endpoint := fingerprintEndpoint(base, "/messages")
		payload := map[string]any{
			"model":      upstreamModel,
			"max_tokens": 1024,
			"messages":   []map[string]any{{"role": "user", "content": userPrompt}},
			"tools": []map[string]any{{
				"name": "get_weather", "description": "Get current weather for a city", "input_schema": parameters,
			}},
		}
		raw, err := probePostJSON(client, endpoint, map[string]string{
			"x-api-key": apiKey, "anthropic-version": "2023-06-01",
		}, payload)
		if err != nil {
			return false, "", "", "", nil, err
		}
		var parsed struct {
			Content []struct {
				Type  string `json:"type"`
				Text  string `json:"text"`
				Name  string `json:"name"`
				Input any    `json:"input"`
			} `json:"content"`
			Usage *struct {
				InputTokens  int `json:"input_tokens"`
				OutputTokens int `json:"output_tokens"`
			} `json:"usage"`
		}
		if err := common.Unmarshal(raw, &parsed); err != nil {
			return false, "", "", "", nil, fmt.Errorf("upstream returned a non-JSON body")
		}
		toolName, toolArgs := "", ""
		var reply strings.Builder
		for _, block := range parsed.Content {
			if block.Type == "tool_use" && block.Name != "" {
				toolName = block.Name
				if rawArgs, err := common.Marshal(block.Input); err == nil {
					toolArgs = string(rawArgs)
				}
			}
			if block.Type == "text" && block.Text != "" {
				reply.WriteString(block.Text)
			}
		}
		var usage *fingerprintUsage
		if parsed.Usage != nil {
			usage = &fingerprintUsage{PromptTokens: parsed.Usage.InputTokens, CompletionTokens: parsed.Usage.OutputTokens,
				TotalTokens: parsed.Usage.InputTokens + parsed.Usage.OutputTokens}
		}
		return toolName != "", toolName, toolArgs, truncateRunes(reply.String(), 500), usage, nil
	case 24:
		endpoint := base
		if strings.HasSuffix(base, "/v1beta") {
			endpoint = base + "/models/" + url.PathEscape(upstreamModel) + ":generateContent"
		} else {
			endpoint = base + "/v1beta/models/" + url.PathEscape(upstreamModel) + ":generateContent"
		}
		endpoint += "?key=" + url.QueryEscape(apiKey)
		payload := map[string]any{
			"contents": []map[string]any{{"parts": []map[string]any{{"text": userPrompt}}}},
			"tools": []map[string]any{{
				"functionDeclarations": []map[string]any{{
					"name": "get_weather", "description": "Get current weather for a city", "parameters": parameters,
				}},
			}},
		}
		raw, err := probePostJSON(client, endpoint, nil, payload)
		if err != nil {
			return false, "", "", "", nil, err
		}
		var parsed struct {
			Candidates []struct {
				Content struct {
					Parts []struct {
						Text         string `json:"text"`
						FunctionCall *struct {
							Name string `json:"name"`
							Args any    `json:"args"`
						} `json:"functionCall"`
					} `json:"parts"`
				} `json:"content"`
			} `json:"candidates"`
			UsageMetadata *struct {
				PromptTokenCount     int `json:"promptTokenCount"`
				CandidatesTokenCount int `json:"candidatesTokenCount"`
				TotalTokenCount      int `json:"totalTokenCount"`
			} `json:"usageMetadata"`
		}
		if err := common.Unmarshal(raw, &parsed); err != nil {
			return false, "", "", "", nil, fmt.Errorf("upstream returned a non-JSON body")
		}
		toolName, toolArgs := "", ""
		var reply strings.Builder
		for _, candidate := range parsed.Candidates {
			for _, part := range candidate.Content.Parts {
				if part.FunctionCall != nil && part.FunctionCall.Name != "" {
					toolName = part.FunctionCall.Name
					if rawArgs, err := common.Marshal(part.FunctionCall.Args); err == nil {
						toolArgs = string(rawArgs)
					}
				}
				reply.WriteString(part.Text)
			}
		}
		var usage *fingerprintUsage
		if parsed.UsageMetadata != nil {
			usage = &fingerprintUsage{PromptTokens: parsed.UsageMetadata.PromptTokenCount,
				CompletionTokens: parsed.UsageMetadata.CandidatesTokenCount, TotalTokens: parsed.UsageMetadata.TotalTokenCount}
		}
		return toolName != "", toolName, toolArgs, truncateRunes(reply.String(), 500), usage, nil
	default:
		endpoint := fingerprintEndpoint(base, "/chat/completions")
		payload := map[string]any{
			"model":    upstreamModel,
			"messages": []map[string]any{{"role": "user", "content": userPrompt}},
			"tools": []map[string]any{{
				"type": "function",
				"function": map[string]any{
					"name": "get_weather", "description": "Get current weather for a city", "parameters": parameters,
				},
			}},
			"tool_choice": "auto",
			"stream":      false,
			"max_tokens":  1024,
		}
		raw, err := probePostJSON(client, endpoint, map[string]string{"Authorization": "Bearer " + apiKey}, payload)
		if err != nil {
			return false, "", "", "", nil, err
		}
		var parsed struct {
			Choices []struct {
				FinishReason string `json:"finish_reason"`
				Message      struct {
					Content   any `json:"content"`
					ToolCalls []struct {
						Type     string `json:"type"`
						Function struct {
							Name      string `json:"name"`
							Arguments string `json:"arguments"`
						} `json:"function"`
					} `json:"tool_calls"`
				} `json:"message"`
			} `json:"choices"`
			Usage *struct {
				PromptTokens     int `json:"prompt_tokens"`
				CompletionTokens int `json:"completion_tokens"`
				TotalTokens      int `json:"total_tokens"`
			} `json:"usage"`
		}
		if err := common.Unmarshal(raw, &parsed); err != nil {
			return false, "", "", "", nil, fmt.Errorf("upstream returned a non-JSON body")
		}
		if len(parsed.Choices) == 0 {
			return false, "", "", "", nil, fmt.Errorf("upstream returned no choices")
		}
		message := parsed.Choices[0].Message
		toolName, toolArgs := "", ""
		if len(message.ToolCalls) > 0 {
			toolName = message.ToolCalls[0].Function.Name
			toolArgs = message.ToolCalls[0].Function.Arguments
		}
		var usage *fingerprintUsage
		if parsed.Usage != nil {
			usage = &fingerprintUsage{PromptTokens: parsed.Usage.PromptTokens,
				CompletionTokens: parsed.Usage.CompletionTokens, TotalTokens: parsed.Usage.TotalTokens}
		}
		reply := contentToText(message.Content)
		return toolName != "", toolName, truncateRunes(toolArgs, 500), truncateRunes(reply, 500), usage, nil
	}
}

func buildProbeContextPrompt(codeA, codeB string) string {
	var builder strings.Builder
	builder.Grow(probeContextChars + 512)
	builder.WriteString("请仔细阅读下面约 1MB 的长文本。读完后只回答开头和中间出现的两个校验口令，格式严格为：A=<开头口令> B=<中间口令>。\n\n")
	builder.WriteString("【开头口令】")
	builder.WriteString(codeA)
	builder.WriteString("\n")
	line := "The quick brown fox jumps over the lazy dog while the calm river flows through the quiet valley. 0123456789 abcdefghijklmnopqrstuvwxyz.\n"
	half := probeContextChars / 2
	for builder.Len() < half {
		builder.WriteString(line)
	}
	builder.WriteString("\n【中间口令】")
	builder.WriteString(codeB)
	builder.WriteString("\n")
	for builder.Len() < probeContextChars {
		builder.WriteString(line)
	}
	builder.WriteString("\n</END>\n请输出：A=<开头口令> B=<中间口令>")
	return builder.String()
}

func buildProbeIQPrompt(code string) string {
	return "请手绘一张 1200×900 的「鹈鹕骑自行车」SVG 海报：一只鹈鹕骑在自行车上，结构完整、比例合理、可直接在浏览器中渲染。画面中必须清晰写入这串校验码：" +
		code + "（完整 32 位，放在画面中可见的文字里）。只输出完整 SVG 代码（以 <svg 开头、</svg> 结尾），不要任何解释或 Markdown 代码块。"
}

func runFingerprintProbeJob(id int64) {
	defer func() {
		if recovered := recover(); recovered != nil {
			common.SysError(fmt.Sprintf("fingerprint probe job %d panic: %v", id, recovered))
			_ = model.UpdateFingerprintProbeJobFields(id, map[string]any{
				"status": "failed", "error": "任务执行异常", "finished_at": time.Now().Unix(),
			})
		}
	}()

	job, err := model.GetFingerprintProbeJob(id)
	if err != nil {
		common.SysError(fmt.Sprintf("fingerprint probe job %d load failed: %v", id, err))
		return
	}
	if job.Status != "queued" {
		return
	}
	startedAt := time.Now().Unix()
	_ = model.UpdateFingerprintProbeJobFields(id, map[string]any{
		"status": "running", "started_at": startedAt, "error": "",
	})

	result, jobErr := executeProbeTest(job)
	finishedAt := time.Now().Unix()
	if jobErr != "" {
		_ = model.UpdateFingerprintProbeJobFields(id, map[string]any{
			"status": "failed", "error": jobErr, "finished_at": finishedAt,
		})
		sendProbeEmail(job, &probeTestResult{Summary: jobErr}, false)
		return
	}
	rawResult, _ := common.Marshal(result)
	_ = model.UpdateFingerprintProbeJobFields(id, map[string]any{
		"status":      "done",
		"result":      string(rawResult),
		"error":       "",
		"finished_at": finishedAt,
	})
	sendProbeEmail(job, result, true)
}

func executeProbeTest(job *model.FingerprintProbeJob) (*probeTestResult, string) {
	start := time.Now()
	switch job.TestType {
	case probeTypeConnectivity:
		text, upstreamModel, channelId, usage, err := sampleProbeText(job.Group, job.Model, "Hi!", 64, probeTextTimeout)
		if err != nil {
			return nil, err.Error()
		}
		_ = upstreamModel
		_ = channelId
		return &probeTestResult{
			Passed:       strings.TrimSpace(text) != "",
			Summary:      "上游有响应，连通性正常",
			ReplyPreview: truncateRunes(text, 500),
			Usage:        usage,
			DurationMs:   time.Since(start).Milliseconds(),
		}, ""
	case probeTypeToolCall:
		called, toolName, toolArgs, reply, usage, err := sampleProbeToolCall(job.Group, job.Model, probeToolTimeout)
		if err != nil {
			return nil, err.Error()
		}
		summary := "模型返回了工具调用"
		if !called {
			summary = "模型未返回工具调用"
		}
		return &probeTestResult{
			Passed:       called,
			Summary:      summary,
			ToolName:     toolName,
			ToolArgs:     toolArgs,
			ReplyPreview: reply,
			Usage:        usage,
			DurationMs:   time.Since(start).Milliseconds(),
		}, ""
	case probeTypeContext:
		codeA := "A-" + strings.ToUpper(randomHex(5))
		codeB := "B-" + strings.ToUpper(randomHex(5))
		prompt := buildProbeContextPrompt(codeA, codeB)
		text, _, _, usage, err := sampleProbeText(job.Group, job.Model, prompt, 256, probeContextTimeout)
		if err != nil {
			return nil, err.Error()
		}
		accepted := true
		foundA := strings.Contains(text, codeA)
		foundB := strings.Contains(text, codeB)
		passed := foundA && foundB
		summary := "渠道接受长请求，开头与中间口令均正确读回"
		if !passed {
			summary = "渠道接受长请求，但未完整读回口令"
		}
		return &probeTestResult{
			Passed:   passed,
			Summary:  summary,
			Accepted: &accepted,
			CodeChecks: []probeCodeCheck{
				{Label: "开头口令", Found: foundA, Length: len(prompt)},
				{Label: "中间口令", Found: foundB, Length: len(prompt)},
			},
			ReplyPreview: truncateRunes(text, 500),
			Usage:        usage,
			DurationMs:   time.Since(start).Milliseconds(),
		}, ""
	case probeTypeIQ:
		code := randomHex(16)
		prompt := buildProbeIQPrompt(code)
		text, _, _, usage, err := sampleProbeText(job.Group, job.Model, prompt, 8192, probeIQTimeout)
		if err != nil {
			return nil, err.Error()
		}
		svg := extractProbeSVG(text)
		generationStatus := "failed"
		checksumStatus := "missing"
		if svg != "" {
			generationStatus = "success"
			checksumStatus = "mismatch"
			if strings.Contains(strings.ToLower(svg), strings.ToLower(code)) {
				checksumStatus = "matched"
			}
		}
		passed := generationStatus == "success" && checksumStatus == "matched"
		summary := "SVG 生成成功，校验码匹配"
		switch {
		case generationStatus != "success":
			summary = "未解析到 SVG 成品"
		case checksumStatus != "matched":
			summary = "SVG 已生成，但校验码不符"
		}
		return &probeTestResult{
			Passed:           passed,
			Summary:          summary,
			Code:             code,
			GenerationStatus: generationStatus,
			ChecksumStatus:   checksumStatus,
			SVG:              svg,
			ReplyPreview:     truncateRunes(text, 500),
			Usage:            usage,
			DurationMs:       time.Since(start).Milliseconds(),
		}, ""
	}
	return nil, "unsupported test type"
}

func sendProbeEmail(job *model.FingerprintProbeJob, result *probeTestResult, completed bool) {
	if job == nil || strings.TrimSpace(job.Email) == "" {
		return
	}
	statusText := "失败"
	if completed {
		statusText = "完成"
		if !result.Passed {
			statusText = "完成（未通过）"
		}
	}
	subject := fmt.Sprintf("检测中心测试报告 #%d · %s", job.Id, probeTestLabel(job.TestType))
	body := fmt.Sprintf(
		"<p>分组：%s<br>模型：%s<br>测试：%s<br>状态：%s</p><p>%s</p>",
		html.EscapeString(job.Group), html.EscapeString(job.Model), html.EscapeString(probeTestLabel(job.TestType)),
		html.EscapeString(statusText), html.EscapeString(result.Summary),
	)
	if err := common.SendEmail(subject, job.Email, body); err != nil {
		common.SysError(fmt.Sprintf("fingerprint probe job %d email failed: %v", job.Id, err))
	}
}
