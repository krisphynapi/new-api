package controller

import (
	"bytes"
	"context"
	"crypto/md5"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

// imageTaskInternalBase worker 调用本服务自身 /v1 接口的地址（进程内，回环即可）。
// 可用 IMAGE_TASK_INTERNAL_BASE 覆盖；默认回环，避免依赖容器名（迁移后容器名可能变化）。
var imageTaskInternalBase = func() string {
	if v := strings.TrimSpace(os.Getenv("IMAGE_TASK_INTERNAL_BASE")); v != "" {
		return strings.TrimRight(v, "/")
	}
	return "http://127.0.0.1:3000"
}()

type imageTaskCreateRequest struct {
	MediaType string `json:"media_type"` // image / audio / video
	Group     string `json:"group"`
	TokenId   int    `json:"token_id"`
	TaskType  string `json:"task_type"`
	Model     string `json:"model"`
	Prompt    string `json:"prompt"`
	Size      string `json:"size"`
	Quality   string `json:"quality"`
	N         int    `json:"n"`
	// 音频（TTS）相关
	Text   string `json:"text"`
	Voice  string `json:"voice"`
	Format string `json:"format"`
	// 视频相关（spec 174）：时长/分辨率，OpenAI /v1/videos 语义。
	Seconds    int    `json:"seconds"`
	Resolution string `json:"resolution"`
	// 参考图（spec 246）：图生图 / 参考图生成。
	// 每项是图片 URL 或 data:base64 字符串。
	ReferenceImages []string `json:"reference_images"`
	// 蒙版图（spec 246）：局部重绘，data:base64 或 URL。
	MaskImage string `json:"mask_image"`
	// 随机种子（spec 249）：复现同一次生成。
	Seed string `json:"seed"`
}

// GetGroupMediaModels lists the models of the selected group that some enabled
// channel can actually serve for the requested media kind. A chat model never
// appears in the image picker, and a video model whose name carries no media
// word (MiniMax-H3, doubao-seedance-*) still does. Task compatibility and key
// permissions are checked again when submitting a task.
func GetGroupMediaModels(c *gin.Context) {
	group := strings.TrimSpace(c.Query("group"))
	userId := c.GetInt("id")
	if userId <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "未登录"})
		return
	}
	mediaType := strings.TrimSpace(c.DefaultQuery("type", "image"))
	if group == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "group is required"})
		return
	}
	if !ratio_setting.IsMediaTag(mediaType) {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "未知的媒体类型"})
		return
	}
	if !playgroundGroupAllowedForUser(c, userId, group) {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "无权访问该分组"})
		return
	}
	models := mediaModelsForKind(group, mediaType)
	sort.Strings(models)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": models, "tagged": true})
}

// GetMediaGroups lists the user-visible groups that have at least one enabled
// channel serving the requested media kind. Groups outside the user's usable
// set are never offered, and a group with no image/video capability is hidden
// instead of failing only after submission.
func GetMediaGroups(c *gin.Context) {
	mediaType := strings.TrimSpace(c.DefaultQuery("type", "image"))
	if !ratio_setting.IsMediaTag(mediaType) {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "未知的媒体类型"})
		return
	}
	userId := c.GetInt("id")
	if userId <= 0 {
		c.JSON(http.StatusOK, gin.H{"success": true, "data": []string{}})
		return
	}
	userGroup, err := model.GetUserGroup(userId, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	usable := service.GetUsableGroupsForRole(userGroup, c.GetInt("role"))
	groups := make([]string, 0, len(usable))
	for name := range usable {
		if name == "auto" {
			continue
		}
		if len(mediaModelsForKind(name, mediaType)) > 0 {
			groups = append(groups, name)
		}
	}
	sort.Strings(groups)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": groups})
}

// mediaModelsForKind filters a group's models by the media kind. Image and
// video are decided structurally (channel capability); audio has no endpoint
// type or host protocol in this host, so it keeps the classifier that the TTS
// pages already use.
func mediaModelsForKind(group, mediaType string) []string {
	if mediaType == string(model.MediaKindAudio) {
		models := make([]string, 0)
		for _, name := range model.GetGroupEnabledModels(group) {
			if perfmetrics.ClassifyModelType(name) == "audio" {
				models = append(models, name)
			}
		}
		return models
	}
	return model.GroupMediaModels(group, model.MediaKind(mediaType))
}

// playgroundGroupAllowedForUser reports whether the group is inside the user's
// usable set. Administrators may use every real group, matching the playground
// distributor and the user-model endpoint.
func playgroundGroupAllowedForUser(c *gin.Context, userId int, group string) bool {
	userGroup, err := model.GetUserGroup(userId, false)
	if err != nil {
		return false
	}
	_, ok := service.GetUsableGroupsForRole(userGroup, c.GetInt("role"))[group]
	return ok
}

