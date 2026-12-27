package controller

// 指纹检测的服务端任务队列。
//
// 形态：前端只提交「分组 + 模型 + 三条挑战」，建一条 job 后立刻返回；
// 采样与评分都在这里排队执行，浏览器只轮询进度，不再参与计算。
//
// 这样做的原因：
//   - 页面关掉也能跑完，用户不需要守着；
//   - 同一渠道不会被多用户并发打爆（worker 数量与任务内并发都受控）；
//   - 评分口径只有一份（pkg/fingerprint），前端与后端不会算出两个结论。

import (
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/fingerprint"

	"github.com/gin-gonic/gin"
)

const (
	fingerprintJobWorkers       = 2
	fingerprintJobQueueSize     = 512
	fingerprintJobMaxActive     = 2
	fingerprintJobMaxChallenges = 3
	fingerprintJobMinExpected   = 200
	fingerprintJobMaxExpected   = 400
	fingerprintJobSampleTimeout = 150 * time.Second
)

type fingerprintChallenge struct {
	Id            string `json:"id"`
	Prompt        string `json:"prompt"`
	ExpectedCount int    `json:"expected_count"`
}

type fingerprintJobSample struct {
	Index         int               `json:"index"`
	Prompt        string            `json:"prompt"`
	ExpectedCount int               `json:"expected_count"`
	Status        string            `json:"status"`
	Text          string            `json:"text,omitempty"`
	Model         string            `json:"model,omitempty"`
	ChannelId     int               `json:"channel_id,omitempty"`
	ParsedNumbers int               `json:"parsed_numbers"`
	Error         string            `json:"error,omitempty"`
	Usage         *fingerprintUsage `json:"usage,omitempty"`
}

type fingerprintJobCreateRequest struct {
	Group        string                 `json:"group"`
	Model        string                 `json:"model"`
	ModelDisplay string                 `json:"model_display"`
	Challenges   []fingerprintChallenge `json:"challenges"`
}

var (
	fingerprintJobQueue     chan int64
	fingerprintJobQueueOnce sync.Once
	fingerprintArtifactMu   sync.Mutex
	fingerprintArtifactArt  *fingerprint.Artifact
	fingerprintArtifactBank *fingerprint.Bank
	fingerprintArtifactAt   time.Time
	fingerprintArtifactErr  error
)

// StartFingerprintJobWorkers 启动队列。进程重启后把遗留的 running 标成失败。
func StartFingerprintJobWorkers() {
	fingerprintJobQueueOnce.Do(func() {
		if err := model.RecoverInterruptedFingerprintJobs(); err != nil {
			common.SysError("recover interrupted fingerprint jobs failed: " + err.Error())
		}
		fingerprintJobQueue = make(chan int64, fingerprintJobQueueSize)
		for index := 0; index < fingerprintJobWorkers; index++ {
			go fingerprintJobWorker(index)
		}
		common.SysLog(fmt.Sprintf("fingerprint job workers started: %d", fingerprintJobWorkers))
	})
}

func fingerprintJobWorker(index int) {
	for id := range fingerprintJobQueue {
		runFingerprintJob(id)
	}
	common.SysError(fmt.Sprintf("fingerprint job worker %d exited", index))
}

func enqueueFingerprintJob(id int64) error {
	StartFingerprintJobWorkers()
	select {
	case fingerprintJobQueue <- id:
		return nil
	default:
		return fmt.Errorf("任务队列已满，请稍后重试")
	}
}

