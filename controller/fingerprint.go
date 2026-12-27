package controller

// 模型指纹检测（Dubias 协议）。
//
// 页面是站内自建 UI，算法与参考库来自 lm.ikale.io 的公开静态数据：
//   - 检测器 shared_detector.bin、模型清单 bundle.json 由 /api/fingerprint/data/* 代理下发；
//   - 采样由本文件按渠道直连上游（OpenAI 兼容 / Anthropic / Gemini），不写消费日志、不扣用户额度；
//   - 评分在前端用官方 shared 算法完成，结论只回写一条公开记录。
//
// 不嵌官方页面：站点风格要统一，且记录要按本站的「分组 + 模型」口径沉淀。

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
	"github.com/klauspost/compress/zstd"
)

const (
	fingerprintDataOrigin    = "https://lm.ikale.io/data"
	fingerprintSampleTimeout = 95 * time.Second
	fingerprintMaxPrompt     = 8000
	fingerprintMaxChannels   = 2
)

type fingerprintSampleRequest struct {
	Group    string `json:"group"`
	Model    string `json:"model"`
	Prompt   string `json:"prompt"`
	Expected int    `json:"expected_count"`
}

type fingerprintSampleResult struct {
	Text      string `json:"text"`
	Model     string `json:"model"`
	ChannelId int    `json:"channel_id"`
}

type fingerprintCatalogGroup struct {
	Group  string   `json:"group"`
	Models []string `json:"models"`
}

type fingerprintRecordRequest struct {
	Group          string  `json:"group"`
	Model          string  `json:"model"`
	ModelDisplay   string  `json:"model_display"`
	Decision       string  `json:"decision"`
	Prediction     string  `json:"prediction"`
	PredictionName string  `json:"prediction_name"`
	Probability    float64 `json:"probability"`
	UsedOutputs    int     `json:"used_outputs"`
	Candidates     any     `json:"candidates"`
}

// FingerprintCatalog 返回「分组 → 可用模型」。只读能力表，不暴露渠道与密钥。
func FingerprintCatalog(c *gin.Context) {
	groupModels, err := model.GetEnabledGroupModels()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// 只列调用者自己能用到的分组：普通用户按 users.group（逗号分隔）过滤，
	// 管理员（role >= 10）才看到全站分组，免得用户选到无权使用的分组白跑一趟。
	allowed := map[string]bool{}
	role := c.GetInt("role")
	userGroup := c.GetString("group")
	if role < 10 {
		for _, item := range strings.Split(userGroup, ",") {
			item = strings.TrimSpace(item)
			if item != "" {
				allowed[item] = true
			}
		}
	}
	groups := make([]fingerprintCatalogGroup, 0, len(groupModels))
	for group, models := range groupModels {
		if group == "" || len(models) == 0 {
			continue
		}
		if role < 10 && !allowed[group] {
			continue
		}
		sort.Strings(models)
		groups = append(groups, fingerprintCatalogGroup{Group: group, Models: models})
	}
	sort.Slice(groups, func(i, j int) bool { return groups[i].Group < groups[j].Group })
	common.ApiSuccess(c, gin.H{"groups": groups})
}