// GetGroupMediaVoices 代理上游音色列表，供媒体页音频处理选择音色。
func GetGroupMediaVoices(c *gin.Context) {
	group := strings.TrimSpace(c.Query("group"))
	modelName := strings.TrimSpace(c.Query("model"))
	if group == "" || modelName == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "group and model are required"})
		return
	}
	if !mediaTaskModelMatches(modelName, "audio") {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "所选模型不支持音频任务"})
		return
	}
	channel, err := model.GetRandomSatisfiedChannel(group, modelName, 0, nil)
	if err != nil || channel == nil {
		c.JSON(http.StatusOK, gin.H{"success": true, "data": []any{}})
		return
	}
	base := strings.TrimRight(strings.TrimSpace(channel.GetBaseURL()), "/")
	base = strings.TrimSuffix(base, "/v1")
	keys := strings.Split(channel.Key, "\n")
	key := ""
	if len(keys) > 0 {
		key = strings.TrimSpace(keys[0])
	}
	if base == "" || key == "" {
		c.JSON(http.StatusOK, gin.H{"success": true, "data": []any{}})
		return
	}
	req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, base+"/v1/voices", nil)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"success": false, "message": err.Error()})
		return
	}
	req.Header.Set("Authorization", "Bearer "+key)
	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"success": false, "message": err.Error()})
		return
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode != http.StatusOK {
		c.JSON(http.StatusBadGateway, gin.H{"success": false, "message": "上游音色列表失败"})
		return
	}
	var payload struct {
		Voices []struct {
			Id       string `json:"id"`
			Name     string `json:"name"`
			Language string `json:"language"`
			Gender   string `json:"gender"`
			Model    string `json:"model"`
		} `json:"voices"`
	}
	if err := common.Unmarshal(raw, &payload); err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"success": false, "message": "音色列表解析失败"})
		return
	}
	out := make([]gin.H, 0, len(payload.Voices))
	for _, v := range payload.Voices {
		if v.Model != "" && !strings.EqualFold(v.Model, modelName) {
			continue
		}
		out = append(out, gin.H{
			"id": v.Id, "name": v.Name, "language": v.Language,
			"gender": v.Gender, "model": v.Model,
		})
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": out})
}

// CreateImageTask persists an offline image task. The task is queued in the DB
// and executed asynchronously by the image_task_poll worker; the user can leave
// the page and come back later for the result.
func CreateImageTask(c *gin.Context) {
	userId := c.GetInt("id")
	if userId == 0 {
		c.JSON(401, gin.H{"error": gin.H{"message": "未登录", "type": "auth_error"}})
		return
	}

	var req imageTaskCreateRequest
	if err := common.UnmarshalBodyReusable(c, &req); err != nil {
		c.JSON(400, gin.H{"error": gin.H{"message": "无效的请求体"}})
		return
	}

	mediaType := strings.TrimSpace(req.MediaType)
	if mediaType != "audio" && mediaType != "video" {
		mediaType = "image"
	}

	if req.TokenId == 0 {
		c.JSON(400, gin.H{"error": gin.H{"message": "请选择密钥"}})
		return
	}
	if req.Model == "" {
		c.JSON(400, gin.H{"error": gin.H{"message": "请选择模型"}})
		return
	}
	if mediaType == "audio" {
		if strings.TrimSpace(req.Text) == "" {
			c.JSON(400, gin.H{"error": gin.H{"message": "请输入要合成的文本"}})
			return
		}
	} else if req.Prompt == "" {
		c.JSON(400, gin.H{"error": gin.H{"message": "请输入提示词"}})
		return
	}
	if mediaType == "video" {
		if req.Seconds <= 0 || req.Seconds > 60 {
			req.Seconds = 5
		}
		if req.N != 1 {
			req.N = 1
		}
	}
	if req.N <= 0 || req.N > 4 {
		req.N = 1
	}
	if req.TaskType == "" {
		req.TaskType = "generate"
	}

	// Validate the token belongs to this user and is enabled.
	token, err := model.GetTokenByIds(req.TokenId, userId)
	if err != nil {
		c.JSON(400, gin.H{"error": gin.H{"message": "密钥不存在或无权使用"}})
		return
	}
	if token.Status != 1 {
		c.JSON(400, gin.H{"error": gin.H{"message": "密钥已禁用"}})
		return
	}
	if req.Group == "" {
		req.Group = token.Group
	}
	if req.Group == "" {
		req.Group = "default"
	}
	if !mediaTaskModelMatches(req.Model, mediaType) {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"message": "所选模型与任务类型不匹配，请重新选择模型", "code": "model_media_type_mismatch"}})
		return
	}
	allowed := strings.Split(token.Group, ",")
	if token.Group == "auto" {
		allowed, err = token.GetAutoGroups()
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if len(allowed) == 0 {
			user, loadErr := model.GetUserById(userId, false)
			if loadErr != nil {
				common.ApiError(c, loadErr)
				return
			}
			allowed = service.GetUserAutoGroup(user.Group)
		}
	}
	for i := range allowed {
		allowed[i] = strings.TrimSpace(allowed[i])
	}
	if token.Group == "" {
		user, loadErr := model.GetUserById(userId, false)
		if loadErr != nil {
			common.ApiError(c, loadErr)
			return
		}
		allowed = []string{user.Group}
	}
	if !common.StringsContains(allowed, req.Group) && !(token.Group == "auto" && req.Group == "auto") {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"message": "所选密钥不支持该分组，请重新选择", "code": "token_group_mismatch"}})
		return
	}
	if token.ModelLimitsEnabled && !token.GetModelLimitsMap()[req.Model] {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"message": "所选密钥不支持该模型", "code": "token_model_mismatch"}})
		return
	}

	now := time.Now().Unix()
	referenceImages := ""
	if len(req.ReferenceImages) > 0 {
		if encoded, err := common.Marshal(req.ReferenceImages); err == nil {
			referenceImages = string(encoded)
		}
	}
	task := &model.ImageTask{
		UserId:          userId,
		TokenId:         req.TokenId,
		Group:           req.Group,
		ReferenceImages: referenceImages,
		MaskImage:       strings.TrimSpace(req.MaskImage),
		Seed:            strings.TrimSpace(req.Seed),
		MediaType:       mediaType,
		TaskType:        req.TaskType,
		Model:           req.Model,
		Prompt:          req.Prompt,
		Size:            req.Size,
		Quality:         req.Quality,
		N:               req.N,
		Text:            req.Text,
		Voice:           req.Voice,
		Format:          req.Format,
		Seconds:         req.Seconds,
		Resolution:      req.Resolution,
		Status:          model.ImageTaskStatusQueued,
		Progress:        "0",
		SubmitTime:      now,
	}
	if err := task.Insert(); err != nil {
		c.JSON(500, gin.H{"error": gin.H{"message": "任务创建失败: " + err.Error()}})
		return
	}

	c.JSON(200, gin.H{"success": true, "id": task.Id, "status": task.Status, "media_type": mediaType})
}

