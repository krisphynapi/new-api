package controller

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

func ListSystemInstances(c *gin.Context) {
	instances, err := model.ListSystemInstances()
	if err != nil {
		common.ApiError(c, err)
		return
	}

	now := common.GetTimestamp()
	responses := make([]model.SystemInstanceResponse, 0, len(instances))
	for _, instance := range instances {
		responses = append(responses, instance.ToResponse(now))
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    responses,
	})
}

// GetSystemLiveMetricHistory 返回指定节点的整机指标历史采样，供面积图展示。
func GetSystemLiveMetricHistory(c *gin.Context) {
	node := c.Query("node")
	if node == "" {
		node = common.NodeName
	}
	toTs := time.Now().Unix()
	fromTs := toTs - int64(30*24*time.Hour/time.Second)
	if v := c.Query("from"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil {
			fromTs = n
		}
	}
	if v := c.Query("to"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil {
			toTs = n
		}
	}
	limit := 20000
	if v := c.Query("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 20000 {
			limit = n
		}
	}
	rows, err := model.ListSystemLiveMetrics(node, fromTs, toTs, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if rows == nil {
		rows = []*model.SystemLiveMetric{}
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    rows,
	})
}

// GetSystemLiveMetrics 返回服务器实时指标（CPU/内存/磁盘/网络），供系统信息页每秒轮询。
func GetSystemLiveMetrics(c *gin.Context) {
	m := common.GetLiveMetrics()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    m,
	})
}

// GetNodeSync answers whether each node runs the latest revision of every
// sync topic.
func GetNodeSync(c *gin.Context) {
	status, err := service.GetNodeSyncStatus()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, status)
}

func DeleteStaleSystemInstances(c *gin.Context) {
	deletedCount, err := model.DeleteStaleSystemInstances(common.GetTimestamp())
	if err != nil {
		common.ApiError(c, err)
		return
	}

	common.ApiSuccess(c, gin.H{
		"deleted_count": deletedCount,
	})
}

func DeleteStaleSystemInstance(c *gin.Context) {
	nodeName := c.Param("node_name")
	if strings.TrimSpace(nodeName) == "" {
		common.ApiErrorMsg(c, "node name is required")
		return
	}

	deleted, err := model.DeleteStaleSystemInstance(nodeName, common.GetTimestamp())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !deleted {
		common.ApiErrorMsg(c, "instance is not stale or no longer exists")
		return
	}

	common.ApiSuccess(c, gin.H{
		"deleted_count": 1,
	})
}
