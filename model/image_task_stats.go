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
package model

import (
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// ImageTaskStats 是一段时间内生图任务的聚合统计（spec 245）。
type ImageTaskStats struct {
	// Total 任务总数
	Total int64 `json:"total"`
	// Success / Failed / Running 状态计数
	Success int64 `json:"success"`
	Failed  int64 `json:"failed"`
	Running int64 `json:"running"`
	// AvgSeconds 平均耗时（秒，只有完成的���务参与平均）
	AvgSeconds float64 `json:"avg_seconds"`
	// TotalSeconds 累计耗时（秒）
	TotalSeconds float64 `json:"total_seconds"`
	// SuccessRate 成功率（0～1）
	SuccessRate float64 `json:"success_rate"`
	// ByModel 按模型聚合
	ByModel []ImageTaskGroupStat `json:"by_model"`
	// ByGroup 按分组聚合
	ByGroup []ImageTaskGroupStat `json:"by_group"`
	// ByDay 按天聚合
	ByDay []ImageTaskDayStat `json:"by_day"`
}

// ImageTaskGroupStat 是按某个维度（模型 / 分组）的聚合。
type ImageTaskGroupStat struct {
	Key         string  `json:"key"`
	Total       int64   `json:"total"`
	Success     int64   `json:"success"`
	Failed      int64   `json:"failed"`
	AvgSeconds  float64 `json:"avg_seconds"`
	SuccessRate float64 `json:"success_rate"`
}

// ImageTaskDayStat 是按天的聚合。
type ImageTaskDayStat struct {
	Day         string  `json:"day"`
	Total       int64   `json:"total"`
	Success     int64   `json:"success"`
	Failed      int64   `json:"failed"`
	AvgSeconds  float64 `json:"avg_seconds"`
	SuccessRate float64 `json:"success_rate"`
}

// GetImageTaskStats 统计用户在 [from, to] 区间内的生图任务。
//
// 只统计本人任务；按模型、分组、天三个维度聚合，
// 平均耗时用「完成时间 - 开始时间」计算（秒）。
func GetImageTaskStats(userId int, from int64, to int64) (*ImageTaskStats, error) {
	if userId <= 0 {
		return nil, nil
	}
	if to <= 0 {
		to = common.GetTimestamp()
	}
	if from <= 0 {
		from = to - 7*24*3600
	}
	if from > to {
		from, to = to, from
	}

	var tasks []*ImageTask
	err := DB.Where("user_id = ? AND media_type = ? AND submit_time >= ? AND submit_time <= ?",
		userId, "image", from, to).
		Select("model", "group", "status", "submit_time", "start_time", "finish_time").
		Find(&tasks).Error
	if err != nil {
		return nil, err
	}

	stats := &ImageTaskStats{
		ByModel: []ImageTaskGroupStat{},
		ByGroup: []ImageTaskGroupStat{},
		ByDay:   []ImageTaskDayStat{},
	}
	modelAgg := map[string]*ImageTaskGroupStat{}
	groupAgg := map[string]*ImageTaskGroupStat{}
	dayAgg := map[string]*ImageTaskDayStat{}

	for _, task := range tasks {
		stats.Total++
		duration := float64(0)
		if task.FinishTime > 0 && task.StartTime > 0 {
			duration = float64(task.FinishTime - task.StartTime)
		}
		day := time.Unix(task.SubmitTime, 0).Format("2006-01-02")

		switch task.Status {
		case ImageTaskStatusSuccess:
			stats.Success++
			stats.TotalSeconds += duration
		case ImageTaskStatusFailed:
			stats.Failed++
		default:
			stats.Running++
		}

		modelKey := task.Model
		if modelKey == "" {
			modelKey = "unknown"
		}
		groupKey := task.Group
		if groupKey == "" {
			groupKey = "unknown"
		}

		entry, ok := modelAgg[modelKey]
		if !ok {
			entry = &ImageTaskGroupStat{Key: modelKey}
			modelAgg[modelKey] = entry
		}
		entry.Total++
		if task.Status == ImageTaskStatusSuccess {
			entry.Success++
			entry.AvgSeconds += duration
		} else if task.Status == ImageTaskStatusFailed {
			entry.Failed++
		}

		groupEntry, ok := groupAgg[groupKey]
		if !ok {
			groupEntry = &ImageTaskGroupStat{Key: groupKey}
			groupAgg[groupKey] = groupEntry
		}
		groupEntry.Total++
		if task.Status == ImageTaskStatusSuccess {
			groupEntry.Success++
			groupEntry.AvgSeconds += duration
		} else if task.Status == ImageTaskStatusFailed {
			groupEntry.Failed++
		}

		dayEntry, ok := dayAgg[day]
		if !ok {
			dayEntry = &ImageTaskDayStat{Day: day}
			dayAgg[day] = dayEntry
		}
		dayEntry.Total++
		if task.Status == ImageTaskStatusSuccess {
			dayEntry.Success++
			dayEntry.AvgSeconds += duration
		} else if task.Status == ImageTaskStatusFailed {
			dayEntry.Failed++
		}
	}

	finalize := func(list map[string]*ImageTaskGroupStat) []ImageTaskGroupStat {
		out := make([]ImageTaskGroupStat, 0, len(list))
		for _, item := range list {
			if item.Success > 0 {
				item.AvgSeconds = item.AvgSeconds / float64(item.Success)
			}
			if item.Total > 0 {
				item.SuccessRate = float64(item.Success) / float64(item.Total)
			}
			out = append(out, *item)
		}
		return out
	}
	stats.ByModel = finalize(modelAgg)
	stats.ByGroup = finalize(groupAgg)

	days := make([]ImageTaskDayStat, 0, len(dayAgg))
	for _, item := range dayAgg {
		if item.Success > 0 {
			item.AvgSeconds = item.AvgSeconds / float64(item.Success)
		}
		if item.Total > 0 {
			item.SuccessRate = float64(item.Success) / float64(item.Total)
		}
		days = append(days, *item)
	}
	// 按日期升序，便于画趋势。
	for i := 0; i < len(days); i++ {
		for j := i + 1; j < len(days); j++ {
			if days[j].Day < days[i].Day {
				days[i], days[j] = days[j], days[i]
			}
		}
	}
	stats.ByDay = days

	if stats.Success > 0 {
		stats.AvgSeconds = stats.TotalSeconds / float64(stats.Success)
	}
	if stats.Total > 0 {
		stats.SuccessRate = float64(stats.Success) / float64(stats.Total)
	}
	return stats, nil
}

// ParseImageTaskStatsRange 解析统计区间参数（秒级时间戳，支持天/小时相对值）。
func ParseImageTaskStatsRange(fromRaw string, toRaw string, days int) (int64, int64) {
	now := common.GetTimestamp()
	to := now
	if raw := strings.TrimSpace(toRaw); raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil {
			to = parsed
		}
	}
	from := to - int64(days)*24*3600
	if raw := strings.TrimSpace(fromRaw); raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil {
			from = parsed
		}
	}
	if from > to {
		from, to = to, from
	}
	return from, to
}
