package model

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// ImageTaskStatus values.
const (
	ImageTaskStatusQueued  = "queued"  // 已提交，等待 worker 执行
	ImageTaskStatusRunning = "running" // 执行中
	ImageTaskStatusSuccess = "success" // 成功
	ImageTaskStatusFailed  = "failed"  // 失败
)

// ImageTask 异步离线生图任务。任务创建后立即落库，由后台 worker
// (image_task_poll 系统任务) 轮询执行，用户可随时离开页面、稍后回来取图。
type ImageTask struct {
	Id      int    `json:"id"`
	UserId  int    `json:"user_id" gorm:"index"`
	TokenId int    `json:"token_id"`
	Group   string `json:"group" gorm:"type:varchar(40);index"`
	// MediaType 媒体类型：image（默认）/ audio / video。
	MediaType string `json:"media_type" gorm:"type:varchar(20);index;default:'image'"`
	TaskType  string `json:"task_type" gorm:"type:varchar(40)"` // generate / edits
	Model     string `json:"model" gorm:"type:varchar(120)"`
	Prompt    string `json:"prompt"`
	Size      string `json:"size"`
	Quality   string `json:"quality"`
	N         int    `json:"n"`
	// 音频（TTS）相关字段
	Text     string `json:"text"`
	Voice    string `json:"voice"`
	Format   string `json:"format"`
	AudioUrl string `json:"audio_url"`
	// 视频（spec 174）
	VideoUrl   string `json:"video_url"`
	Seconds    int    `json:"seconds"`
	Resolution string `json:"resolution" gorm:"type:varchar(20)"`
	Status     string `json:"status" gorm:"type:varchar(20);index"`
	Progress   string `json:"progress" gorm:"type:varchar(30);index"`
	ImageUrl   string `json:"image_url"`
	// ReferenceImages 参考图（JSON 数组：URL 或 data:base64），用于图生图/参考图生成。
	ReferenceImages string `json:"reference_images" gorm:"type:text"`
	// MaskImage 蒙版图（局部重绘用，data:base64 或 URL）。
	MaskImage string `json:"mask_image" gorm:"type:text"`
	// Seed 随机种子（用于复现同一次生成，spec249）。
	Seed       string `json:"seed" gorm:"type:varchar(32)"`
	FailReason string `json:"fail_reason"`
	ChannelId  int    `json:"channel_id"`
	SubmitTime int64  `json:"submit_time" gorm:"index"`
	StartTime  int64  `json:"start_time"`
	FinishTime int64  `json:"finish_time"`
}

func (imageTask *ImageTask) Insert() error {
	return DB.Create(imageTask).Error
}

func (imageTask *ImageTask) Update() error {
	return DB.Save(imageTask).Error
}

// UpdateWithStatus performs a conditional UPDATE guarded by fromStatus (CAS),
// so concurrent workers cannot double-execute the same queued task.
func (imageTask *ImageTask) UpdateWithStatus(fromStatus string) (bool, error) {
	result := DB.Model(imageTask).Where("status = ?", fromStatus).Select("*").Updates(imageTask)
	if result.Error != nil {
		return false, result.Error
	}
	return result.RowsAffected > 0, nil
}

// GetAllUnFinishImageTasks returns all tasks that are still queued or running.
func GetAllUnFinishImageTasks() []*ImageTask {
	var tasks []*ImageTask
	if err := DB.Where("status IN ?", []string{ImageTaskStatusQueued, ImageTaskStatusRunning}).Find(&tasks).Error; err != nil {
		return nil
	}
	return tasks
}

// RequeueStaleRunningImageTasks 回收僵死的 running 任务。
//
// worker 认领任务后会把状态写成 running；如果进程重启、数据库短暂不可用，
// 或状态写入失败，任务会永久停在 running 而不再被认领。租约到期后重新排队，
// 让它进入下一轮重试。
//
// leaseSeconds 必须显著大于单个任务的最长执行时间（视频轮询上限 10 分钟），
// 否则会把仍在执行的任务重复认领。
func RequeueStaleRunningImageTasks(leaseSeconds int64) (int64, error) {
	if leaseSeconds <= 0 {
		return 0, nil
	}
	cutoff := common.GetTimestamp() - leaseSeconds
	result := DB.Model(&ImageTask{}).
		Where("status = ? AND start_time > 0 AND start_time < ?", ImageTaskStatusRunning, cutoff).
		Updates(map[string]any{"status": ImageTaskStatusQueued, "progress": "0", "fail_reason": ""})
	return result.RowsAffected, result.Error
}

