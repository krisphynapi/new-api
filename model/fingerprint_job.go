package model

import (
	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// FingerprintJob 是一次排队执行的指纹检测任务。
//
// 与 FingerprintRecord 的区别：record 只存结论，job 存完整过程（挑战、回答、进度、结论），
// 页面靠轮询 job 看进度。评分在服务端完成，浏览器只提交与读取。
//
// 同样遵守「记录公开、测试人不可见」：UserId / Username 打 json:"-"，接口不返回。
type FingerprintJob struct {
	Id           int64  `json:"id" gorm:"primaryKey"`
	Group        string `json:"group" gorm:"type:varchar(64);index"`
	Model        string `json:"model" gorm:"type:varchar(128);index"`
	ModelDisplay string `json:"model_display" gorm:"type:varchar(128)"`
	Status       string `json:"status" gorm:"type:varchar(16);index"` // queued / running / done / failed
	Stage        string `json:"stage" gorm:"type:varchar(16)"`        // queued / sampling / scoring / finished
	Progress     int    `json:"progress"`
	Challenges   string `json:"challenges" gorm:"type:text"`
	Samples      string `json:"samples" gorm:"type:text"`
	Analysis     string `json:"analysis" gorm:"type:text"`
	RecordId     int64  `json:"record_id"`
	Error        string `json:"error" gorm:"type:text"`
	CreatedAt    int64  `json:"created_at" gorm:"index"`
	StartedAt    int64  `json:"started_at"`
	FinishedAt   int64  `json:"finished_at"`
	UserId       int    `json:"-" gorm:"index"`
	Username     string `json:"-" gorm:"type:varchar(64)"`
}

func (FingerprintJob) TableName() string {
	return "fingerprint_jobs"
}

func CreateFingerprintJob(job *FingerprintJob) error {
	if job.Challenges == "" {
		job.Challenges = "[]"
	}
	if job.Samples == "" {
		job.Samples = "[]"
	}
	return DB.Create(job).Error
}

func GetFingerprintJob(id int64) (*FingerprintJob, error) {
	var job FingerprintJob
	if err := DB.First(&job, id).Error; err != nil {
		return nil, err
	}
	return &job, nil
}

func UpdateFingerprintJobFields(id int64, fields map[string]any) error {
	return DB.Model(&FingerprintJob{}).Where("id = ?", id).Updates(fields).Error
}

// ListFingerprintJobs 返回公开任务列表；调用方只读公开字段。
func ListFingerprintJobs(limit, offset int, group, modelName string) ([]FingerprintJob, int64, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}
	query := DB.Model(&FingerprintJob{})
	if group != "" {
		query = query.Where(commonGroupCol+" = ?", group)
	}
	if modelName != "" {
		query = query.Where("model = ?", modelName)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var jobs []FingerprintJob
	if err := query.Order("created_at DESC, id DESC").Limit(limit).Offset(offset).Find(&jobs).Error; err != nil {
		return nil, 0, err
	}
	return jobs, total, nil
}

// CountActiveFingerprintJobs 统计该用户排队中/执行中的任务，用于限制并发刷任务。
func CountActiveFingerprintJobs(userId int) (int64, error) {
	var count int64
	err := DB.Model(&FingerprintJob{}).
		Where("user_id = ? AND status IN ?", userId, []string{"queued", "running"}).
		Count(&count).Error
	return count, err
}

// DeleteFingerprintJobs 删除若干条检测记录，连同它们写下的公开结论行一起清掉，
// 避免列表删了而 record 表里还留一条孤儿。只给管理员用，鉴权在路由层。
func DeleteFingerprintJobs(ids []int64) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	var deleted int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		var jobs []FingerprintJob
		if err := tx.Where("id IN ?", ids).Find(&jobs).Error; err != nil {
			return err
		}
		if len(jobs) == 0 {
			return nil
		}
		recordIds := make([]int64, 0, len(jobs))
		for _, job := range jobs {
			if job.RecordId > 0 {
				recordIds = append(recordIds, job.RecordId)
			}
		}
		if len(recordIds) > 0 {
			if err := tx.Where("id IN ?", recordIds).Delete(&FingerprintRecord{}).Error; err != nil {
				return err
			}
		}
		result := tx.Where("id IN ?", ids).Delete(&FingerprintJob{})
		if result.Error != nil {
			return result.Error
		}
		voteKeys := make([]int64, 0, len(jobs))
		for _, job := range jobs {
			voteKeys = append(voteKeys, fingerprintJobVoteKey(job.Id))
		}
		if len(voteKeys) > 0 {
			if err := tx.Where("job_id IN ?", voteKeys).Delete(&FingerprintProbeVote{}).Error; err != nil {
				return err
			}
		}
		deleted = result.RowsAffected
		return nil
	})
	return deleted, err
}

// RecoverInterruptedFingerprintJobs 把进程重启后遗留的 running 任务标记为失败。
// 任务体不落盘，重启后无法续跑，如实标记比永远卡住好。
func RecoverInterruptedFingerprintJobs() error {
	return DB.Model(&FingerprintJob{}).
		Where("status = ?", "running").
		Updates(map[string]any{
			"status":      "failed",
			"stage":       "finished",
			"error":       "服务重启，任务已中断，请重新提交",
			"finished_at": common.GetTimestamp(),
		}).Error
}
