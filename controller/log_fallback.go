package controller

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
)

// These helpers make the drawing/task log pages useful for sites that generate
// images through the generic relay (/v1/images/generations, /v1/images/edits,
// /v1/chat/completions, /v1/responses). Such requests write consume/error logs
// but never create Midjourney task rows. We project read-only rows from those
// logs and merge them with native Midjourney tasks; nothing is written to DB.

func logFallbackImagePatterns() []string {
	return []string{
		"%image%",
		"%seedream%",
		"%flux%",
		"%dall-e%",
		"%imagen%",
		"%agnes-image%",
	}
}

func logFallbackModelPattern(groups ...string) []string {
	patterns := append([]string{"%video%"}, logFallbackImagePatterns()...)
	for _, g := range groups {
		if g != "" {
			patterns = append(patterns, "%"+strings.ToLower(g)+"%")
		}
	}
	return patterns
}

func logFallbackWhere(userId int, startTS, endTS int64, taskID, channelID string, patterns []string) (*gorm.DB, error) {
	if model.LOG_DB == nil {
		return nil, fmt.Errorf("log database is not initialized")
	}
	q := model.LOG_DB.Model(&model.Log{}).Where("type IN ?", []int{model.LogTypeConsume, model.LogTypeError})
	if userId > 0 {
		q = q.Where("user_id = ?", userId)
	}
	if startTS > 0 {
		q = q.Where("created_at >= ?", startTS)
	}
	if endTS > 0 {
		q = q.Where("created_at <= ?", endTS)
	}
	if taskID != "" {
		q = q.Where("request_id = ?", taskID)
	}
	if channelID != "" {
		if id, err := strconv.Atoi(channelID); err == nil {
			q = q.Where("channel_id = ?", id)
		}
	}

	conds := make([]string, 0, len(patterns)+2)
	args := make([]any, 0, len(patterns)+2)
	for _, p := range patterns {
		conds = append(conds, "lower(model_name) LIKE ?")
		args = append(args, p)
	}
	// Route path catches image endpoints even when a custom model alias has no
	// "image" keyword. /v1/edits is the OpenAI-compatible image edit route.
	conds = append(conds, "other LIKE ?", "other LIKE ?")
	args = append(args, "%/images/%", "%/v1/edits%")
	return q.Where("("+strings.Join(conds, " OR ")+")", args...), nil
}

// parseLogTime normalizes a query timestamp to Unix seconds. Drawing log
// queries use milliseconds for legacy Midjourney rows, while logs.created_at
// is stored in seconds; accept both so neither page can silently return empty.
func parseLogTime(raw string) int64 {
	if raw == "" {
		return 0
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		return 0
	}
	if v >= 1_000_000_000_000 {
		v /= 1000
	}
	return v
}

func logRequestPath(other string) string {
	if other == "" {
		return ""
	}
	var parsed struct {
		RequestPath string `json:"request_path"`
	}
	if err := json.Unmarshal([]byte(other), &parsed); err == nil {
		return parsed.RequestPath
	}
	return ""
}

func logStoredImagePrompt(other string) string {
	if other == "" {
		return ""
	}
	var parsed struct {
		ImagePrompt string `json:"image_prompt"`
	}
	if err := json.Unmarshal([]byte(other), &parsed); err != nil {
		return ""
	}
	return strings.TrimSpace(parsed.ImagePrompt)
}

// logStoredImagePreview returns the first self-hosted preview produced by the
// relay response. Only server-generated /api/image-logs/file/<hash>.jpg paths
// are accepted so legacy/raw log rows cannot inject arbitrary image URLs.
func logStoredImagePreview(other string) string {
	if other == "" {
		return ""
	}
	var parsed struct {
		ImageURLs []string `json:"image_urls"`
	}
	if err := json.Unmarshal([]byte(other), &parsed); err != nil {
		return ""
	}
	for _, imageURL := range parsed.ImageURLs {
		if strings.HasPrefix(imageURL, "/api/image-logs/file/") &&
			strings.HasSuffix(imageURL, ".jpg") {
			return imageURL
		}
	}
	return ""
}

func logFallbackMidjourneys(userId int, params model.TaskQueryParams, startIdx, num int) []*model.Midjourney {
	if num <= 0 {
		return []*model.Midjourney{}
	}
	startTS, endTS := parseLogTime(params.StartTimestamp), parseLogTime(params.EndTimestamp)
	q, err := logFallbackWhere(userId, startTS, endTS, params.MjID, params.ChannelID, logFallbackImagePatterns())
	if err != nil {
		return []*model.Midjourney{}
	}
	var logs []model.Log
	if err := q.Order("created_at desc").Limit(num).Offset(startIdx).Find(&logs).Error; err != nil {
		return []*model.Midjourney{}
	}
	out := make([]*model.Midjourney, 0, len(logs))
	for i := range logs {
		l := &logs[i]
		status := "SUCCESS"
		if l.Type == model.LogTypeError ||
			strings.Contains(l.Other, "stream_not_successful") ||
			strings.Contains(l.Other, `"status":"error"`) {
			status = "FAILURE"
		}
		submitTime := l.CreatedAt * 1000
		finishTime := submitTime
		if l.UseTime > 0 {
			finishTime = submitTime + int64(l.UseTime)*1000
		}
		requestPath := logRequestPath(l.Other)
		props := map[string]any{
			"source":       "consume_log",
			"group":        l.Group,
			"model_name":   l.ModelName,
			"request_id":   l.RequestId,
			"request_path": requestPath,
		}
		failReason := ""
		if status == "FAILURE" {
			failReason = strings.TrimSpace(l.Content)
		}
		propsJSON, _ := json.Marshal(props)
		out = append(out, &model.Midjourney{
			Id:          l.Id,
			Code:        map[bool]int{true: 1, false: 0}[status == "SUCCESS"],
			UserId:      l.UserId,
			Action:      "relay-image",
			MjId:        l.RequestId,
			Prompt:      logStoredImagePrompt(l.Other),
			Description: l.ModelName,
			ModelName:   l.ModelName,
			RequestId:   l.RequestId,
			Source:      "consume_log",
			State:       status,
			SubmitTime:  submitTime,
			StartTime:   submitTime,
			FinishTime:  finishTime,
			Status:      status,
			Progress:    "100%",
			FailReason:  failReason,
			ChannelId:   l.ChannelId,
			Quota:       l.Quota,
			ImageUrl:    logStoredImagePreview(l.Other),
			Properties:  string(propsJSON),
		})
	}
	return out
}