// HasUnfinishedImageTasks reports whether at least one image task is pending
// (cheap LIMIT 1 existence check). The scheduler skips creating a poll row when
// the system is idle.
func HasUnfinishedImageTasks() bool {
	var id int
	err := DB.Model(&ImageTask{}).
		Where("status IN ?", []string{ImageTaskStatusQueued, ImageTaskStatusRunning}).
		Limit(1).
		Pluck("id", &id).Error
	return err == nil && id != 0
}

func GetImageTaskById(id int) *ImageTask {
	var task *ImageTask
	if err := DB.Where("id = ?", id).First(&task).Error; err != nil {
		return nil
	}
	return task
}

func GetImageTaskByIdForUser(id int, userId int) *ImageTask {
	var task *ImageTask
	if err := DB.Where("id = ? AND user_id = ?", id, userId).First(&task).Error; err != nil {
		return nil
	}
	return task
}

func GetUserImageTasks(userId int, startIdx int, num int) []*ImageTask {
	var tasks []*ImageTask
	if err := DB.Where("user_id = ?", userId).
		Order("id desc").
		Limit(num).Offset(startIdx).
		Find(&tasks).Error; err != nil {
		return nil
	}
	return tasks
}

func CountUserImageTask(userId int) int64 {
	var total int64
	query := DB.Model(&ImageTask{}).Where("user_id = ?", userId)
	_ = query.Count(&total).Error
	return total
}

func DeleteImageTask(id int, userId int) error {
	return DB.Where("id = ? AND user_id = ?", id, userId).Delete(&ImageTask{}).Error
}

// ImageTaskFileReferenced reports whether any remaining task row still points
// to a local media filename. The controller removes the physical file only
// after deleting one task and confirming no other task references it.
func ImageTaskFileReferenced(fileName string) (bool, error) {
	if fileName == "" {
		return false, nil
	}
	// 媒体字段是换行分隔的 URL 列表（一任务多图）。LIKE 匹配会把
	// hash1.png 误判成 hash12.png 的前缀命中，因此拉取字段后精确比对。
	var rows []struct {
		ImageUrl string
		AudioUrl string
		VideoUrl string
	}
	if err := DB.Model(&ImageTask{}).
		Select("image_url", "audio_url", "video_url").
		Where("image_url LIKE ? OR audio_url LIKE ? OR video_url LIKE ?",
			"%"+fileName+"%", "%"+fileName+"%", "%"+fileName+"%").
		Find(&rows).Error; err != nil {
		return false, err
	}
	wanted := "/api/image-tasks/file/" + fileName
	for _, row := range rows {
		for _, value := range []string{row.ImageUrl, row.AudioUrl, row.VideoUrl} {
			for _, item := range strings.Split(value, "\n") {
				if strings.TrimSpace(item) == wanted {
					return true, nil
				}
			}
		}
	}
	return false, nil
}

// GetAllUserSuccessImageTasks 返回某用户全部成功生图任务（用于统计空间用量）。
// 只取统计实际需要的三个媒体地址列：整行加载会把 prompt / reference_images
// 等大字段一起搬进内存，任务多时（数千条）统计一次就是几十 MB 的浪费。
func GetAllUserSuccessImageTasks(userId int) []*ImageTask {
	var tasks []*ImageTask
	if err := DB.Select("id, image_url, audio_url, video_url").
		Where("user_id = ? AND status = ?", userId, ImageTaskStatusSuccess).
		Order("id asc").
		Find(&tasks).Error; err != nil {
		return nil
	}
	return tasks
}

// GetOldestUserSuccessImageTask 返回某用户最旧（提交最早）的一条成功任务，
// 用于空间满时自动删除。无成功任务返回 nil。
func GetOldestUserSuccessImageTask(userId int) *ImageTask {
	var task ImageTask
	err := DB.Where("user_id = ? AND status = ?", userId, ImageTaskStatusSuccess).
		Order("submit_time asc, id asc").
		Limit(1).
		First(&task).Error
	if err != nil {
		return nil
	}
	return &task
}