// CreateFingerprintJob 建任务并入队。三条挑战由前端生成后带上来，服务端只校验长度与格式。
func CreateFingerprintJob(c *gin.Context) {
	var req fingerprintJobCreateRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	req.Group = strings.TrimSpace(req.Group)
	req.Model = strings.TrimSpace(req.Model)
	req.ModelDisplay = strings.TrimSpace(req.ModelDisplay)
	if req.Group == "" || req.Model == "" {
		common.ApiErrorMsg(c, "group and model are required")
		return
	}
	if len(req.Challenges) == 0 || len(req.Challenges) > fingerprintJobMaxChallenges {
		common.ApiErrorMsg(c, "challenges must be 1 to 3 items")
		return
	}
	for index := range req.Challenges {
		item := &req.Challenges[index]
		item.Prompt = strings.TrimSpace(item.Prompt)
		if item.Prompt == "" || len(item.Prompt) > fingerprintMaxPrompt {
			common.ApiErrorMsg(c, "invalid challenge prompt")
			return
		}
		if item.ExpectedCount < fingerprintJobMinExpected || item.ExpectedCount > fingerprintJobMaxExpected {
			common.ApiErrorMsg(c, "invalid challenge expected_count")
			return
		}
		if item.Id == "" {
			item.Id = fmt.Sprintf("probe-%d", index+1)
		}
	}

	active, err := model.CountActiveFingerprintJobs(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if active >= fingerprintJobMaxActive {
		common.ApiErrorMsg(c, fmt.Sprintf("同时最多 %d 个任务，请等当前任务完成", fingerprintJobMaxActive))
		return
	}

	challenges := make([]fingerprintJobSample, len(req.Challenges))
	for index, item := range req.Challenges {
		challenges[index] = fingerprintJobSample{
			Index: index, Prompt: item.Prompt, ExpectedCount: item.ExpectedCount, Status: "pending",
		}
	}
	rawChallenges, _ := common.Marshal(req.Challenges)
	rawSamples, _ := common.Marshal(challenges)

	job := &model.FingerprintJob{
		Group:        req.Group,
		Model:        req.Model,
		ModelDisplay: req.ModelDisplay,
		Status:       "queued",
		Stage:        "queued",
		Challenges:   string(rawChallenges),
		Samples:      string(rawSamples),
		CreatedAt:    time.Now().Unix(),
		UserId:       c.GetInt("id"),
		Username:     c.GetString("username"),
	}
	if job.ModelDisplay == "" {
		job.ModelDisplay = job.Model
	}
	if err := model.CreateFingerprintJob(job); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := enqueueFingerprintJob(job.Id); err != nil {
		model.UpdateFingerprintJobFields(job.Id, map[string]any{
			"status": "failed", "stage": "finished", "error": common.CleanErrorMessage(err.Error()), "finished_at": time.Now().Unix(),
		})
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, gin.H{"job": job})
}

// GetFingerprintJob 读任务状态。公开字段，不含测试人。
func GetFingerprintJob(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid job id")
		return
	}
	job, err := model.GetFingerprintJob(id)
	if err != nil {
		common.ApiErrorMsg(c, "job not found")
		return
	}
	samplesRaw := overlayFingerprintLive(job)
	samples := fingerprintJobSamplesFrom(samplesRaw)
	common.ApiSuccess(c, gin.H{
		"job":         job,
		"samples":     samplesRaw,
		"analysis":    decodeJSONField(job.Analysis),
		"usage_total": fingerprintUsageTotal(samples),
	})
}

// ListFingerprintJobs 公开任务列表：哪个分组哪个模型、什么时候测、结论是什么。
func ListFingerprintJobs(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "20"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))
	group := strings.TrimSpace(c.Query("group"))
	modelName := strings.TrimSpace(c.Query("model"))
	jobs, total, err := model.ListFingerprintJobs(limit, offset, group, modelName)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// 列表只给摘要：三条回答动辄几十 KB，翻页时没必要背下来。
	type fingerprintJobSummary struct {
		Id           int64    `json:"id"`
		Group        string   `json:"group"`
		Model        string   `json:"model"`
		ModelDisplay string   `json:"model_display"`
		Status       string   `json:"status"`
		Stage        string   `json:"stage"`
		Progress     int      `json:"progress"`
		RecordId     int64    `json:"record_id"`
		Error        string   `json:"error"`
		CreatedAt    int64    `json:"created_at"`
		StartedAt    int64    `json:"started_at"`
		FinishedAt   int64    `json:"finished_at"`
		Decision     string   `json:"decision"`
		Prediction   string   `json:"prediction"`
		PredictionNm string   `json:"prediction_name"`
		Probability  float64  `json:"probability"`
		UsedOutputs  int      `json:"used_outputs"`
		Palette      []string `json:"palette"`
	}
	summary := make([]fingerprintJobSummary, 0, len(jobs))
	for _, job := range jobs {
		item := fingerprintJobSummary{
			Id: job.Id, Group: job.Group, Model: job.Model, ModelDisplay: job.ModelDisplay,
			Status: job.Status, Stage: job.Stage, Progress: job.Progress, RecordId: job.RecordId,
			Error: job.Error, CreatedAt: job.CreatedAt, StartedAt: job.StartedAt, FinishedAt: job.FinishedAt,
		}
		// 正在跑的任务进度只在内存里最准，列表也顺手覆盖一下。
		if raw, ok := fingerprintLiveJobs.Load(job.Id); ok {
			if live, ok := raw.(*fingerprintLiveJob); ok {
				if progress := live.progress(); progress > item.Progress {
					item.Progress = progress
				}
			}
		}
		if job.Analysis != "" {
			var analysis fingerprint.Analysis
			if err := common.Unmarshal([]byte(job.Analysis), &analysis); err == nil {
				item.Decision = analysis.Decision
				item.Prediction = analysis.Prediction
				item.PredictionNm = analysis.PredictionName
				item.Probability = probabilityValue(analysis.Probability)
				item.UsedOutputs = analysis.UsedOutputs
				item.Palette = analysis.Palette
			}
		}
		summary = append(summary, item)
	}
	common.ApiSuccess(c, gin.H{"jobs": summary, "total": total})
}

