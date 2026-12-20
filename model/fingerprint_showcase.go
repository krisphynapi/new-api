package model

import (
	"sort"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// 检测中心展示区把「综合测试（probe）」与「指纹检测（fingerprint）」合并展示。
// 两张表各自维护排序与分页，再由这里按 created_at DESC, id DESC 做归并，避免引入第三张表。

type ShowcaseJobRef struct {
	Source    string `json:"source"`
	Id        int64  `json:"id"`
	CreatedAt int64  `json:"created_at"`
}

type ShowcaseVoteCounts struct {
	Like    int
	Dislike int
}

// ListShowcaseJobRefs 根据筛选条件取合并后的任务引用（只含来源、ID、时间）。
// personal=true 看本人全部状态；全站只看 done，且不区分测试人。
func ListShowcaseJobRefs(userId int, personal bool, testType, group, modelName string, limit, offset int) ([]ShowcaseJobRef, int64, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}
	wantProbe := testType != "fingerprint"
	wantFingerprint := testType == "" || testType == "fingerprint"

	need := offset + limit
	refs := make([]ShowcaseJobRef, 0, need*2)
	var total int64

	if wantProbe {
		query := DB.Model(&FingerprintProbeJob{})
		if personal {
			query = query.Where("user_id = ?", userId)
		} else {
			query = query.Where("status = ?", "done")
		}
		if testType != "" && testType != "fingerprint" {
			query = query.Where("test_type = ?", testType)
		}
		if group != "" {
			query = query.Where(commonGroupCol+" = ?", group)
		}
		if modelName != "" {
			query = query.Where("model = ?", modelName)
		}
		var count int64
		if err := query.Count(&count).Error; err != nil {
			return nil, 0, err
		}
		total += count
		var rows []FingerprintProbeJob
		if err := query.Select("id", "created_at").Order("created_at DESC, id DESC").Limit(need).Offset(0).Find(&rows).Error; err != nil {
			return nil, 0, err
		}
		for _, row := range rows {
			refs = append(refs, ShowcaseJobRef{Source: "probe", Id: row.Id, CreatedAt: row.CreatedAt})
		}
	}

	if wantFingerprint {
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
		var count int64
		if err := query.Count(&count).Error; err != nil {
			return nil, 0, err
		}
		total += count
		var rows []FingerprintJob
		if err := query.Select("id", "created_at").Order("created_at DESC, id DESC").Limit(need).Offset(0).Find(&rows).Error; err != nil {
			return nil, 0, err
		}
		for _, row := range rows {
			refs = append(refs, ShowcaseJobRef{Source: "fingerprint", Id: row.Id, CreatedAt: row.CreatedAt})
		}
	}

	sort.SliceStable(refs, func(i, j int) bool {
		if refs[i].CreatedAt != refs[j].CreatedAt {
			return refs[i].CreatedAt > refs[j].CreatedAt
		}
		if refs[i].Id != refs[j].Id {
			return refs[i].Id > refs[j].Id
		}
		return refs[i].Source < refs[j].Source
	})
	if offset >= len(refs) {
		return []ShowcaseJobRef{}, total, nil
	}
	end := offset + limit
	if end > len(refs) {
		end = len(refs)
	}
	return refs[offset:end], total, nil
}

func GetFingerprintProbeJobsByIDs(ids []int64) (map[int64]*FingerprintProbeJob, error) {
	result := make(map[int64]*FingerprintProbeJob, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	var rows []FingerprintProbeJob
	if err := DB.Where("id IN ?", ids).Find(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		result[rows[i].Id] = &rows[i]
	}
	return result, nil
}

func GetFingerprintJobsByIDs(ids []int64) (map[int64]*FingerprintJob, error) {
	result := make(map[int64]*FingerprintJob, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	var rows []FingerprintJob
	if err := DB.Where("id IN ?", ids).Find(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		result[rows[i].Id] = &rows[i]
	}
	return result, nil
}

// 指纹检测任务表本身没有点赞/点踩列，为了不改表结构，投票记录复用
// fingerprint_probe_votes，并给指纹任务的 job_id 取负数作为独立命名空间。
// 表上唯一索引 (job_id, user_id) 依然成立，与正数 probe 投票互不冲突。
func fingerprintJobVoteKey(jobId int64) int64 {
	return -jobId
}

// VoteFingerprintJob 记录/切换当前用户对一条已完成的指纹检测记录的赞或踩。
// 与 probe 投票语义一致：再点同方向取消，点另一方向切换。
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