func mediaTaskModelMatches(name, mediaType string) bool {
	for _, endpoint := range model.GetModelSupportEndpointTypes(name) {
		if mediaType == "image" && endpoint == constant.EndpointTypeImageGeneration || mediaType == "video" && endpoint == constant.EndpointTypeOpenAIVideo {
			return true
		}
	}
	return perfmetrics.ClassifyModelType(name) == mediaType
}

// GetUserImageTasks returns the current user's image tasks, newest first.
func GetUserImageTasks(c *gin.Context) {
	userId := c.GetInt("id")
	if userId == 0 {
		c.JSON(401, gin.H{"error": gin.H{"message": "未登录", "type": "auth_error"}})
		return
	}

	startIdx, _ := strconv.Atoi(c.Query("start"))
	if startIdx < 0 {
		startIdx = 0
	}
	num, _ := strconv.Atoi(c.Query("num"))
	if num <= 0 || num > 200 {
		num = 50
	}
	tasks := model.GetUserImageTasks(userId, startIdx, num)
	total := model.CountUserImageTask(userId)

	// 附加每张自托管图片的本地文件大小（字节），供前端在任务卡片上展示，
	// 并与云空间（quota）实时对账。仅对 success 任务的自托管 URL 计算。
	type taskView struct {
		model.ImageTask
		ImageSizes []int64 `json:"image_sizes"`
		AudioSize  int64   `json:"audio_size"`
		VideoSize  int64   `json:"video_size"`
	}
	views := make([]taskView, 0, len(tasks))
	for _, t := range tasks {
		v := taskView{ImageTask: *t}
		if t.Status == model.ImageTaskStatusSuccess && t.ImageUrl != "" {
			for _, url := range strings.Split(t.ImageUrl, "\n") {
				name := mediaFileNameFromURL(url)
				sz := int64(0)
				if name != "" {
					if st, err := os.Stat(filepath.Join(imageTaskFileDir(), name)); err == nil && !st.IsDir() {
						sz = st.Size()
					}
				}
				v.ImageSizes = append(v.ImageSizes, sz)
			}
		}
		if t.Status == model.ImageTaskStatusSuccess && t.AudioUrl != "" {
			if name := mediaFileNameFromURL(t.AudioUrl); name != "" {
				if st, err := os.Stat(filepath.Join(imageTaskFileDir(), name)); err == nil && !st.IsDir() {
					v.AudioSize = st.Size()
				}
			}
		}
		if t.Status == model.ImageTaskStatusSuccess && t.MediaType == "video" && t.VideoUrl != "" {
			if name := mediaFileNameFromURL(t.VideoUrl); name != "" {
				if st, err := os.Stat(filepath.Join(imageTaskFileDir(), name)); err == nil && !st.IsDir() {
					v.VideoSize = st.Size()
				}
			}
		}
		views = append(views, v)
	}

	// 云空间实时占用（与 GET /api/image-tasks/quota 同口径，供前端对账）。
	used := userImageUsageBytes(userId)
	c.JSON(200, gin.H{"success": true, "total": total, "data": views, "used_bytes": used, "quota_bytes": imageQuotaBytes()})
}

// DeleteImageTask removes one of the user's own tasks.
func DeleteImageTask(c *gin.Context) {
	userId := c.GetInt("id")
	if userId == 0 {
		c.JSON(401, gin.H{"error": gin.H{"message": "未登录", "type": "auth_error"}})
		return
	}
	var req struct {
		Id int `json:"id"`
	}
	if err := common.UnmarshalBodyReusable(c, &req); err != nil || req.Id == 0 {
		c.JSON(400, gin.H{"error": gin.H{"message": "无效的任务ID"}})
		return
	}
	task := model.GetImageTaskByIdForUser(req.Id, userId)
	if task == nil {
		c.JSON(404, gin.H{"error": gin.H{"message": "任务不存在"}})
		return
	}
	deleteImageTaskAndOrphanFiles(task)
	c.JSON(200, gin.H{"success": true})
}

