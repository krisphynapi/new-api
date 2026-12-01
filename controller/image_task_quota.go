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
// ----------------------------------------------------------------------------
// 图像生成 · 每用户空间配额管理（Krisphyn 魔改）
//  - 每个用户一个独立空间，默认 20MiB，配额由系统管理员在「系统设置」配置
//    option key = image_quota_bytes（字节数）。
//  - 空间满时继续生成，自动删除该用户最旧的图片（按提交时间最早）。
//  - 提供 GET /api/image-tasks/quota 返回当前用户已用空间/配额。
// ----------------------------------------------------------------------------
package controller

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// imageQuotaOptionKey 全局配额 option key（字节数）。
const imageQuotaOptionKey = "image_quota_bytes"

// defaultImageQuotaBytes 每用户默认空间配额 = 20MiB。
const defaultImageQuotaBytes = 20 << 20

// imageQuotaBytes 读取每用户空间配额（字节），失败/未配置回退默认 20MiB。
func imageQuotaBytes() int64 {
	raw := strings.TrimSpace(common.OptionMap[imageQuotaOptionKey])
	if raw == "" {
		return defaultImageQuotaBytes
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || n <= 0 {
		return defaultImageQuotaBytes
	}
	return n
}

// mediaFilePattern 校验本地媒体文件名（32 位 hex + 图片/音频/视频扩展名）。
var mediaFilePattern = regexp.MustCompile(`^[a-f0-9]{32}\.(png|jpg|jpeg|webp|gif|mp3|wav|ogg|opus|flac|aac|mp4|webm|mov)$`)

// mediaFileNameFromURL 从自托管 URL 中提取存储文件名（图片或音频）。
func mediaFileNameFromURL(mediaURL string) string {
	trimmed := strings.TrimSpace(mediaURL)
	if trimmed == "" {
		return ""
	}
	// /api/image-tasks/file/<md5>.<ext>
	idx := strings.LastIndex(trimmed, "/")
	if idx < 0 {
		return ""
	}
	name := trimmed[idx+1:]
	if !mediaFilePattern.MatchString(name) {
		return ""
	}
	return name
}

// userImageUsageBytes 统计某用户所有成功任务的本地文件总大小（图片 + 音频），
// 图像处理与音频处理共用同一个空间配额。
func userImageUsageBytes(userId int) int64 {
	tasks := model.GetAllUserSuccessImageTasks(userId)
	var total int64
	// 同一个存储文件可能被多条任务引用（复用旧结果），磁盘上只占一份。
	// 不去重会把同一文件按引用次数重复计入，用量被放大后触发无谓的自动清理。
	seen := make(map[string]struct{})
	for _, t := range tasks {
		for _, field := range []string{t.ImageUrl, t.AudioUrl, t.VideoUrl} {
			for _, url := range strings.Split(field, "\n") {
				name := mediaFileNameFromURL(url)
				if name == "" {
					continue
				}
				if _, ok := seen[name]; ok {
					continue
				}
				seen[name] = struct{}{}
				p := filepath.Join(imageTaskFileDir(), name)
				st, err := os.Stat(p)
				if err != nil || st.IsDir() {
					continue
				}
				total += st.Size()
			}
		}
	}
	return total
}

// imageStorageHasHeadroom 检查媒体存储目录是否还有余量接收一次新写入。
//
// 参考图按内容哈希落盘、不带任务归属，无法计入单个用户的空间配额，
// 因此没有这道闸时，任何人只要反复上传不同内容的图片就能把磁盘写满
// （单张 10MB、次数不限）。这里用「媒体目录全局上限」做兜底：超过上限
// 直接拒绝新上传，已存在的文件不受影响。
func imageStorageHasHeadroom(need int64) bool {
	const globalLimitBytes = int64(2) << 30 // 2GiB：媒体目录全局上限
	entries, err := os.ReadDir(imageTaskFileDir())
	if err != nil {
		// 目录尚不存在或不可读时放行，避免把正常上传堵死；
		// 真正的写盘失败会在后续 os.WriteFile 处报错并回 500。
		return true
	}
	var total int64
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, infoErr := entry.Info()
		if infoErr != nil {
			continue
		}
		total += info.Size()
	}
	return total+need <= globalLimitBytes
}

// enforceUserImageQuota 在每次成功落盘后调用：若用户空间超出配额，
// 从最旧（submit_time 最早）的成功任务开始删除，直至不超配额。
func enforceUserImageQuota(userId int) {
	quota := imageQuotaBytes()
	if quota <= 0 {
		return
	}
	// 重复调用至不超配额；单轮最多清理 50 条，防御异常数据导致死循环。
	// 每轮都全量重算用量是原来的写法（O(n²) 的 syscall）；这里仍以磁盘真实统计为准，
	// 但先算一次、每轮更新一次，并在「删了却没释放空间」时立即收手，
	// 避免文件仍被其它任务引用时空转到 50 轮上限。
	usage := userImageUsageBytes(userId)
	for round := 0; round < 50 && usage > quota; round++ {
		task := model.GetOldestUserSuccessImageTask(userId)
		if task == nil {
			return // 没有可删的成功任务
		}
		before := usage
		deleteImageTaskAndOrphanFiles(task)
		usage = userImageUsageBytes(userId)
		if usage >= before {
			return
		}
	}
}

// deleteImageTaskAndOrphanFiles 先删任务记录，再清理不再被任何任务引用的
// 本地媒体文件；任何一步失败都记录日志并中止本轮，避免留下不可追踪的孤儿文件。
func deleteImageTaskAndOrphanFiles(task *model.ImageTask) {
	if task == nil {
		return
	}
	var fileNames []string
	for _, field := range []string{task.ImageUrl, task.AudioUrl, task.VideoUrl} {
		for _, url := range strings.Split(field, "\n") {
			if name := mediaFileNameFromURL(url); name != "" {
				fileNames = append(fileNames, name)
			}
		}
	}
	if err := model.DeleteImageTask(task.Id, task.UserId); err != nil {
		common.SysLog(fmt.Sprintf("image_task delete db failed (id=%d user=%d): %s", task.Id, task.UserId, err.Error()))
		return
	}
	for _, name := range fileNames {
		referenced, err := model.ImageTaskFileReferenced(name)
		if err != nil {
			common.SysLog(fmt.Sprintf("image_task reference check failed (file=%s): %s", name, err.Error()))
			continue
		}
		if referenced {
			continue
		}
		if err := os.Remove(filepath.Join(imageTaskFileDir(), name)); err != nil && !os.IsNotExist(err) {
			common.SysLog(fmt.Sprintf("image_task file delete failed (file=%s): %s", name, err.Error()))
		}
	}
}

// GetUserImageQuota 返回当前登录用户的生图空间用量（字节）与配额。
func GetUserImageQuota(c *gin.Context) {
	userId := c.GetInt("id")
	if userId == 0 {
		c.JSON(401, gin.H{"error": gin.H{"message": "未登录", "type": "auth_error"}})
		return
	}
	quota := imageQuotaBytes()
	used := userImageUsageBytes(userId)
	c.JSON(200, gin.H{
		"success": true,
		"data": gin.H{
			"quota_bytes": quota,
			"used_bytes":  used,
		},
	})
}