// DeleteFingerprintJob 管理员删除一条检测记录（连同 record 表的结论行）。
//
// 记录本身对所有登录用户可见，删除入口只给管理员：按钮由前端按角色隐藏，
// 真正的门禁在路由层（AdminAuth），前端隐藏不能当作权限控制。
func DeleteFingerprintJob(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid job id")
		return
	}
	deleted, err := model.DeleteFingerprintJobs([]int64{id})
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

type fingerprintJobDeleteRequest struct {
	Ids []int64 `json:"ids"`
}

// DeleteFingerprintJobs 管理员批量删除检测记录，供清理跑废的任务用。
func DeleteFingerprintJobs(c *gin.Context) {
	var req fingerprintJobDeleteRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	if len(req.Ids) == 0 || len(req.Ids) > 200 {
		common.ApiErrorMsg(c, "ids must be 1 to 200 items")
		return
	}
	unique := make([]int64, 0, len(req.Ids))
	seen := make(map[int64]struct{}, len(req.Ids))
	for _, id := range req.Ids {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		unique = append(unique, id)
	}
	if len(unique) == 0 {
		common.ApiErrorMsg(c, "invalid job ids")
		return
	}
	deleted, err := model.DeleteFingerprintJobs(unique)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}

// loadFingerprintArtifacts 解析检测器与参考库并缓存 6 小时，与下发接口共用同一份缓存。
func loadFingerprintArtifacts() (*fingerprint.Artifact, *fingerprint.Bank, error) {
	fingerprintArtifactMu.Lock()
	defer fingerprintArtifactMu.Unlock()
	if fingerprintArtifactArt != nil && fingerprintArtifactBank != nil &&
		fingerprintArtifactErr == nil && time.Since(fingerprintArtifactAt) < 6*time.Hour {
		return fingerprintArtifactArt, fingerprintArtifactBank, nil
	}
	binary, bundleRaw, _, err := fingerprintDetectorRaw()
	if err != nil {
		fingerprintArtifactErr = err
		return nil, nil, err
	}
	artifact, err := fingerprint.DecodeArtifact(binary)
	if err != nil {
		fingerprintArtifactErr = err
		return nil, nil, err
	}
	var bank fingerprint.Bank
	if err := common.Unmarshal(bundleRaw, &bank); err != nil {
		fingerprintArtifactErr = fmt.Errorf("bundle 解析失败: %w", err)
		return nil, nil, fingerprintArtifactErr
	}
	fingerprintArtifactArt, fingerprintArtifactBank = artifact, &bank
	fingerprintArtifactAt, fingerprintArtifactErr = time.Now(), nil
	return artifact, &bank, nil
}

// fingerprintDetectorRaw 复用下发接口的缓存，避免重复向上游拉 5 MB。
func fingerprintDetectorRaw() ([]byte, []byte, []byte, error) {
	cache := fingerprintDetector
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if !cache.fresh() {
		binary, bundle, palette, err := cache.load()
		if err != nil {
			return nil, nil, nil, err
		}
		cache.binary, cache.bundle, cache.palette, cache.expireAt = binary, bundle, palette, time.Now().Add(6*time.Hour)
	}
	return cache.binary, cache.bundle, cache.palette, nil
}