// FingerprintSample 用指定分组下该模型的可用渠道发一道挑战，原样返回模型文本。
// 前端负责生成 3 道挑战与评分；本接口只做一次上游转发。
func FingerprintSample(c *gin.Context) {
	var req fingerprintSampleRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	req.Group = strings.TrimSpace(req.Group)
	req.Model = strings.TrimSpace(req.Model)
	req.Prompt = strings.TrimSpace(req.Prompt)
	if req.Group == "" || req.Model == "" || req.Prompt == "" {
		common.ApiErrorMsg(c, "group, model and prompt are required")
		return
	}
	if len(req.Prompt) > fingerprintMaxPrompt {
		common.ApiErrorMsg(c, "prompt is too long")
		return
	}
	if req.Expected < 1 || req.Expected > 1000 {
		common.ApiErrorMsg(c, "expected_count must be between 1 and 1000")
		return
	}

	channels := model.GetChannelsByGroupAndModel(req.Group, req.Model)
	if len(channels) == 0 {
		channel, err := model.GetRandomSatisfiedChannel(req.Group, req.Model, 0, nil)
		if err != nil || channel == nil {
			common.ApiErrorMsg(c, "no enabled channel serves this group and model")
			return
		}
		channels = []*model.Channel{channel}
	}

	var lastErr string
	for index, channel := range channels {
		if index >= fingerprintMaxChannels {
			break
		}
		text, upstreamModel, err := requestFingerprintSample(channel, req.Model, req.Prompt)
		if err != nil {
			lastErr = err.Error()
			continue
		}
		common.ApiSuccess(c, fingerprintSampleResult{Text: text, Model: upstreamModel, ChannelId: channel.Id})
		return
	}
	if lastErr == "" {
		lastErr = "no channel could serve the request"
	}
	common.ApiErrorMsg(c, lastErr)
}

func requestFingerprintSample(channel *model.Channel, modelName, prompt string) (string, string, error) {
	keys := channel.GetKeys()
	if len(keys) == 0 || strings.TrimSpace(keys[0]) == "" {
		return "", "", fmt.Errorf("channel %d has no key", channel.Id)
	}
	apiKey := strings.TrimSpace(keys[0])
	upstreamModel := mappedFingerprintModel(channel, modelName)
	base := strings.TrimRight(channel.GetBaseURL(), "/")
	if base == "" {
		return "", "", fmt.Errorf("channel %d has no base url", channel.Id)
	}

	client := &http.Client{
		Timeout: fingerprintSampleTimeout,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	switch channel.Type {
	case 14: // Anthropic Messages
		return requestAnthropicFingerprint(client, base, apiKey, upstreamModel, prompt)
	case 24: // Gemini generateContent
		return requestGeminiFingerprint(client, base, apiKey, upstreamModel, prompt)
	default:
		return requestOpenAIFingerprint(client, base, apiKey, upstreamModel, prompt)
	}
}

func mappedFingerprintModel(channel *model.Channel, modelName string) string {
	raw := channel.GetModelMapping()
	if raw == "" {
		return modelName
	}
	var mapping map[string]string
	if err := common.UnmarshalJsonStr(raw, &mapping); err != nil {
		return modelName
	}
	if mapped, ok := mapping[modelName]; ok && mapped != "" {
		return mapped
	}
	return modelName
}

func fingerprintEndpoint(base, suffix string) string {
	switch {
	case strings.HasSuffix(base, "/chat/completions"), strings.HasSuffix(base, "/messages"):
		return base
	case strings.HasSuffix(base, "/v1"), strings.HasSuffix(base, "/v1beta"):
		return base + suffix
	default:
		return base + "/v1" + suffix
	}
}

func requestOpenAIFingerprint(client *http.Client, base, apiKey, modelName, prompt string) (string, string, error) {
	endpoint := fingerprintEndpoint(base, "/chat/completions")
	payload := map[string]any{
		"model":      modelName,
		"messages":   []map[string]any{{"role": "user", "content": prompt}},
		"stream":     false,
		"max_tokens": 4096,
	}
	body, err := common.Marshal(payload)
	if err != nil {
		return "", "", err
	}
	request, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", "", err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Authorization", "Bearer "+apiKey)
	response, err := client.Do(request)
	if err != nil {
		return "", "", fmt.Errorf("upstream request failed: %s", sanitizeFingerprintError(err.Error()))
	}
	defer response.Body.Close()
	raw, readErr := io.ReadAll(io.LimitReader(response.Body, 4<<20))
	if readErr != nil {
		return "", "", fmt.Errorf("upstream response read failed")
	}
	if response.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("upstream HTTP %d: %s", response.StatusCode, sanitizeFingerprintError(extractUpstreamMessage(raw)))
	}
	var parsed struct {
		Model   string `json:"model"`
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
		return "", "", fmt.Errorf("upstream returned a non-JSON body")
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", "", fmt.Errorf("upstream error: %s", sanitizeFingerprintError(parsed.Error.Message))
	}
	if len(parsed.Choices) == 0 {
		return "", "", fmt.Errorf("upstream returned no choices")
	}
	text := contentToText(parsed.Choices[0].Message.Content)
	if strings.TrimSpace(text) == "" {
		return "", "", fmt.Errorf("upstream returned empty text")
	}
	return text, parsed.Model, nil
}

