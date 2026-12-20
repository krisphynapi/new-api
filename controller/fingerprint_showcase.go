package controller

import (
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/fingerprint"

	"github.com/gin-gonic/gin"
)

// ListFingerprintShowcaseJobs 检测中心展示区统一列表：把 probe 四类测试与指纹检测合并分页。
// personal 看当前用户全部状态；all 仅看已完成的公开结果，且不暴露测试人。
// 点赞数公开；点踩数只返回给管理员，且只在全站视图返回。
func ListFingerprintShowcaseJobs(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "20"))
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))
	if offset < 0 {
		offset = 0
	}
	scope := strings.TrimSpace(c.DefaultQuery("scope", "personal"))
	personal := scope != "all"
	testType := strings.TrimSpace(c.Query("test_type"))
	if testType != "" && testType != "fingerprint" && !isProbeTestType(testType) {
		common.ApiErrorMsg(c, "invalid test_type")
		return
	}
	group := strings.TrimSpace(c.Query("group"))
	modelName := strings.TrimSpace(c.Query("model"))
	userId := c.GetInt("id")
	isAdmin := c.GetInt("role") >= 10

	refs, total, err := model.ListShowcaseJobRefs(userId, personal, testType, group, modelName, limit, offset)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	probeIds := make([]int64, 0, len(refs))
	fingerprintIds := make([]int64, 0, len(refs))
	for _, ref := range refs {
		if ref.Source == "fingerprint" {
			fingerprintIds = append(fingerprintIds, ref.Id)
		} else {
			probeIds = append(probeIds, ref.Id)
		}
	}
	probeJobs, err := model.GetFingerprintProbeJobsByIDs(probeIds)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	fingerprintJobs, err := model.GetFingerprintJobsByIDs(fingerprintIds)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	fpVotes, err := model.GetFingerprintJobVoteCounts(fingerprintIds)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	items := make([]gin.H, 0, len(refs))
	for _, ref := range refs {
		if ref.Source == "fingerprint" {
			job, ok := fingerprintJobs[ref.Id]
			if !ok {
				continue
			}
			counts := fpVotes[ref.Id]
			items = append(items, fingerprintShowcaseSummary(job, counts, isAdmin && !personal))
			continue
		}
		job, ok := probeJobs[ref.Id]
		if !ok {
			continue
		}
		privateCopy := *job
		privateCopy.UserId = 0
		privateCopy.Username = ""
		privateCopy.Email = ""
		item := probeJobSummary(&privateCopy, isAdmin && !personal, personal)
		item["source"] = "probe"
		items = append(items, item)
	}
	common.ApiSuccess(c, gin.H{"jobs": items, "total": total})
}

func fingerprintShowcaseSummary(job *model.FingerprintJob, counts model.ShowcaseVoteCounts, includeDislike bool) gin.H {
	progress := job.Progress
	if raw, ok := fingerprintLiveJobs.Load(job.Id); ok {
		if live, ok := raw.(*fingerprintLiveJob); ok {
			if current := live.progress(); current > progress {
				progress = current
			}
		}
	}
	item := gin.H{
		"source":        "fingerprint",
		"id":            job.Id,
		"group":         job.Group,
		"model":         job.Model,
		"model_display": job.ModelDisplay,
		"test_type":     "fingerprint",
		"test_label":    "指纹测试",
		"status":        job.Status,
		"stage":         job.Stage,
		"progress":      progress,
		"record_id":     job.RecordId,
		"error":         job.Error,
		"like_count":    counts.Like,
		"created_at":    job.CreatedAt,
		"started_at":    job.StartedAt,
		"finished_at":   job.FinishedAt,
	}
	if includeDislike {
		item["dislike_count"] = counts.Dislike
	}
	if job.Analysis != "" {
		var analysis fingerprint.Analysis
		if err := common.Unmarshal([]byte(job.Analysis), &analysis); err == nil {
			item["decision"] = analysis.Decision
			item["prediction"] = analysis.Prediction
			item["prediction_name"] = analysis.PredictionName
			item["probability"] = probabilityValue(analysis.Probability)
			item["used_outputs"] = analysis.UsedOutputs
			item["palette"] = analysis.Palette
		}
	}
	return item
}

// VoteFingerprintJob 给全站指纹检测结果点赞/点踩（与 probe 投票相同的正负 1 语义）。
func VoteFingerprintJob(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid job id")
		return
	}
	var req struct {
		Value int `json:"value"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil || (req.Value != 1 && req.Value != -1) {
		common.ApiErrorMsg(c, "value must be 1 or -1")
		return
	}
	job, err := model.GetFingerprintJob(id)
	if err != nil || job.Status != "done" {
		common.ApiErrorMsg(c, "job not found")
		return
	}
	counts, err := model.VoteFingerprintJob(id, c.GetInt("id"), req.Value)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	resp := gin.H{"like_count": counts.Like}
	if c.GetInt("role") >= 10 {
		resp["dislike_count"] = counts.Dislike
	}
	common.ApiSuccess(c, resp)
}