// runImageTaskWorkerOnce performs one pass over queued image tasks: for each, it
// calls this service's own /v1/images/generations endpoint with the task's token
// key and writes the result back. It is scheduled by the image_task_poll system
// task. A context deadline bounds the whole pass so a stuck upstream cannot pin
// the scheduler.
func runImageTaskWorkerOnce(ctx context.Context, report func(processed, total int)) (processed int) {
	// 先回收僵死的 running 任务（进程重启 / 状态写入失败导致的永久 running）。
	// 租约 20 分钟 > 视频任务 10 分钟轮询上限，避免误回收仍在执行的任务。
	if recovered, err := model.RequeueStaleRunningImageTasks(20 * 60); err != nil {
		common.SysLog("image_task requeue stale running failed: " + err.Error())
	} else if recovered > 0 {
		common.SysLog(fmt.Sprintf("image_task requeued %d stale running task(s)", recovered))
	}
	pending := model.GetAllUnFinishImageTasks()
	if len(pending) == 0 {
		return 0
	}
	total := len(pending)
	client := &http.Client{Timeout: 120 * time.Second}

	for _, task := range pending {
		select {
		case <-ctx.Done():
			return processed
		default:
		}

		// Claim the task: queued -> running (CAS). If another worker already
		// picked it up, skip.
		task.Status = model.ImageTaskStatusRunning
		task.StartTime = time.Now().Unix()
		if ok, err := task.UpdateWithStatus(model.ImageTaskStatusQueued); err != nil || !ok {
			// already claimed or DB error — leave it, next pass will handle
			if err != nil {
				common.SysLog("image_task claim error: " + err.Error())
			}
			processed++
			report(processed, total)
			continue
		}

		// Fetch the token key for the call.
		token, err := model.GetTokenByIds(task.TokenId, task.UserId)
		if err != nil || token.Status != 1 {
			task.Status = model.ImageTaskStatusFailed
			task.FailReason = "密钥不可用，请重新选择"
			task.FinishTime = time.Now().Unix()
			task.Progress = "100"
			if updateErr := task.Update(); updateErr != nil {
				common.SysLog(fmt.Sprintf("image_task persist unavailable-token failure (id=%d): %s", task.Id, updateErr))
			}
			processed++
			report(processed, total)
			continue
		}

		// 视频任务（spec 174）：走 /v1/videos 提交 + 轮询，结果落盘为自托管视频文件。
		if task.MediaType == "video" {
			videoUrl, failReason, transient := callVideoGeneration(ctx, client, token.GetFullKey(), task)
			if transient {
				common.SysLog(fmt.Sprintf("video_task transient error (id=%d): %s", task.Id, failReason))
				processed++
				report(processed, total)
				continue
			}
			if failReason != "" {
				task.Status = model.ImageTaskStatusFailed
				task.FailReason = failReason
				task.FinishTime = time.Now().Unix()
				task.Progress = "100"
				if updateErr := task.Update(); updateErr != nil {
					common.SysLog(fmt.Sprintf("video_task persist failure (id=%d): %s", task.Id, updateErr))
				}
				processed++
				report(processed, total)
				continue
			}
			if local := downloadAndStoreMedia(videoUrl, "mp4"); local != "" {
				videoUrl = local
			}
			task.VideoUrl = videoUrl
			task.Status = model.ImageTaskStatusSuccess
			task.Progress = "100"
			task.FinishTime = time.Now().Unix()
			if updateErr := task.Update(); updateErr != nil {
				common.SysLog(fmt.Sprintf("video_task persist success (id=%d): %s", task.Id, updateErr))
				processed++
				report(processed, total)
				continue
			}
			enforceUserImageQuota(task.UserId)
			processed++
			report(processed, total)
			continue
		}

		// 音频任务（TTS）：走 /v1/audio/speech，结果落盘为自托管音频文件。
		if task.MediaType == "audio" {
			audioUrl, failReason, transient := callAudioGeneration(ctx, client, token.GetFullKey(), task.Group, task)
			if transient {
				common.SysLog(fmt.Sprintf("audio_task transient error (id=%d): %s", task.Id, failReason))
				processed++
				report(processed, total)
				continue
			}
			if failReason != "" {
				task.Status = model.ImageTaskStatusFailed
				task.FailReason = failReason
				task.FinishTime = time.Now().Unix()
				task.Progress = "100"
				if updateErr := task.Update(); updateErr != nil {
					common.SysLog(fmt.Sprintf("audio_task persist failure (id=%d): %s", task.Id, updateErr))
				}
				processed++
				report(processed, total)
				continue
			}
			if local := downloadAndStoreMedia(audioUrl, audioExt(task.Format)); local != "" {
				audioUrl = local
			}
			task.AudioUrl = audioUrl
			task.Status = model.ImageTaskStatusSuccess
			task.Progress = "100"
			task.FinishTime = time.Now().Unix()
			if updateErr := task.Update(); updateErr != nil {
				common.SysLog(fmt.Sprintf("audio_task persist success (id=%d): %s", task.Id, updateErr))
				processed++
				report(processed, total)
				continue
			}
			enforceUserImageQuota(task.UserId)
			processed++
			report(processed, total)
			continue
		}

		n := uint(task.N)
		// 注意：分组不能塞进请求体 —— relaykit/dto.ImageRequest 没有 Group 字段，
		// 它的 Extra 也不会平铺回 body。分组改由 callImageGeneration 通过
		// X-New-Api-Group 头传给 /v1（该头在 TokenAuth 里做组内校验）。
		req := dto.ImageRequest{
			Prompt: task.Prompt,
			Model:  task.Model,
			N:      &n,
		}
		if task.Size != "" {
			req.Size = task.Size
		}
		if task.Quality != "" {
			req.Quality = task.Quality
		}
		// 随机种子（spec 249）：透传上游，便于复现同一次生成。
		// ImageRequest 没有标准 seed 字段，这里走 Extra 通道（仅部分上游识别）。
		if task.Seed != "" {
			if seedValue, err := strconv.ParseInt(task.Seed, 10, 64); err == nil {
				encoded, err := common.Marshal(seedValue)
				if err == nil {
					if req.Extra == nil {
						req.Extra = make(map[string]json.RawMessage)
					}
					req.Extra["seed"] = encoded
				}
			}
		}
		// 参考图 / 蒙版（spec 246）：有参考图时走 /v1/images/edits。
		referenceImages := parseReferenceImages(task.ReferenceImages)
		if len(referenceImages) > 0 {
			req.Image = json.RawMessage(marshalFirstReference(referenceImages))
			if len(referenceImages) > 1 {
				req.Images = json.RawMessage(marshalReferenceList(referenceImages))
			}
			if task.MaskImage != "" {
				req.Mask = json.RawMessage(strconv.Quote(task.MaskImage))
			}
		}

		imageUrl, failReason, transient := callImageGeneration(ctx, client, token.GetFullKey(), task.Group, req)
		if transient {
			// Network hiccup — do not mark failed; leave running so the next poll
			// retries. Bounded by the ctx deadline.
			common.SysLog(fmt.Sprintf("image_task transient error (id=%d): %s", task.Id, failReason))
			processed++
			report(processed, total)
			continue
		}
		if failReason != "" {
			task.Status = model.ImageTaskStatusFailed
			task.FailReason = failReason
			task.FinishTime = time.Now().Unix()
			task.Progress = "100"
			if updateErr := task.Update(); updateErr != nil {
				common.SysLog(fmt.Sprintf("image_task persist failure (id=%d): %s", task.Id, updateErr))
			}
			processed++
			report(processed, total)
			continue
		}

		// 下载上游返回的图片（可能多张，\n 分隔）到本地数据盘，改写为自托管 URL
		// （防临时链接过期丢失）；本地保存失败的行回退为上游原始 URL，保证可用。
		parts := strings.Split(strings.TrimSpace(imageUrl), "\n")
		stored := make([]string, 0, len(parts))
		for _, p := range parts {
			pu := strings.TrimSpace(p)
			if pu == "" {
				continue
			}
			localUrl := downloadAndStoreMedia(pu, "")
			if localUrl != "" {
				stored = append(stored, localUrl)
			} else {
				stored = append(stored, pu)
			}
		}
		imageUrl = strings.Join(stored, "\n")
		task.ImageUrl = imageUrl
		task.Status = model.ImageTaskStatusSuccess
		task.Progress = "100"
		task.FinishTime = time.Now().Unix()
		if updateErr := task.Update(); updateErr != nil {
			common.SysLog(fmt.Sprintf("image_task persist success (id=%d): %s", task.Id, updateErr))
			processed++
			report(processed, total)
			continue
		}

		// 空间配额：落盘后检查该用户空间，超配额自动删最旧图片
		enforceUserImageQuota(task.UserId)

		processed++
		report(processed, total)
	}
	return processed
}