func requestAnthropicFingerprint(client *http.Client, base, apiKey, modelName, prompt string) (string, string, error) {
	endpoint := fingerprintEndpoint(base, "/messages")
	payload := map[string]any{
		"model":      modelName,
		"max_tokens": 8192,
		"messages":   []map[string]any{{"role": "user", "content": prompt}},
	}
	body, err := common.Marshal(payload)
	if err != nil {
		return "", "", err
	}
	request, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", "", err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("x-api-key", apiKey)
	request.Header.Set("anthropic-version", "2023-06-01")
	response, err := client.Do(request)
	if err != nil {
		return "", "", fmt.Errorf("upstream request failed: %s", sanitizeFingerprintError(err.Error()))
	}
	defer response.Body.Close()
	raw, readErr := io.ReadAll(io.LimitReader(response.Body, 4<<20))
	if readErr != nil {
		return "", "", fmt.Errorf("upstream response read failed")
	}
	if response.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("upstream HTTP %d: %s", response.StatusCode, sanitizeFingerprintError(extractUpstreamMessage(raw)))
	}
	var parsed struct {
		Model   string `json:"model"`
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := common.Unmarshal(raw, &parsed); err != nil {
		return "", "", fmt.Errorf("upstream returned a non-JSON body")
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", "", fmt.Errorf("upstream error: %s", sanitizeFingerprintError(parsed.Error.Message))
	}
	var builder strings.Builder
	for _, block := range parsed.Content {
		if block.Type == "text" && block.Text != "" {
			builder.WriteString(block.Text)
		}
	}
	text := builder.String()
	if strings.TrimSpace(text) == "" {
		return "", "", fmt.Errorf("upstream returned empty text")
	}
	return text, parsed.Model, nil
}

func requestGeminiFingerprint(client *http.Client, base, apiKey, modelName, prompt string) (string, string, error) {
	if strings.HasSuffix(base, "/v1beta") {
		base = base + "/models/" + url.PathEscape(modelName) + ":generateContent"
	} else {
		base = base + "/v1beta/models/" + url.PathEscape(modelName) + ":generateContent"
	}
	endpoint := base + "?key=" + url.QueryEscape(apiKey)
	payload := map[string]any{
		"contents":         []map[string]any{{"parts": []map[string]any{{"text": prompt}}}},
		"generationConfig": map[string]any{"maxOutputTokens": 8192},
	}
	body, err := common.Marshal(payload)
	if err != nil {
		return "", "", err
	}
	request, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", "", err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		return "", "", fmt.Errorf("upstream request failed: %s", sanitizeFingerprintError(err.Error()))
	}
	defer response.Body.Close()
	raw, readErr := io.ReadAll(io.LimitReader(response.Body, 4<<20))
	if readErr != nil {
		return "", "", fmt.Errorf("upstream response read failed")
	}
	if response.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("upstream HTTP %d: %s", response.StatusCode, sanitizeFingerprintError(extractUpstreamMessage(raw)))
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
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := common.Unmarshal(raw, &parsed); err != nil {
		return "", "", fmt.Errorf("upstream returned a non-JSON body")
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", "", fmt.Errorf("upstream error: %s", sanitizeFingerprintError(parsed.Error.Message))
	}
	var builder strings.Builder
	for _, candidate := range parsed.Candidates {
		for _, part := range candidate.Content.Parts {
			builder.WriteString(part.Text)
		}
	}
	text := builder.String()
	if strings.TrimSpace(text) == "" {
		return "", "", fmt.Errorf("upstream returned empty text")
	}
	return text, parsed.ModelVersion, nil
}

