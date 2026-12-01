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
*/
package model

import "github.com/QuantumNous/new-api/common"

// TTSJob 记录原生 /v1/tts/ 异步任务与提交者的归属关系。
// 用于轮询时校验「只能查询自己的任务」，并保留计费与统计所需的上下文。
type TTSJob struct {
	Id        int64  `json:"id" gorm:"primaryKey"`
	Uuid      string `json:"uuid" gorm:"type:varchar(64);uniqueIndex"`
	UserId    int    `json:"user_id" gorm:"index"`
	TokenId   int    `json:"token_id"`
	ChannelId int    `json:"channel_id"`
	Model     string `json:"model" gorm:"type:varchar(128)"`
	Chars     int    `json:"chars"`
	Quota     int    `json:"quota"`
	Status    string `json:"status" gorm:"type:varchar(32)"`
	ResultUrl string `json:"result_url" gorm:"type:text"`
	CreatedAt int64  `json:"created_at" gorm:"index"`
	UpdatedAt int64  `json:"updated_at"`
}

func (TTSJob) TableName() string {
	return "tts_jobs"
}

func InsertTTSJob(job *TTSJob) error {
	return DB.Create(job).Error
}

func GetTTSJobByUuid(uuid string) (*TTSJob, error) {
	var job TTSJob
	if err := DB.Where("uuid = ?", uuid).First(&job).Error; err != nil {
		return nil, err
	}
	return &job, nil
}

func UpdateTTSJobResult(uuid, status, resultUrl string) {
	updates := map[string]any{"status": status, "updated_at": common.GetTimestamp()}
	if resultUrl != "" {
		updates["result_url"] = resultUrl
	}
	_ = DB.Model(&TTSJob{}).Where("uuid = ?", uuid).Updates(updates).Error
}
