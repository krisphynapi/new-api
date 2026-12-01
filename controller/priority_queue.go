package controller

import (
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
)

// GetPriorityQueueConfig 读取并发/优先级配置（spec 191，仅 root）。
func GetPriorityQueueConfig(c *gin.Context) {
	cfg := setting.GetPriorityQueueSetting()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    cfg,
	})
}

// UpdatePriorityQueueConfig 保存并发/优先级配置（仅 root）。
func UpdatePriorityQueueConfig(c *gin.Context) {
	var req struct {
		Config string `json:"config"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	normalized, err := setting.CheckPriorityQueueJSON(req.Config)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	if err := model.UpdateOption(setting.PriorityQueueOptionKey, normalized); err != nil {
		c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
		return
	}
	// 保存后立即同步热路径标记，避免要等下一个请求才生效。
	setting.RefreshPriorityQueueActive()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    setting.GetPriorityQueueSetting(),
	})
}

// GetPriorityQueueStatus 在途/排队/拒绝计数（仅 root，供管理页轮询）。
func GetPriorityQueueStatus(c *gin.Context) {
	cfg := setting.GetPriorityQueueSetting()
	status := service.PriorityLimiterInstance.Snapshot()
	groups := make([]gin.H, 0, len(cfg.Groups))
	for _, name := range cfg.SortedPriorityGroups() {
		rule := cfg.Groups[name]
		groups = append(groups, gin.H{
			"group":            name,
			"concurrency":      rule.Concurrency,
			"pass_concurrency": rule.PassConcurrency,
			"priority":         rule.Priority,
			"queue_timeout_ms": rule.QueueTimeoutMs,
		})
	}
	c.JSON(http.StatusOK, gin.H{
		"success":  true,
		"enabled":  cfg.LimitsEnabled(),
		"status":   status,
		"rules":    groups,
		"database": strings.TrimSpace(common.OptionMap[setting.PriorityQueueOptionKey]) != "",
	})
}
