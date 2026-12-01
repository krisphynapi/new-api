package controller

import (
	"encoding/json"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
)

// These helpers make the drawing/task log pages useful for sites that generate
// images through the generic relay (/v1/chat/completions, /v1/responses).
// Such requests write consume logs but never create Midjourney/Task rows.
// We only synthesize read-only rows from image/video consume logs when the
// native task tables have nothing to show; nothing is written to the DB.

func logFallbackModelPattern(groups ...string) []string {
	patterns := []string{"%image%", "%video%"}
	for _, g := range groups {
		if g != "" {
			patterns = append(patterns, "%"+strings.ToLower(g)+"%")
		}
	}
	return patterns
}

func logFallbackWhere(userId int, startTS, endTS int64, taskID string, patterns []string) (*gorm.DB, error) {
	q := model.DB.Model(&model.Log{}).Where("type = ?", model.LogTypeConsume)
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
	or := model.DB.Where("lower(model_name) LIKE ?", patterns[0])
	for _, p := range patterns[1:] {
		or = or.Or("lower(model_name) LIKE ?", p)
	}
	return q.Where(or), nil
}

func parseLogTime(raw string) int64 {
	if raw == "" {
		return 0
	}
	v, _ := strconv.ParseInt(raw, 10, 64)
	return v
}

func logFallbackMidjourneys(userId int, params model.TaskQueryParams, startIdx, num int) []*model.Midjourney {
	patterns := logFallbackModelPattern()
	startTS, endTS := parseLogTime(params.StartTimestamp), parseLogTime(params.EndTimestamp)
	q, err := logFallbackWhere(userId, startTS, endTS, params.MjID, patterns)
	if err != nil {
		return nil
	}
	var logs []model.Log
	if err := q.Order("id desc").Limit(num).Offset(startIdx).Find(&logs).Error; err != nil {
		return nil
	}
	out := make([]*model.Midjourney, 0, len(logs))
	for _, l := range logs {
		status := "SUCCESS"
		if strings.Contains(l.Other, "stream_not_successful") || strings.Contains(l.Other, `"status":"error"`) {
			status = "FAILURE"
		}
		out = append(out, &model.Midjourney{
			Id: l.Id, Code: 200, UserId: l.UserId, Action: "relay-image",
			MjId: l.RequestId, Description: l.ModelName, State: "SUCCESS",
			SubmitTime: l.CreatedAt, StartTime: l.CreatedAt, FinishTime: l.CreatedAt,
			Status: status, Progress: "100%", ChannelId: l.ChannelId, Quota: l.Quota,
			Properties: `{"source":"consume_log","group":"` + l.Group + `"}`,
		})
	}
	return out
}

func logFallbackMidjourneyCount(userId int, params model.TaskQueryParams) int64 {
	patterns := logFallbackModelPattern()
	startTS, endTS := parseLogTime(params.StartTimestamp), parseLogTime(params.EndTimestamp)
	q, err := logFallbackWhere(userId, startTS, endTS, params.MjID, patterns)
	if err != nil {
		return 0
	}
	var count int64
	_ = q.Count(&count).Error
	return count
}

func logFallbackTaskDtos(userId int, startTS, endTS int64, taskID, channelID, keyword string, startIdx, num int) []*dto.TaskDto {
	patterns := logFallbackModelPattern()
	q, err := logFallbackWhere(userId, startTS, endTS, taskID, patterns)
	if err != nil {
		return nil
	}
	if channelID != "" {
		if id, e := strconv.Atoi(channelID); e == nil {
			q = q.Where("channel_id = ?", id)
		}
	}
	var logs []model.Log
	if err := q.Order("id desc").Limit(num).Offset(startIdx).Find(&logs).Error; err != nil {
		return nil
	}
	out := make([]*dto.TaskDto, 0, len(logs))
	for _, l := range logs {
		status := "success"
		if strings.Contains(l.Other, "stream_not_successful") || strings.Contains(l.Other, `"status":"error"`) {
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
	q, err := logFallbackWhere(userId, startTS, endTS, taskID, patterns)
	if err != nil {
		return 0
	}
	if channelID != "" {
		if id, e := strconv.Atoi(channelID); e == nil {
			q = q.Where("channel_id = ?", id)
		}
	}
	var count int64
	_ = q.Count(&count).Error
	return count
}
