package model

import (
	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// ShowcaseVoteCounts 是展示区一条指纹测试结果的赞/踩汇总。
type ShowcaseVoteCounts struct {
	Like    int
	Dislike int
}

// FingerprintProbeVote 是历史通用投票表：现在只有指纹测试结果使用它，
// 通过给 fingerprint_jobs.id 取负数作为独立命名空间，避免和其他记录冲突。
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

// ListFingerprintShowcaseJobs 返回指纹测试展示区列表。
// personal=true 看本人全部状态；全站只看已完成结果，且不暴露测试人。
func ListFingerprintShowcaseJobs(userId int, personal bool, group, modelName string, limit, offset int) ([]FingerprintJob, int64, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}
	query := DB.Model(&FingerprintJob{})
	if personal {
		query = query.Where("user_id = ?", userId)
	} else {
		query = query.Where("status = ?", "done")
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
	var jobs []FingerprintJob
	if err := query.Order("created_at DESC, id DESC").Limit(limit).Offset(offset).Find(&jobs).Error; err != nil {
		return nil, 0, err
	}
	return jobs, total, nil
}

// 指纹检测任务表本身没有点赞/点踩列，为了不改表结构，投票记录复用
// fingerprint_probe_votes，并给指纹任务的 job_id 取负数作为独立命名空间。
func fingerprintJobVoteKey(jobId int64) int64 {
	return -jobId
}

// VoteFingerprintJob 记录/切换当前用户对一条已完成的指纹检测记录的赞或踩。
// 再点同方向取消，点另一方向切换。
func VoteFingerprintJob(jobId int64, userId int, value int) (ShowcaseVoteCounts, error) {
	key := fingerprintJobVoteKey(jobId)
	var counts ShowcaseVoteCounts
	err := DB.Transaction(func(tx *gorm.DB) error {
		var job FingerprintJob
		if err := tx.First(&job, jobId).Error; err != nil {
			return err
		}
		var vote FingerprintProbeVote
		err := tx.Where("job_id = ? AND user_id = ?", key, userId).First(&vote).Error
		switch {
		case err == gorm.ErrRecordNotFound:
			now := common.GetTimestamp()
			if err := tx.Create(&FingerprintProbeVote{
				JobId: key, UserId: userId, Value: value, CreatedAt: now, UpdatedAt: now,
			}).Error; err != nil {
				return err
			}
		case err != nil:
			return err
		case vote.Value == value:
			if err := tx.Where("id = ?", vote.Id).Delete(&FingerprintProbeVote{}).Error; err != nil {
				return err
			}
		default:
			if err := tx.Model(&FingerprintProbeVote{}).Where("id = ?", vote.Id).
				Updates(map[string]any{"value": value, "updated_at": common.GetTimestamp()}).Error; err != nil {
				return err
			}
		}
		var rows []struct {
			Value int
			Total int
		}
		if err := tx.Model(&FingerprintProbeVote{}).
			Select("value, count(*) as total").
			Where("job_id = ?", key).
			Group("value").
			Scan(&rows).Error; err != nil {
			return err
		}
		for _, row := range rows {
			if row.Value > 0 {
				counts.Like = row.Total
			} else if row.Value < 0 {
				counts.Dislike = row.Total
			}
		}
		return nil
	})
	return counts, err
}

// GetFingerprintJobVoteCounts 批量取指纹任务点赞/点踩数量，供展示区列表拼装摘要。
func GetFingerprintJobVoteCounts(jobIds []int64) (map[int64]ShowcaseVoteCounts, error) {
	result := make(map[int64]ShowcaseVoteCounts, len(jobIds))
	if len(jobIds) == 0 {
		return result, nil
	}
	keys := make([]int64, 0, len(jobIds))
	for _, id := range jobIds {
		keys = append(keys, fingerprintJobVoteKey(id))
	}
	var rows []struct {
		JobId int64
		Value int
		Total int
	}
	if err := DB.Model(&FingerprintProbeVote{}).
		Select("job_id, value, count(*) as total").
		Where("job_id IN ?", keys).
		Group("job_id, value").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		jobId := -row.JobId
		counts := result[jobId]
		if row.Value > 0 {
			counts.Like = row.Total
		} else if row.Value < 0 {
			counts.Dislike = row.Total
		}
		result[jobId] = counts
	}
	return result, nil
}