func contentToText(content any) string {
	switch value := content.(type) {
	case string:
		return value
	case []any:
		var builder strings.Builder
		for _, item := range value {
			object, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if text, ok := object["text"].(string); ok {
				builder.WriteString(text)
			}
		}
		return builder.String()
	default:
		return ""
	}
}

func extractUpstreamMessage(raw []byte) string {
	var parsed struct {
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
	}
	if err := common.Unmarshal(raw, &parsed); err != nil {
		return string(raw)
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return parsed.Error.Message
	}
	if parsed.Message != "" {
		return parsed.Message
	}
	return string(raw)
}

// sanitizeFingerprintError 截断上游报错并抹掉可能的密钥片段，避免原样回显到页面。
func sanitizeFingerprintError(message string) string {
	message = strings.TrimSpace(message)
	if len(message) > 300 {
		message = message[:300]
	}
	for _, marker := range []string{"sk-", "Bearer "} {
		if index := strings.Index(message, marker); index >= 0 {
			message = message[:index] + "[redacted]"
		}
	}
	return common.CleanErrorMessage(message)
}

// CreateFingerprintRecord 落一条公开记录。测试人只入库，不对外。
func CreateFingerprintRecord(c *gin.Context) {
	var req fingerprintRecordRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	req.Group = strings.TrimSpace(req.Group)
	req.Model = strings.TrimSpace(req.Model)
	switch req.Decision {
	case "scored", "partial", "unscorable", "not_model":
	default:
		common.ApiErrorMsg(c, "invalid decision")
		return
	}
	if req.Group == "" || req.Model == "" {
		common.ApiErrorMsg(c, "group and model are required")
		return
	}
	if req.Probability < 0 || req.Probability > 1 {
		req.Probability = 0
	}
	if req.UsedOutputs < 0 || req.UsedOutputs > 3 {
		req.UsedOutputs = 0
	}

	record := &model.FingerprintRecord{
		Group:          req.Group,
		Model:          req.Model,
		ModelDisplay:   strings.TrimSpace(req.ModelDisplay),
		Decision:       req.Decision,
		Prediction:     strings.TrimSpace(req.Prediction),
		PredictionName: strings.TrimSpace(req.PredictionName),
		Probability:    req.Probability,
		UsedOutputs:    req.UsedOutputs,
		Candidates:     model.MarshalFingerprintCandidates(req.Candidates),
		CreatedAt:      time.Now().Unix(),
		UserId:         c.GetInt("id"),
		Username:       c.GetString("username"),
	}
	if record.ModelDisplay == "" {
		record.ModelDisplay = record.Model
	}
	if err := model.CreateFingerprintRecord(record); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": record.Id})
}

// ListFingerprintRecords 公开记录：只回分组、模型、结论与候选快照。
func ListFingerprintRecords(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "30"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))
	group := strings.TrimSpace(c.Query("group"))
	modelName := strings.TrimSpace(c.Query("model"))
	records, total, err := model.ListFingerprintRecords(limit, offset, group, modelName)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"records": records, "total": total})
}

// 检测器数据代理。
//
// 上游把这些文件切成 zstd 分块（整包约 5 MB），浏览器直接拉会同时踩跨域和国内直连两个坑。
// 这里在服务端合并 + 解压，前端拿到的就是原始 shared_detector.bin，不再需要任何解压库。
// 缓存 6 小时：上游换库时 manifest 的哈希会变，最迟半天内自动跟上。

type fingerprintDetectorCache struct {
	mu       sync.Mutex
	binary   []byte
	bundle   []byte
	palette  []byte
	expireAt time.Time
}

var fingerprintDetector = &fingerprintDetectorCache{}

func (cache *fingerprintDetectorCache) fresh() bool {
	return cache.binary != nil && cache.bundle != nil && cache.palette != nil && time.Now().Before(cache.expireAt)
}

