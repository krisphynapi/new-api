package service

import (
	"context"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"

	"github.com/bytedance/gopkg/util/gopool"
)

const (
	systemLiveMetricInterval = 5 * time.Second
	systemLiveMetricRetention = 30 * 24 * time.Hour
)

var systemLiveMetricOnce sync.Once

// StartSystemLiveMetricRecorder 每 5 秒把 common 采样的整机指标写入数据库，
// 并每天清理超过保留期的数据。历史数据持久化后，新版本部署也不会丢失。
func StartSystemLiveMetricRecorder() {
	systemLiveMetricOnce.Do(func() {
		gopool.Go(func() {
			cleanupTick := time.NewTicker(24 * time.Hour)
			defer cleanupTick.Stop()
			ticker := time.NewTicker(systemLiveMetricInterval)
			defer ticker.Stop()

			recordSystemLiveMetric()
			for {
				select {
				case <-ticker.C:
					recordSystemLiveMetric()
				case <-cleanupTick.C:
					cutoff := time.Now().Add(-systemLiveMetricRetention).Unix()
					if err := model.DeleteSystemLiveMetricsBefore(cutoff); err != nil {
						logger.LogWarn(context.Background(), "cleanup system live metrics failed: "+err.Error())
					}
				}
			}
		})
	})
}

func recordSystemLiveMetric() {
	m := common.GetLiveMetrics()
	if m.Timestamp == 0 {
		return
	}
	err := model.UpsertSystemLiveMetric(&model.SystemLiveMetric{
		NodeName:     common.NodeName,
		Timestamp:    m.Timestamp,
		CPUPercent:   m.CPUPercent,
		MemPercent:   m.MemPercent,
		MemUsed:      m.MemUsed,
		MemTotal:     m.MemTotal,
		DiskPercent:  m.DiskPercent,
		DiskUsed:     m.DiskUsed,
		DiskTotal:    m.DiskTotal,
		NetRxBps:     m.NetRxBps,
		NetTxBps:     m.NetTxBps,
		NetRxTotal:   m.NetRxTotal,
		NetTxTotal:   m.NetTxTotal,
		Load1:        m.Load1,
		Load5:        m.Load5,
		Load15:       m.Load15,
		DiskReadBps:  m.DiskReadBps,
		DiskWriteBps: m.DiskWriteBps,
		ProcessCount: m.ProcessCount,
	})
	if err != nil {
		logger.LogWarn(context.Background(), "record system live metric failed: "+err.Error())
	}
}