func logFallbackMidjourneyCount(userId int, params model.TaskQueryParams) int64 {
	startTS, endTS := parseLogTime(params.StartTimestamp), parseLogTime(params.EndTimestamp)
	q, err := logFallbackWhere(userId, startTS, endTS, params.MjID, params.ChannelID, logFallbackImagePatterns())
	if err != nil {
		return 0
	}
	var count int64
	_ = q.Count(&count).Error
	return count
}

// mergedMidjourneyLogs combines legacy Midjourney task rows with sync image
// consume/error logs, newest first. Each source is fetched up to the requested
// page depth so the merged page is correct without loading whole tables.
func mergedMidjourneyLogs(userId int, params model.TaskQueryParams, startIdx, num int) ([]*model.Midjourney, int64) {
	if num <= 0 {
		return []*model.Midjourney{}, 0
	}
	if startIdx < 0 {
		startIdx = 0
	}
	need := startIdx + num

	var tasks []*model.Midjourney
	var taskTotal int64
	if userId > 0 {
		tasks = model.GetAllUserTask(userId, 0, need, params)
		taskTotal = model.CountAllUserTask(userId, params)
	} else {
		tasks = model.GetAllTasks(0, need, params)
		taskTotal = model.CountAllTasks(params)
	}
	imageLogs := logFallbackMidjourneys(userId, params, 0, need)
	total := taskTotal + logFallbackMidjourneyCount(userId, params)

	all := make([]*model.Midjourney, 0, len(tasks)+len(imageLogs))
	all = append(all, tasks...)
	all = append(all, imageLogs...)
	sort.SliceStable(all, func(i, j int) bool {
		if all[i].SubmitTime == all[j].SubmitTime {
			if (all[i].Source == "") != (all[j].Source == "") {
				return all[i].Source == ""
			}
			return all[i].Id > all[j].Id
		}
		return all[i].SubmitTime > all[j].SubmitTime
	})
	if startIdx >= len(all) {
		return []*model.Midjourney{}, total
	}
	end := startIdx + num
	if end > len(all) {
		end = len(all)
	}
	return all[startIdx:end], total
}

func logFallbackTaskDtos(userId int, startTS, endTS int64, taskID, channelID, keyword string, startIdx, num int) []*dto.TaskDto {
	if num <= 0 {
		return []*dto.TaskDto{}
	}
	patterns := logFallbackModelPattern()
	q, err := logFallbackWhere(userId, startTS, endTS, taskID, channelID, patterns)
	if err != nil {
		return []*dto.TaskDto{}
	}
	var logs []model.Log
	if err := q.Order("created_at desc").Limit(num).Offset(startIdx).Find(&logs).Error; err != nil {
		return []*dto.TaskDto{}
	}
	out := make([]*dto.TaskDto, 0, len(logs))
	for i := range logs {
		l := &logs[i]
		status := "success"
		if l.Type == model.LogTypeError ||
			strings.Contains(l.Other, "stream_not_successful") ||
			strings.Contains(l.Other, `"status":"error"`) {
			status = "failed"
		}
		props, _ := json.Marshal(map[string]any{
			"source": "consume_log", "model_name": l.ModelName, "group": l.Group,
			"prompt_tokens": l.PromptTokens, "completion_tokens": l.CompletionTokens,
		})
		data, _ := json.Marshal(map[string]any{"model_name": l.ModelName})
		out = append(out, &dto.TaskDto{
			ID: int64(l.Id), CreatedAt: l.CreatedAt, UpdatedAt: l.CreatedAt,
			TaskID: l.RequestId, Platform: "relay", UserId: l.UserId, Group: l.Group,
			ChannelId: l.ChannelId, Quota: l.Quota, Action: "relay-image", Status: status,
			SubmitTime: l.CreatedAt, StartTime: l.CreatedAt, FinishTime: l.CreatedAt,
			Progress: "100%", Properties: json.RawMessage(props), Data: json.RawMessage(data),
		})
	}
	return out
}

func logFallbackTaskCount(userId int, startTS, endTS int64, taskID, channelID, keyword string) int64 {
	patterns := logFallbackModelPattern()
	q, err := logFallbackWhere(userId, startTS, endTS, taskID, channelID, patterns)
	if err != nil {
		return 0
	}
	var count int64
	_ = q.Count(&count).Error
	return count
}