// callImageGeneration performs the image generation HTTP call to this service's
// own /v1/images/generations endpoint. Returns:
//   - imageUrl:  non-empty on success
//   - failReason: non-empty, definitive failure (already account-level)
//   - transient:  true for network-level errors that should be retried later
//
// If the upstream rejects the "quality" parameter (e.g. agnes text-image queue),
// it retries once without quality before giving up.
// callImageGeneration 走本服务自己的 /v1/images/generations。
// group 是创建任务时已校验过的分组，用 X-New-Api-Group 头传给 TokenAuth
// （/v1 本身只按 token.Group 选组，auto / 多分组令牌下会漂移或直接报弃用）。
func callImageGeneration(ctx context.Context, client *http.Client, tokenKey, group string, req dto.ImageRequest) (imageUrl, failReason string, transient bool) {
	groupHeader := strings.TrimSpace(group)
	attempts := []dto.ImageRequest{req}
	if req.Quality != "" {
		noQuality := req
		noQuality.Quality = ""
		attempts = append(attempts, noQuality)
	}

	for _, candidate := range attempts {
		body, err := json.Marshal(candidate)
		if err != nil {
			return "", "请求构造失败", false
		}
		httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost,
			imageTaskInternalBase+"/v1/images/generations", bytes.NewReader(body))
		if err != nil {
			return "", "请求构造失败", false
		}
		httpReq.Header.Set("Content-Type", "application/json")
		httpReq.Header.Set("Authorization", "Bearer "+tokenKey)
		if groupHeader != "" {
			httpReq.Header.Set("X-New-Api-Group", groupHeader)
		}

		resp, err := client.Do(httpReq)
		if err != nil {
			return "", err.Error(), true
		}
		respBody, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode != 200 || readErr != nil {
			if readErr != nil {
				return "", "读取响应失败", false
			}
			var errResp struct {
				Error struct {
					Message string `json:"message"`
				} `json:"error"`
			}
			msg := "上游执行失败 (HTTP " + fmt.Sprint(resp.StatusCode) + ")"
			if json.Unmarshal(respBody, &errResp) == nil && errResp.Error.Message != "" {
				msg = errResp.Error.Message
			}
			// quality not supported → retry without quality on the next attempt
			if strings.Contains(strings.ToLower(msg), "quality") {
				continue
			}
			return "", msg, false
		}

		var genResp struct {
			Data []struct {
				URL string `json:"url"`
			} `json:"data"`
		}
		if err := json.Unmarshal(respBody, &genResp); err != nil || len(genResp.Data) == 0 || genResp.Data[0].URL == "" {
			return "", "未返回图片结果", false
		}
		urls := make([]string, 0, len(genResp.Data))
		for _, d := range genResp.Data {
			if d.URL != "" {
				urls = append(urls, d.URL)
			}
		}
		joined := urls[0]
		if len(urls) > 1 {
			joined = joinUrls(urls)
		}
		return joined, "", false
	}

	return "", "上游执行失败", false
}

