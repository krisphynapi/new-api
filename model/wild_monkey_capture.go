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
	"strings"
	"time"
	"unicode/utf8"
)

// 注入中心「调试模式」抓包。
//
// 用户在上游渠道上打开调试模式后，一次调用会落一条抓包记录：
//
//	BodyIn   原始请求体（客户端发给我们的原样）
//	BodyOut  改写后真正发往上游的请求体（剥离 + 参数映射 + 注入之后）
//	RespBody 上游返回体
//
// 为什么两份请求体都要存：用户排查「为什么上游收到的和我发的不一样」时，
// 只存改写后的版本看不出改了哪儿，只存原始版本又看不出最终发了什么。
// 两份并排才能一眼对照。
//
// 存储约束（都是刻意选的）：
//   - 单个字段上限 256KB，超出截断并置 Truncated —— 抓包是排查工具，
//     不是归档系统，一条 10MB 的请求把库撑爆对谁都没好处。
//   - 流式响应只存前 64KB —— 一个长对话的 SSE 流可能有几十 MB，
//     而排查「上游回了个啥」看开头足够了。
//   - 保留 7 天，写入时顺带清过期 —— 抓包里是用户的 prompt 原文，
//     没有理由长期留着。

const (
	// WildMonkeyCaptureMaxBytes 单个抓包字段（请求体/响应体）最多存多少字节。
	WildMonkeyCaptureMaxBytes = 256 * 1024
	// WildMonkeyCaptureStreamBytes 流式响应只保留前多少字节。
	WildMonkeyCaptureStreamBytes = 64 * 1024
	// WildMonkeyCaptureRetentionDays 抓包保留天数。
	WildMonkeyCaptureRetentionDays = 7
)

// WildMonkeyCapture 一次调用的请求 / 响应快照（仅调试模式开启时产生）。
type WildMonkeyCapture struct {
	Id        int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId    int    `json:"user_id" gorm:"index:idx_wm_capture_user,priority:1;not null"`
	ChannelId int    `json:"channel_id" gorm:"index;not null"`
	RequestId string `json:"request_id" gorm:"type:varchar(64);index"`
	// BodyIn 客户端原始请求体
	BodyIn string `json:"body_in" gorm:"type:text"`
	// BodyOut 剥离/映射/注入之后真正发给上游的请求体
	BodyOut string `json:"body_out" gorm:"type:text"`
	// RespBody 上游响应体（流式只存开头一段）
	RespBody string `json:"resp_body" gorm:"type:text"`
	// 原始长度（截断前），用于告诉用户「你看到的不是全部」
	BodyInBytes  int64 `json:"body_in_bytes" gorm:"bigint;default:0"`
	BodyOutBytes int64 `json:"body_out_bytes" gorm:"bigint;default:0"`
	RespBytes    int64 `json:"resp_bytes" gorm:"bigint;default:0"`
	// Stream 本次是否为流式响应
	Stream bool `json:"stream" gorm:"default:false"`
	// Truncated 任一字段被截断
	Truncated bool `json:"truncated" gorm:"default:false"`
	// Stripped 被剥离掉的注入段源文件名（逗号分隔）
	Stripped string `json:"stripped" gorm:"type:varchar(1024)"`
	Status   string `json:"status" gorm:"type:varchar(24)"`
	HttpCode int    `json:"http_code" gorm:"default:0"`
	// ExpiresAt 过期时间戳，写入时由服务端算好
	ExpiresAt int64 `json:"expires_at" gorm:"bigint;index"`
	CreatedAt int64 `json:"created_at" gorm:"bigint;index:idx_wm_capture_user,priority:2"`
}

// WildMonkeyCaptureInput 写入一条抓包所需的全部输入。
type WildMonkeyCaptureInput struct {
	UserId    int
	ChannelId int
	RequestId string
	BodyIn    []byte
	BodyOut   []byte
	RespBody  []byte
	Stream    bool
	Stripped  []string
	Status    string
	HttpCode  int
}

// truncateCaptureField 按上限截断并返回「是否截断」。
//
// 按 rune 边界截断而不是直接切字节：切在多字节字符中间会留下半个汉字，
// 前端显示成乱码，用户会以为是抓包功能坏了。
func truncateCaptureField(data []byte, limit int) (string, bool) {
	if len(data) == 0 {
		return "", false
	}
	if len(data) <= limit {
		return string(data), false
	}
	cut := limit
	for cut > 0 && !utf8.RuneStart(data[cut]) {
		cut--
	}
	return string(data[:cut]) + "\n…（已截断）", true
}

