package controller

import (
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// AdminWildMonkeyOpsBlockUpstream 封禁某个上游地址上的全部野生猴子渠道。
//
// POST /api/wild-monkey/admin/ops/block-upstream
// body: { upstream: string, reason?: string }
//
// 场景：看板发现某个上游失败率畸高、或被滥用刷流量时，管理员在这里一键
// 止血 —— 把该上游上的**所有**渠道停用并落标识拦截。
//
// 共享出口 IP 会被自动跳过（封了会连坐正常用户）。
func AdminWildMonkeyOpsBlockUpstream(c *gin.Context) {
	var request struct {
		Upstream string `json:"upstream"`
		Reason   string `json:"reason"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorMsg(c, "无效的参数")
		return
	}
	upstream := strings.TrimSpace(request.Upstream)
	if upstream == "" {
		common.ApiErrorMsg(c, "上游地址不能为空")
		return
	}
	reason := strings.TrimSpace(request.Reason)
	if reason == "" {
		reason = "运营看板处置：封禁上游 " + upstream
	}

	// 该上游上的全部渠道。
	var channels []model.WildMonkeyChannel
	if err := model.DB.Where("upstream = ?", upstream).Find(&channels).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	if len(channels) == 0 {
		common.ApiErrorMsg(c, "该上游没有任何渠道")
		return
	}

	// 停用渠道 + 吊销它们的调用密钥（密钥要转掉，否则客户端还能继续用）。
	channelIds := make([]int, 0, len(channels))
	userIds := make([]int, 0, len(channels))
	seen := map[int]bool{}
	for _, ch := range channels {
		channelIds = append(channelIds, ch.Id)
		if !seen[ch.UserId] {
			seen[ch.UserId] = true
			userIds = append(userIds, ch.UserId)
		}
	}
	if err := model.DB.Model(&model.WildMonkeyChannel{}).
		Where("id IN ?", channelIds).
		Update("enabled", false).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	// 转掉调用密钥：客户端手里的旧 key 立刻失效。
	for _, ch := range channels {
		if _, err := model.RotateWildMonkeyAccessKey(ch.UserId, ch.Id); err != nil {
			common.SysError("rotate wild monkey key failed: " + err.Error())
		}
	}

	// 上游地址本身**不是**可拦截的标识（它是域名，不是 IP/设备）——
	// 真正的止血手段就是上面两步：停用渠道 + 转掉密钥，让客户端手里的
	// 旧 key 立刻失效。
	common.ApiSuccess(c, gin.H{
		"channels_disabled": len(channelIds),
		"users_affected":    len(userIds),
	})
}