func joinUrls(urls []string) string {
	joined := ""
	for i, u := range urls {
		if i > 0 {
			joined += "\n"
		}
		joined += u
	}
	return joined
}

// callVideoGeneration 走本服务自己的 /v1/videos（OpenAI 视频格式）：先提交任务，
// 再按 task_id 轮询直到 completed，最后取到视频直链。
// 上游可能把直链放在 metadata.url / video_url / url，按兼容顺序取。
func callVideoGeneration(ctx context.Context, client *http.Client, tokenKey string, task *model.ImageTask) (videoUrl, failReason string, transient bool) {
	seconds := task.Seconds
	if seconds <= 0 {
		seconds = 5
	}
	payload := map[string]any{
		"model":   task.Model,
		"prompt":  task.Prompt,
		"seconds": seconds,
	}
	// 分组不走请求体（/v1 不读 body 里的 group），改用 X-New-Api-Group 头，
	// 与图片任务保持一致：该头在 TokenAuth 里校验后才生效。
	groupHeader := strings.TrimSpace(task.Group)
	if strings.TrimSpace(task.Size) != "" {
		payload["size"] = task.Size
	}
	if strings.TrimSpace(task.Resolution) != "" {
		payload["resolution"] = task.Resolution
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return "", "请求构造失败", false
	}
	submitReq, err := http.NewRequestWithContext(ctx, http.MethodPost,
		imageTaskInternalBase+"/v1/videos", bytes.NewReader(body))
	if err != nil {
		return "", "请求构造失败", false
	}
	submitReq.Header.Set("Content-Type", "application/json")
	submitReq.Header.Set("Authorization", "Bearer "+tokenKey)
	if groupHeader != "" {
		submitReq.Header.Set("X-New-Api-Group", groupHeader)
	}

	resp, err := client.Do(submitReq)
	if err != nil {
		return "", err.Error(), true
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", videoUpstreamMessage(raw, resp.StatusCode), false
	}
	var created struct {
		Id     string `json:"id"`
		TaskId string `json:"task_id"`
		Status string `json:"status"`
		// 部分上游提交即返回结果
		Metadata struct {
			Url string `json:"url"`
		} `json:"metadata"`
		VideoUrl string `json:"video_url"`
		Url      string `json:"url"`
	}
	if err := json.Unmarshal(raw, &created); err != nil {
		return "", "视频任务解析失败", false
	}
	if direct := firstNonEmpty(created.Metadata.Url, created.VideoUrl, created.Url); direct != "" {
		return direct, "", false
	}
	taskId := firstNonEmpty(created.Id, created.TaskId)
	if taskId == "" {
		return "", "上游未返回视频任务 ID", false
	}

	// 轮询任务状态：视频生成慢，最多等 10 分钟。
	deadline := time.Now().Add(10 * time.Minute)
	for {
		if time.Now().After(deadline) {
			return "", "视频生成超时，请稍后重试", false
		}
		select {
		case <-ctx.Done():
			return "", "任务已取消", true
		case <-time.After(5 * time.Second):
		}
		pollReq, err := http.NewRequestWithContext(ctx, http.MethodGet,
			imageTaskInternalBase+"/v1/videos/"+taskId, nil)
		if err != nil {
			return "", "请求构造失败", false
		}
		pollReq.Header.Set("Authorization", "Bearer "+tokenKey)
		pollResp, err := client.Do(pollReq)
		if err != nil {
			// 网络抖动继续轮询，交给总超时兜底
			common.SysLog("video poll transient error (id=" + fmt.Sprint(task.Id) + "): " + err.Error())
			continue
		}
		pollRaw, _ := io.ReadAll(io.LimitReader(pollResp.Body, 1<<20))
		pollResp.Body.Close()
		if pollResp.StatusCode < 200 || pollResp.StatusCode >= 300 {
			return "", videoUpstreamMessage(pollRaw, pollResp.StatusCode), false
		}
		var status struct {
			Status   string `json:"status"`
			Progress int    `json:"progress"`
			Error    *struct {
				Message string `json:"message"`
			} `json:"error"`
			Metadata struct {
				Url string `json:"url"`
			} `json:"metadata"`
			VideoUrl string `json:"video_url"`
			Url      string `json:"url"`
		}
		if err := json.Unmarshal(pollRaw, &status); err != nil {
			return "", "视频任务状态解析失败", false
		}
		switch strings.ToLower(status.Status) {
		case "failed", "error", "cancelled", "canceled":
			if status.Error != nil && status.Error.Message != "" {
				return "", status.Error.Message, false
			}
			return "", "视频生成失败", false
		case "completed", "succeeded", "success":
			direct := firstNonEmpty(status.Metadata.Url, status.VideoUrl, status.Url)
			if direct == "" {
				return "", "上游未返回视频地址", false
			}
			return direct, "", false
		}
	}
}