func (cache *fingerprintDetectorCache) load() ([]byte, []byte, []byte, error) {
	client := &http.Client{Timeout: 90 * time.Second}
	binary, err := func() ([]byte, error) {
		manifestBody, err := fetchFingerprintFile(client, "/manifest.json")
		if err != nil {
			return nil, err
		}
		var manifest map[string]struct {
			Parts []string `json:"parts"`
		}
		if err := common.Unmarshal(manifestBody, &manifest); err != nil {
			return nil, fmt.Errorf("detector manifest is not JSON")
		}
		e, ok := manifest["shared_detector.bin"]
		if !ok || len(e.Parts) == 0 {
			return nil, fmt.Errorf("detector manifest has no shared_detector.bin")
		}
		var packed []byte
		for _, part := range e.Parts {
			body, err := fetchFingerprintFile(client, "/chunks/"+url.PathEscape(part))
			if err != nil {
				return nil, err
			}
			packed = append(packed, body...)
		}
		r, err := zstd.NewReader(nil)
		if err != nil {
			return nil, err
		}
		defer r.Close()
		return r.DecodeAll(packed, nil)
	}()
	if err != nil {
		return nil, nil, nil, err
	}
	bundle, err := fetchFingerprintFile(client, "/bundle.json")
	if err != nil {
		return nil, nil, nil, err
	}
	palette, err := fetchManifestEntry(client, "fingerprint_palette.json")
	if err != nil {
		return nil, nil, nil, err
	}
	return binary, bundle, palette, nil
}

// fetchManifestEntry 按 manifest 分片下载并解压一个数据文件，供检测器与色图共用。
func fetchManifestEntry(client *http.Client, name string) ([]byte, error) {
	manifestBody, err := fetchFingerprintFile(client, "/manifest.json")
	if err != nil {
		return nil, err
	}
	var manifest map[string]struct {
		Parts []string `json:"parts"`
	}
	if err := common.Unmarshal(manifestBody, &manifest); err != nil {
		return nil, fmt.Errorf("detector manifest is not JSON")
	}
	entry, ok := manifest[name]
	if !ok || len(entry.Parts) == 0 {
		return nil, fmt.Errorf("detector manifest has no %s", name)
	}
	var packed []byte
	for _, part := range entry.Parts {
		body, err := fetchFingerprintFile(client, "/chunks/"+url.PathEscape(part))
		if err != nil {
			return nil, err
		}
		packed = append(packed, body...)
	}
	reader, err := zstd.NewReader(nil)
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	data, err := reader.DecodeAll(packed, nil)
	if err != nil {
		return nil, fmt.Errorf("%s chunk is not valid zstd", name)
	}
	return data, nil
}

func fetchFingerprintFile(client *http.Client, path string) ([]byte, error) {
	response, err := client.Get(fingerprintDataOrigin + path)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("detector data HTTP %d", response.StatusCode)
	}
	return io.ReadAll(io.LimitReader(response.Body, 16<<20))
}

// FingerprintDetector 返回解压后的检测器二进制。
func FingerprintDetector(c *gin.Context) {
	cache := fingerprintDetector
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if !cache.fresh() {
		binary, bundle, palette, err := cache.load()
		if err != nil {
			common.ApiErrorMsg(c, "detector data unavailable: "+err.Error())
			return
		}
		cache.binary, cache.bundle, cache.palette, cache.expireAt = binary, bundle, palette, time.Now().Add(6*time.Hour)
	}
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, "application/octet-stream", cache.binary)
}

// FingerprintBundle 返回模型清单（显示名、家族、参考回答条数）。
func FingerprintBundle(c *gin.Context) {
	cache := fingerprintDetector
	cache.mu.Lock()
	if !cache.fresh() {
		binary, bundle, palette, err := cache.load()
		if err == nil {
			cache.binary, cache.bundle, cache.palette, cache.expireAt = binary, bundle, palette, time.Now().Add(6*time.Hour)
		}
	}
	bundle := cache.bundle
	cache.mu.Unlock()
	if bundle == nil {
		common.ApiErrorMsg(c, "detector bundle unavailable")
		return
	}
	c.Header("Cache-Control", "public, max-age=3600")
	c.Data(http.StatusOK, "application/json", bundle)
}
