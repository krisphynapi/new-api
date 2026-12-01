package model

import (
	"gorm.io/gorm/clause"
)

// SystemLiveMetric 历史整机指标采样，每 5 秒一条，保留 30 天。
type SystemLiveMetric struct {
	ID           int64   `json:"id" gorm:"primaryKey;autoIncrement"`
	NodeName     string  `json:"node_name" gorm:"type:varchar(128);uniqueIndex:idx_syslive_node_ts,priority:1"`
	Timestamp    int64   `json:"timestamp" gorm:"bigint;uniqueIndex:idx_syslive_node_ts,priority:2"`
	CPUPercent   float64 `json:"cpu_percent"`
	MemPercent   float64 `json:"memory_percent"`
	MemUsed      uint64  `json:"memory_used"`
	MemTotal     uint64  `json:"memory_total"`
	DiskPercent  float64 `json:"disk_percent"`
	DiskUsed     uint64  `json:"disk_used"`
	DiskTotal    uint64  `json:"disk_total"`
	NetRxBps     float64 `json:"net_rx_bps"`
	NetTxBps     float64 `json:"net_tx_bps"`
	NetRxTotal   uint64  `json:"net_rx_total"`
	NetTxTotal   uint64  `json:"net_tx_total"`
	Load1        float64 `json:"load1"`
	Load5        float64 `json:"load5"`
	Load15       float64 `json:"load15"`
	DiskReadBps  float64 `json:"disk_read_bps"`
	DiskWriteBps float64 `json:"disk_write_bps"`
	ProcessCount int64   `json:"process_count"`
}

func (SystemLiveMetric) TableName() string { return "system_live_metrics" }

func InsertSystemLiveMetric(m *SystemLiveMetric) error {
	return DB.Create(m).Error
}

// ListSystemLiveMetrics 查询指定节点在 [fromTs, toTs] 区间的采样，按时间升序。
func ListSystemLiveMetrics(nodeName string, fromTs, toTs int64, limit int) ([]*SystemLiveMetric, error) {
	var rows []*SystemLiveMetric
	q := DB.Where("node_name = ? AND timestamp >= ? AND timestamp <= ?", nodeName, fromTs, toTs).
		Order("timestamp asc")
	if limit > 0 {
		q = q.Limit(limit)
	}
	err := q.Find(&rows).Error
	return rows, err
}

// DeleteSystemLiveMetricsBefore 清理指定时间之前的采样。
func DeleteSystemLiveMetricsBefore(beforeTs int64) error {
	return DB.Where("timestamp < ?", beforeTs).Delete(&SystemLiveMetric{}).Error
}

// UpsertSystemLiveMetric 按 (node_name,timestamp) 去重写入。
func UpsertSystemLiveMetric(m *SystemLiveMetric) error {
	return DB.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "node_name"}, {Name: "timestamp"}},
		DoNothing: true,
	}).Create(m).Error
}