// videoUpstreamMessage 把上游错误体压成一句可读提示。
func videoUpstreamMessage(raw []byte, statusCode int) string {
	var errResp struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		Message string `json:"message"`
	}
	if json.Unmarshal(raw, &errResp) == nil {
		if msg := firstNonEmpty(errResp.Error.Message, errResp.Message); msg != "" {
			return msg
		}
	}
	return "上游执行失败 (HTTP " + fmt.Sprint(statusCode) + ")"
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// audioExt 归一化音频扩展名。
func audioExt(format string) string {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "wav":
		return "wav"
	case "ogg":
		return "ogg"
	case "opus":
		return "opus"
	case "flac":
		return "flac"
	case "aac":
		return "aac"
	default:
		return "mp3"
	}
}

// callAudioGeneration 走本服务自己的 /v1/audio/speech 做 TTS，返回二进制音频并
// 落盘为自托管 URL（/api/image-tasks/file/<hash>.<ext>）。
// callAudioGeneration 走本服务自己的 /v1/audio/speech，分组同样用 X-New-Api-Group 传递。
func callAudioGeneration(ctx context.Context, client *http.Client, tokenKey, group string, task *model.ImageTask) (audioUrl, failReason string, transient bool) {
	format := strings.TrimSpace(task.Format)
	if format == "" {
		format = "mp3"
	}
	payload := map[string]any{
		"model":           task.Model,
		"input":           task.Text,
		"response_format": format,
	}
	if strings.TrimSpace(task.Voice) != "" {
		payload["voice"] = task.Voice
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return "", "请求构造失败", false
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost,
		imageTaskInternalBase+"/v1/audio/speech", bytes.NewReader(body))
	if err != nil {
		return "", "请求构造失败", false
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+tokenKey)
	if groupHeader := strings.TrimSpace(task.Group); groupHeader != "" {
		httpReq.Header.Set("X-New-Api-Group", groupHeader)
	}

	resp, err := client.Do(httpReq)
	if err != nil {
		return "", err.Error(), true
	}
	defer resp.Body.Close()

	if resp.StatusCode != 200 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		msg := "上游执行失败 (HTTP " + fmt.Sprint(resp.StatusCode) + ")"
		var errResp struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(raw, &errResp) == nil && errResp.Error.Message != "" {
			msg = errResp.Error.Message
		}
		return "", msg, false
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20)) // ≤64MB
	if err != nil || len(data) == 0 {
		return "", "未返回音频结果", false
	}
	ext := audioExt(format)
	sum := md5.Sum(data)
	name := hex.EncodeToString(sum[:]) + "." + ext
	p := filepath.Join(imageTaskFileDir(), name)
	if _, err := os.Stat(p); err != nil {
		if werr := os.WriteFile(p, data, 0o644); werr != nil {
			return "", "保存音频失败", false
		}
	}
	return "/api/image-tasks/file/" + name, "", false
}

// downloadAndStoreMedia 从上游 URL 下载媒体（图片，或音频 URL）并保存到本地数据盘，
// 返回自托管 URL；失败返回空串，调用方回退为上游原始 URL。
func downloadAndStoreMedia(mediaURL string, ext string) string {
	u := strings.TrimSpace(mediaURL)
	if u == "" || !strings.HasPrefix(u, "http") {
		return ""
	}
	if ext == "" {
		ext = "png"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return ""
	}
	req.Header.Set("User-Agent", "Krisphyn-MediaTask/1.0")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return ""
	}
	if ext == "" {
		ext = mediaExtensionFromContentType(resp.Header.Get("Content-Type"))
		if ext == "" {
			return ""
		}
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if err != nil || len(body) == 0 {
		return ""
	}
	sum := sha256.Sum256(body)
	name := hex.EncodeToString(sum[:16]) + "." + ext
	p := filepath.Join(imageTaskFileDir(), name)
	if _, err := os.Stat(p); err != nil {
		if werr := os.WriteFile(p, body, 0o644); werr != nil {
			return ""
		}
	}
	return "/api/image-tasks/file/" + name
}

func mediaExtensionFromContentType(contentType string) string {
	mediaType, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return ""
	}
	switch strings.ToLower(mediaType) {
	case "image/png":
		return "png"
	case "image/jpeg":
		return "jpg"
	case "image/webp":
		return "webp"
	case "image/gif":
		return "gif"
	default:
		return ""
	}
}

// ---------------------------------------------------------------------------
// 生图结果本地落盘：把上游返回的临时图片 URL 下载保存到服务器本地数据盘，
// 返回自托管持久 URL（/api/image-tasks/file/<hash>.png），避免临时链接过期丢失。
// 数据存在 /data/image-tasks（生产容器挂载 /data/new-api-data:/data）。
// ---------------------------------------------------------------------------

// imageTaskFileDirOverride 仅测试使用：把落盘目录指向临时目录，
// 避免单测写入真实数据盘。生产环境恒为空。
var imageTaskFileDirOverride string