func runFingerprintJob(id int64) {
	defer func() {
		if recovered := recover(); recovered != nil {
			common.SysError(fmt.Sprintf("fingerprint job %d panic: %v", id, recovered))
			model.UpdateFingerprintJobFields(id, map[string]any{
				"status": "failed", "stage": "finished", "error": "任务执行异常",
				"finished_at": time.Now().Unix(),
			})
		}
	}()

	job, err := model.GetFingerprintJob(id)
	if err != nil {
		common.SysError(fmt.Sprintf("fingerprint job %d load failed: %v", id, err))
		return
	}
	if job.Status != "queued" {
		return
	}

	started := time.Now().Unix()
	model.UpdateFingerprintJobFields(id, map[string]any{
		"status": "running", "stage": "sampling", "progress": 5, "started_at": started, "error": "",
	})

	var challenges []fingerprintChallenge
	if err := common.Unmarshal([]byte(job.Challenges), &challenges); err != nil || len(challenges) == 0 {
		finishFingerprintJob(id, "failed", "挑战参数损坏，请重新提交", nil, 0)
		return
	}

	samples := make([]fingerprintJobSample, len(challenges))
	for index, item := range challenges {
		samples[index] = fingerprintJobSample{
			Index: index, Prompt: item.Prompt, ExpectedCount: item.ExpectedCount, Status: "running",
		}
	}
	_ = updateFingerprintJobSamples(id, samples)

	// 内存态负责流式正文与连续进度，结束时整条删掉。
	live := newFingerprintLiveJob(id, challenges)
	defer dropFingerprintLiveJob(id)

	outputs := make([]fingerprint.Output, 0, len(challenges))
	for index, item := range challenges {
		// 先把这一条标成 running，前端立刻能看到在跑哪一条。
		samples[index].Status = "running"
		_ = updateFingerprintJobSamples(id, samples)

		text, upstreamModel, channelId, usage, sampleErr := sampleFingerprintOnceStreaming(job.Group, job.Model, item.Prompt, live, index)
		if sampleErr != nil {
			samples[index].Status = "failed"
			samples[index].Error = sampleErr.Error()
			live.finish(index, "failed", sampleErr.Error(), "", 0, nil)
		} else {
			parsed := len(fingerprint.ParseNumbers(text))
			samples[index].Status = "done"
			samples[index].Text = text
			samples[index].Model = upstreamModel
			samples[index].ChannelId = channelId
			samples[index].ParsedNumbers = parsed
			samples[index].Usage = usage
			live.finish(index, "done", "", text, parsed, usage)
			outputs = append(outputs, fingerprint.Output{Text: text, ExpectedCount: item.ExpectedCount})
		}
		_ = updateFingerprintJobSamples(id, samples)
		model.UpdateFingerprintJobFields(id, map[string]any{"progress": live.progress()})
	}

	if len(outputs) == 0 {
		finishFingerprintJob(id, "failed", "三条挑战全部采样失败，请检查该模型的渠道", samples, 0)
		return
	}

	model.UpdateFingerprintJobFields(id, map[string]any{"stage": "scoring", "progress": 85})

	artifact, bank, err := loadFingerprintArtifacts()
	if err != nil {
		finishFingerprintJob(id, "failed", "检测器数据不可用: "+err.Error(), samples, 0)
		return
	}
	analysis, err := fingerprint.Analyze(outputs, bank, artifact, true)
	if err != nil {
		finishFingerprintJob(id, "failed", "评分失败: "+err.Error(), samples, 0)
		return
	}
	// 指纹色图：色格由数字指纹决定，算好随结论一起存，前端直接画。
	_, _, paletteJSON, palErr := fingerprintDetectorRaw()
	if palErr == nil && len(paletteJSON) > 0 {
		if cells, cellErr := fingerprint.PaletteCellsFromJSON(paletteJSON, outputs); cellErr == nil && len(cells) > 0 {
			analysis.Palette = cells
		} else if cellErr != nil {
			common.SysError(fmt.Sprintf("fingerprint job %d palette failed: %v", id, cellErr))
		}
	}
	analysisJSON, _ := common.Marshal(analysis)

	record := &model.FingerprintRecord{
		Group:          job.Group,
		Model:          job.Model,
		ModelDisplay:   job.ModelDisplay,
		Decision:       analysis.Decision,
		Prediction:     analysis.Prediction,
		PredictionName: analysis.PredictionName,
		Probability:    probabilityValue(analysis.Probability),
		UsedOutputs:    analysis.UsedOutputs,
		Candidates:     model.MarshalFingerprintCandidates(analysis.Results),
		Palette:        model.MarshalFingerprintCandidates(analysis.Palette),
		CreatedAt:      time.Now().Unix(),
		UserId:         job.UserId,
		Username:       job.Username,
	}
	if err := model.CreateFingerprintRecord(record); err != nil {
		common.SysError(fmt.Sprintf("fingerprint job %d write record failed: %v", id, err))
	}

	model.UpdateFingerprintJobFields(id, map[string]any{
		"status": "done", "stage": "finished", "progress": 100,
		"analysis": string(analysisJSON), "record_id": record.Id,
		"finished_at": time.Now().Unix(),
	})
}

