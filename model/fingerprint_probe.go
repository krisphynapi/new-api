package model

import (
	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// FingerprintProbeJob 是「检测中心 - 测试区」里一次服务端测试任务。
//
// 与指纹检测（FingerprintJob）分开存：指纹是采样 300 个数做模型归属打分，
// 这里的 probe 是连通性 / 工具调用 / 长上下文 / 智商（SVG 校验码）四类检查。
// Email、UserId、Username 属于测试人隐私，公开列表接口不返回。
type FingerprintProbeJob struct {
	Id           int64  `json:"id" gorm:"primaryKey"`
	Group        string `json:"group" gorm:"type:varchar(64);index"`
	Model        string `json:"model" gorm:"type:varchar(128);index"`
	ModelDisplay string `json:"model_display" gorm:"type:varchar(128)"`
	TestType     string `json:"test_type" gorm:"type:varchar(24);index"` // connectivity / tool_call / context / iq
	Status       string `json:"status" gorm:"type:varchar(16);index"`    // queued / running / done / failed
	CostDisplay  string `json:"cost_display" gorm:"type:varchar(64)"`
	Result       string `json:"result" gorm:"type:text"`
	Error        string `json:"error" gorm:"type:text"`
	LikeCount    int    `json:"like_count"`
	DislikeCount int    `json:"dislike_count"`
	CreatedAt    int64  `json:"created_at" gorm:"index"`
	StartedAt    int64  `json:"started_at"`
	FinishedAt   int64  `json:"finished_at"`
	UserId       int    `json:"-" gorm:"index"`
	Username     string `json:"-" gorm:"type:varchar(64)"`
	Email        string `json:"-" gorm:"type:varchar(255)"`
}

func (FingerprintProbeJob) TableName() string {
	return "fingerprint_probe_jobs"
}

// FingerprintProbeVote 记录每个用户对全站测试结果的一次点赞/批评（+1 / -1）。
type FingerprintProbeVote struct {
	Id        int64 `json:"-" gorm:"primaryKey"`
	JobId     int64 `json:"-" gorm:"uniqueIndex:idx_probe_vote_job_user"`
	UserId    int   `json:"-" gorm:"uniqueIndex:idx_probe_vote_job_user;index"`
	Value     int   `json:"-"`
	CreatedAt int64 `json:"-"`
	UpdatedAt int64 `json:"-"`
}

func (FingerprintProbeVote) TableName() string {
	return "fingerprint_probe_votes"
}

func CreateFingerprintProbeJob(job *FingerprintProbeJob) error {
	if job.Result == "" {
		job.Result = "{}"
	}
	return DB.Create(job).Error
}

func GetFingerprintProbeJob(id int64) (*FingerprintProbeJob, error) {
	var job FingerprintProbeJob
	if err := DB.First(&job, id).Error; err != nil {
		return nil, err
	}
	return &job, nil
}

func UpdateFingerprintProbeJobFields(id int64, fields map[string]any) error {
	return DB.Model(&FingerprintProbeJob{}).Where("id = ?", id).Updates(fields).Error
}

func CountActiveFingerprintProbeJobs(userId int) (int64, error) {
	var count int64
	err := DB.Model(&FingerprintProbeJob{}).
		Where("user_id = ? AND status IN ?", userId, []string{"queued", "running"}).
		Count(&count).Error
	return count, err
}

func RecoverInterruptedFingerprintProbeJobs() error {
	return DB.Model(&FingerprintProbeJob{}).
		Where("status = ?", "running").
		Updates(map[string]any{
			"status": "failed", "error": "服务重启，任务已中断", "finished_at": common.GetTimestamp(),
		}).Error
}

// ListFingerprintProbeJobs 列表查询。personal=true 时按 userId 过滤全部状态；
// 全站只返回已完成（done）的结果，避免把别人的失败任务或排队信息放出去。
func ListFingerprintProbeJobs(userId int, personal bool, testType, group, modelName string, limit, offset int) ([]FingerprintProbeJob, int64, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}
	query := DB.Model(&FingerprintProbeJob{})
	if personal {
		query = query.Where("user_id = ?", userId)
	} else {
		query = query.Where("status = ?", "done")
	}
	if testType != "" {
		query = query.Where("test_type = ?", testType)
	}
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
	var jobs []FingerprintProbeJob
	if err := query.Order("created_at DESC, id DESC").Limit(limit).Offset(offset).Find(&jobs).Error; err != nil {
		return nil, 0, err
	}
	return jobs, total, nil
}

// VoteFingerprintProbeJob 记录/切换当前用户对一条测试结果的赞或踩（+1 / -1）。
// 同一用户再次点同一个方向视为取消；点另一个方向视为切换。
func VoteFingerprintProbeJob(jobId int64, userId int, value int) (*FingerprintProbeJob, error) {
	var job FingerprintProbeJob
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&job, jobId).Error; err != nil {
			return err
		}
		var vote FingerprintProbeVote
		err := tx.Where("job_id = ? AND user_id = ?", jobId, userId).First(&vote).Error
		if err == gorm.ErrRecordNotFound {
			now := common.GetTimestamp()
			if err := tx.Create(&FingerprintProbeVote{JobId: jobId, UserId: userId, Value: value, CreatedAt: now, UpdatedAt: now}).Error; err != nil {
				return err
			}
			field := "like_count"
			if value < 0 {
				field = "dislike_count"
			}
			return tx.Model(&FingerprintProbeJob{}).Where("id = ?", jobId).UpdateColumn(field, gorm.Expr(field+" + 1")).Error
		}
		if err != nil {
			return err
		}
		oldField, newField := "like_count", "dislike_count"
		if vote.Value < 0 {
			oldField, newField = "dislike_count", "like_count"
		}
		switch {
		case vote.Value == value:
			if err := tx.Where("id = ?", vote.Id).Delete(&FingerprintProbeVote{}).Error; err != nil {
				return err
			}
			return tx.Model(&FingerprintProbeJob{}).Where("id = ?", jobId).
				UpdateColumn(oldField, gorm.Expr("CASE WHEN "+oldField+" > 0 THEN "+oldField+" - 1 ELSE 0 END")).Error
		default:
			if err := tx.Model(&FingerprintProbeVote{}).Where("id = ?", vote.Id).
				Updates(map[string]any{"value": value, "updated_at": common.GetTimestamp()}).Error; err != nil {
				return err
			}
			if err := tx.Model(&FingerprintProbeJob{}).Where("id = ?", jobId).
				UpdateColumn(oldField, gorm.Expr("CASE WHEN "+oldField+" > 0 THEN "+oldField+" - 1 ELSE 0 END")).Error; err != nil {
				return err
			}
			return tx.Model(&FingerprintProbeJob{}).Where("id = ?", jobId).
				UpdateColumn(newField, gorm.Expr(newField+" + 1")).Error
		}
	})
	if err != nil {
		return nil, err
	}
	if err := DB.First(&job, jobId).Error; err != nil {
		return nil, err
	}
	return &job, nil
}

func DeleteFingerprintProbeJob(id int64) (int64, error) {
	var deleted int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		result := tx.Where("id = ?", id).Delete(&FingerprintProbeJob{})
		if result.Error != nil {
			return result.Error
		}
		deleted = result.RowsAffected
		if deleted == 0 {
			return nil
		}
		return tx.Where("job_id = ?", id).Delete(&FingerprintProbeVote{}).Error
	})
	return deleted, err
}