// imageTaskFileDir 生图结果本地目录（数据盘 /data 下）。
func imageTaskFileDir() string {
	dir := "/data/image-tasks"
	if imageTaskFileDirOverride != "" {
		dir = imageTaskFileDirOverride
	}
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

// mediaTaskFileNamePattern 校验本地文件名（32 位 hex + 已知媒体扩展名），零用户输入进路径。
var mediaTaskFileNamePattern = regexp.MustCompile(`^[a-f0-9]{32}\.(png|jpg|jpeg|webp|gif|mp3|wav|ogg|opus|flac|aac)$`)

// GetImageTaskFile 公开读取本地保存的结果（图片/音频；带 ETag/304；不存在 404）。
func GetImageTaskFile(c *gin.Context) {
	name := c.Param("name")
	if !mediaTaskFileNamePattern.MatchString(name) {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	p := filepath.Join(imageTaskFileDir(), name)
	st, err := os.Stat(p)
	if err != nil || st.IsDir() {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	etag := fmt.Sprintf(`"%x-%x"`, st.ModTime().Unix(), st.Size())
	c.Header("ETag", etag)
	// 文件名是 32 位唯一哈希且内容永不改写 → 允许浏览器长期强缓存，
	// 工作台二次打开 / 切换筛选时不再重复下载图片（加载显著更快）。
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.Header("X-Content-Type-Options", "nosniff")
	if c.GetHeader("If-None-Match") == etag {
		c.Status(http.StatusNotModified)
		return
	}
	c.Header("Content-Type", mediaContentType(name))
	c.File(p)
}

// mediaContentType 按扩展名返回 Content-Type。
func mediaContentType(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	case ".mp3":
		return "audio/mpeg"
	case ".wav":
		return "audio/wav"
	case ".ogg":
		return "audio/ogg"
	case ".opus":
		return "audio/opus"
	case ".flac":
		return "audio/flac"
	case ".aac":
		return "audio/aac"
	default:
		return "application/octet-stream"
	}
}

// parseReferenceImages 解析任务里保存的参考图列表（spec 246）。
func parseReferenceImages(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var list []string
	if err := common.UnmarshalJsonStr(raw, &list); err != nil {
		return nil
	}
	out := make([]string, 0, len(list))
	for _, item := range list {
		item = strings.TrimSpace(item)
		if item != "" {
			out = append(out, item)
		}
	}
	return out
}

// marshalFirstReference 把第一张参考图序列化成 JSON 字符串（OpenAI image 字段）。
func marshalFirstReference(list []string) string {
	if len(list) == 0 {
		return ""
	}
	encoded, err := common.Marshal(list[0])
	if err != nil {
		return ""
	}
	return string(encoded)
}

// marshalReferenceList 把全部参考图序列化成 JSON 数组。
func marshalReferenceList(list []string) string {
	encoded, err := common.Marshal(list)
	if err != nil {
		return ""
	}
	return string(encoded)
}

// UploadImageTaskReference 上传一张参考图，返回可复用的自托管 URL。
//
// spec 258：生图工作台原先把「参考图」做成只能粘贴 URL 的输入框，普通用户
// 手上只有本地图片，等于这个功能摆设。这里提供上传入口：文件落盘到与生图
// 结果相同的目录，返回 /api/image-tasks/file/<hash>.<ext>，可直接作为
// reference_images / mask_image 传给上游。
func UploadImageTaskReference(c *gin.Context) {
	userId := c.GetInt("id")
	if userId == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"message": "未登录", "type": "auth_error"}})
		return
	}
	// 单张参考图上限 10MB：足够常规图生图，避免把磁盘写爆。
	const maxReferenceImageBytes = 10 << 20
	// 参考图不进任务产物的空间统计（URL 上没有任务归属），所以这里必须单独设闸：
	// 1) 用户媒体空间已超配额的不再接受新上传；
	// 2) 媒体目录全局占用接近上限时拒绝，防止靠反复上传不同内容写满磁盘。
	if quota := imageQuotaBytes(); quota > 0 && userImageUsageBytes(userId) >= quota {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{
			"message": "生图空间已满，请先清理任务记录后再上传参考图",
			"code":    "image_quota_exceeded",
		}})
		return
	}
	if !imageStorageHasHeadroom(maxReferenceImageBytes) {
		c.JSON(http.StatusInsufficientStorage, gin.H{"error": gin.H{
			"message": "服务存储空间不足，暂不可上传",
			"code":    "image_storage_full",
		}})
		return
	}
	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"message": "请选择要上传的图片"}})
		return
	}
	if file.Size <= 0 || file.Size > maxReferenceImageBytes {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"message": "图片大小需在 10MB 以内"}})
		return
	}
	opened, err := file.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"message": "图片读取失败"}})
		return
	}
	defer opened.Close()
	body, err := io.ReadAll(io.LimitReader(opened, maxReferenceImageBytes))
	if err != nil || len(body) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"message": "图片读取失败"}})
		return
	}
	// 只接受真实图片：按文件头嗅探，不信任客户端扩展名。
	ext := imageExtensionFromContentType(http.DetectContentType(body))
	if ext == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"message": "仅支持 PNG / JPEG / WebP / GIF 图片"}})
		return
	}
	sum := sha256.Sum256(body)
	name := hex.EncodeToString(sum[:16]) + "." + ext
	path := filepath.Join(imageTaskFileDir(), name)
	if _, statErr := os.Stat(path); statErr != nil {
		if writeErr := os.WriteFile(path, body, 0o644); writeErr != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"message": "图片保存失败"}})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"url":  "/api/image-tasks/file/" + name,
			"name": file.Filename,
			"size": len(body),
		},
	})
}

// imageExtensionFromContentType 把嗅探出的 MIME 映射成允许的扩展名。
func imageExtensionFromContentType(contentType string) string {
	switch contentType {
	case "image/png":
		return "png"
	case "image/jpeg":
		return "jpg"
	case "image/webp":
		return "webp"
	case "image/gif":
		return "gif"
	default:
		return ""
	}
}
