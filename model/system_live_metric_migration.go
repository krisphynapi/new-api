package model

import (
	"fmt"

	"gorm.io/gorm"
)

// migrateSystemLiveMetricUniqueIndex 把历史遗留的非唯一 idx_syslive_node_ts
// 删除，让 AutoMigrate 按结构体 tag 重建为唯一索引。这样 ON CONFLICT 才能工作。
func migrateSystemLiveMetricUniqueIndex(db *gorm.DB) error {
	if db == nil || !db.Migrator().HasTable(&SystemLiveMetric{}) {
		return nil
	}
	indexes, err := db.Migrator().GetIndexes(&SystemLiveMetric{})
	if err != nil {
		return fmt.Errorf("inspect system_live_metrics indexes: %w", err)
	}
	for _, idx := range indexes {
		if idx.Name() != "idx_syslive_node_ts" {
			continue
		}
		// 已经是唯一索引则无需处理
		isUnique, _ := idx.Unique()
		if isUnique {
			continue
		}
		if err := db.Migrator().DropIndex(&SystemLiveMetric{}, "idx_syslive_node_ts"); err != nil {
			return fmt.Errorf("drop legacy system_live_metrics index: %w", err)
		}
		break
	}
	return nil
}