// decodeJSONField 把库存的 JSON 文本还原成对象，空值给 null，前端不用再 parse 一次。
func decodeJSONField(raw string) any {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "[]" {
		return []any{}
	}
	if raw == "{}" {
		return nil
	}
	var value any
	if err := common.Unmarshal([]byte(raw), &value); err != nil {
		return nil
	}
	return value
}

// fingerprintJobSamplesFrom 把接口返回的 samples 再收敛成结构体，仅用于汇总用量。
func fingerprintJobSamplesFrom(raw any) []fingerprintJobSample {
	list, ok := raw.([]any)
	if !ok {
		return nil
	}
	out := make([]fingerprintJobSample, 0, len(list))
	for _, item := range list {
		object, ok := item.(map[string]any)
		if !ok {
			continue
		}
		sample := fingerprintJobSample{}
		if value, ok := object["usage"].(map[string]any); ok {
			sample.Usage = &fingerprintUsage{
				PromptTokens:     intFromAny(value["prompt_tokens"]),
				CompletionTokens: intFromAny(value["completion_tokens"]),
				TotalTokens:      intFromAny(value["total_tokens"]),
			}
		}
		out = append(out, sample)
	}
	return out
}

func intFromAny(value any) int {
	switch typed := value.(type) {
	case float64:
		return int(typed)
	case int:
		return typed
	case int64:
		return int(typed)
	}
	return 0
}

func probabilityValue(value *float64) float64 {
	if value == nil || *value < 0 || *value > 1 {
		return 0
	}
	return *value
}

func updateFingerprintJobSamples(id int64, samples []fingerprintJobSample) error {
	raw, err := common.Marshal(samples)
	if err != nil {
		return err
	}
	return model.UpdateFingerprintJobFields(id, map[string]any{"samples": string(raw)})
}

func finishFingerprintJob(id int64, status, message string, samples []fingerprintJobSample, used int) {
	fields := map[string]any{
		"status": status, "stage": "finished", "error": common.CleanErrorMessage(message), "finished_at": time.Now().Unix(),
	}
	if len(samples) > 0 {
		raw, _ := common.Marshal(samples)
		fields["samples"] = string(raw)
	}
	_ = model.UpdateFingerprintJobFields(id, fields)
}

// sampleFingerprintOnce 按分组挑可用渠道，取第一条成功的结果。
// 与 /sample 接口共用同一套上游请求实现，不写消费日志、不扣用户额度。
func sampleFingerprintOnce(group, modelName, prompt string) (string, string, int, error) {
	channels := model.GetChannelsByGroupAndModel(group, modelName)
	if len(channels) == 0 {
		channel, err := model.GetRandomSatisfiedChannel(group, modelName, 0, nil)
		if err != nil || channel == nil {
			return "", "", 0, fmt.Errorf("no enabled channel serves this group and model")
		}
		channels = []*model.Channel{channel}
	}
	var lastErr string
	for index, channel := range channels {
		if index >= fingerprintMaxChannels {
			break
		}
		text, upstreamModel, err := requestFingerprintSample(channel, modelName, prompt)
		if err != nil {
			lastErr = err.Error()
			continue
		}
		return text, upstreamModel, channel.Id, nil
	}
	if lastErr == "" {
		lastErr = "no channel could serve the request"
	}
	return "", "", 0, fmt.Errorf("%s", lastErr)
}