// RecordWildMonkeyCapture 写入一条抓包记录，并顺带清理过期数据。
//
// 清理放在写入路径上而不是后台定时任务：抓包表只在调试时增长，
// 写入本身就是低频事件，顺手删一次旧数据比多养一个 goroutine 划算。
func RecordWildMonkeyCapture(in WildMonkeyCaptureInput) error {
	bodyIn, truncIn := truncateCaptureField(in.BodyIn, WildMonkeyCaptureMaxBytes)
	bodyOut, truncOut := truncateCaptureField(in.BodyOut, WildMonkeyCaptureMaxBytes)

	respLimit := WildMonkeyCaptureMaxBytes
	if in.Stream {
		respLimit = WildMonkeyCaptureStreamBytes
	}
	respBody, truncResp := truncateCaptureField(in.RespBody, respLimit)

	// 流式响应被检查时，如果原始长度超过流式上限也算截断。
	truncated := truncIn || truncOut || truncResp

	now := time.Now().Unix()
	rec := &WildMonkeyCapture{
		UserId:       in.UserId,
		ChannelId:    in.ChannelId,
		RequestId:    in.RequestId,
		BodyIn:       bodyIn,
		BodyOut:      bodyOut,
		RespBody:     respBody,
		BodyInBytes:  int64(len(in.BodyIn)),
		BodyOutBytes: int64(len(in.BodyOut)),
		RespBytes:    int64(len(in.RespBody)),
		Stream:       in.Stream,
		Truncated:    truncated,
		Stripped:     strings.Join(in.Stripped, ","),
		Status:       in.Status,
		HttpCode:     in.HttpCode,
		ExpiresAt:    now + WildMonkeyCaptureRetentionDays*24*3600,
		CreatedAt:    now,
	}
	if err := DB.Create(rec).Error; err != nil {
		return err
	}
	purgeWildMonkeyCaptures(now)
	return nil
}

// purgeWildMonkeyCaptures 删除已过期的抓包。
func purgeWildMonkeyCaptures(now int64) {
	if err := DB.Where("expires_at > 0 AND expires_at < ?", now).
		Delete(&WildMonkeyCapture{}).Error; err != nil {
		// 清理失败不影响主流程（抓包已经写进去了）。
		return
	}
}

// WildMonkeyCapturePage 抓包列表分页结果。
type WildMonkeyCapturePage struct {
	Items    []*WildMonkeyCapture `json:"items"`
	Total    int64                `json:"total"`
	Page     int                  `json:"page"`
	PageSize int                  `json:"page_size"`
}

// ListWildMonkeyCaptures 查询某用户（可限定渠道）的抓包，按时间倒序分页。
func ListWildMonkeyCaptures(userId, channelId, page, pageSize int) (*WildMonkeyCapturePage, error) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}

	countQ := DB.Model(&WildMonkeyCapture{}).Where("user_id = ?", userId)
	if channelId > 0 {
		countQ = countQ.Where("channel_id = ?", channelId)
	}
	var total int64
	if err := countQ.Count(&total).Error; err != nil {
		return nil, err
	}

	findQ := DB.Where("user_id = ?", userId)
	if channelId > 0 {
		findQ = findQ.Where("channel_id = ?", channelId)
	}
	list := make([]*WildMonkeyCapture, 0)
	if err := findQ.Order("id desc").
		Limit(pageSize).Offset((page - 1) * pageSize).
		Find(&list).Error; err != nil {
		return nil, err
	}
	return &WildMonkeyCapturePage{Items: list, Total: total, Page: page, PageSize: pageSize}, nil
}

// GetWildMonkeyCapture 取单条抓包（限定归属用户，避免越权读别人的请求内容）。
func GetWildMonkeyCapture(userId, captureId int) (*WildMonkeyCapture, error) {
	var cap WildMonkeyCapture
	if err := DB.Where("id = ? AND user_id = ?", captureId, userId).First(&cap).Error; err != nil {
		return nil, err
	}
	return &cap, nil
}

// DeleteWildMonkeyCapture 删除单条抓包。
func DeleteWildMonkeyCapture(userId, captureId int) error {
	return DB.Where("id = ? AND user_id = ?", captureId, userId).
		Delete(&WildMonkeyCapture{}).Error
}

// ClearWildMonkeyCaptures 清空某用户（可限定渠道）的全部抓包。
func ClearWildMonkeyCaptures(userId, channelId int) error {
	q := DB.Where("user_id = ?", userId)
	if channelId > 0 {
		q = q.Where("channel_id = ?", channelId)
	}
	return q.Delete(&WildMonkeyCapture{}).Error
}
