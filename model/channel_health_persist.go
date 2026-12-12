package model

import (
	"fmt"
	"os"
	"strconv"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ChannelSmartHealth 智能路由健康记忆的持久化快照。
// 内存里的 channelHealthStore / modelHealthStore 会周期性刷写到本表，
// 进程启动时再按实例回载，避免重启后冷启动丢失已积累的成败与延迟样本。
//
// test 与 prod 共用同一个数据库，因此所有行都带 instance 维度隔离，
// 只回载/刷写本实例（NODE_NAME / SMART_HEALTH_INSTANCE，否则主机名）的数据。
type ChannelSmartHealth struct {
	ID                    int64   `json:"id" gorm:"primaryKey;autoIncrement"`
	Instance              string  `json:"instance" gorm:"type:varchar(128);uniqueIndex:idx_csh_instance_scope_key,priority:1"`
	Scope                 string  `json:"scope" gorm:"type:varchar(16);uniqueIndex:idx_csh_instance_scope_key,priority:2"`
	EntryKey              string  `json:"entry_key" gorm:"type:varchar(255);uniqueIndex:idx_csh_instance_scope_key,priority:3"`
	SuccWeight            float64 `json:"succ_weight"`
	FailWeight            float64 `json:"fail_weight"`
	EwmaTtftMs            float64 `json:"ewma_ttft_ms"`
	EwmaLatencyMs         float64 `json:"ewma_latency_ms"`
	HasTtft               bool    `json:"has_ttft"`
	HasLatency            bool    `json:"has_latency"`
	CooldownUntilUnixNano int64   `json:"cooldown_until_unix_nano"`
	LastUpdateUnixNano    int64   `json:"last_update_unix_nano"`
	UpdatedAt             int64   `json:"updated_at" gorm:"index"`
}

func (ChannelSmartHealth) TableName() string { return "channel_smart_health" }

const (
	smartHealthScopeChannel = "channel"
	smartHealthScopeModel   = "model"
	smartHealthFlushTick    = 10 * time.Second
	smartHealthRetention    = 24 * time.Hour
)

var smartHealthPersistOnce sync.Once

func smartHealthInstance() string {
	if v := os.Getenv("SMART_HEALTH_INSTANCE"); v != "" {
		return v
	}
	if common.NodeName != "" {
		return common.NodeName
	}
	host, _ := os.Hostname()
	return host
}

func initChannelSmartHealthTable() error {
	return DB.AutoMigrate(&ChannelSmartHealth{})
}

func loadChannelSmartHealth() error {
	instance := smartHealthInstance()
	var rows []*ChannelSmartHealth
	if err := DB.Where("instance = ?", instance).Find(&rows).Error; err != nil {
		return err
	}
	now := time.Now()
	loaded := 0
	for _, r := range rows {
		if r.LastUpdateUnixNano <= 0 {
			continue
		}
		entry := &channelHealthEntry{
			succWeight:            r.SuccWeight,
			failWeight:            r.FailWeight,
			ewmaTtftMs:            r.EwmaTtftMs,
			ewmaLatencyMs:         r.EwmaLatencyMs,
			hasTtft:               r.HasTtft,
			hasLatency:            r.HasLatency,
			cooldownUntilUnixNano: r.CooldownUntilUnixNano,
			lastUpdateUnixNano:    r.LastUpdateUnixNano,
		}
		entry.mu.Lock()
		channelHealthDecay(entry, now)
		entry.mu.Unlock()

		switch r.Scope {
		case smartHealthScopeChannel:
			id, err := strconv.Atoi(r.EntryKey)
			if err != nil || id <= 0 {
				continue
			}
			channelHealthStore.Store(id, entry)
			loaded++
		case smartHealthScopeModel:
			modelHealthStore.Store(r.EntryKey, entry)
			loaded++
		}
	}
	common.SysLog(fmt.Sprintf("smart health: loaded %d persisted entries for instance %s", loaded, instance))
	return nil
}

func smartHealthRowFromEntry(instance, scope, key string, entry *channelHealthEntry, now time.Time) *ChannelSmartHealth {
	entry.mu.Lock()
	channelHealthDecay(entry, now)
	row := &ChannelSmartHealth{
		Instance:              instance,
		Scope:                 scope,
		EntryKey:              key,
		SuccWeight:            entry.succWeight,
		FailWeight:            entry.failWeight,
		EwmaTtftMs:            entry.ewmaTtftMs,
		EwmaLatencyMs:         entry.ewmaLatencyMs,
		HasTtft:               entry.hasTtft,
		HasLatency:            entry.hasLatency,
		CooldownUntilUnixNano: entry.cooldownUntilUnixNano,
		LastUpdateUnixNano:    entry.lastUpdateUnixNano,
		UpdatedAt:             now.Unix(),
	}
	entry.mu.Unlock()
	return row
}

func collectSmartHealthRows(instance string, now time.Time) []*ChannelSmartHealth {
	rows := make([]*ChannelSmartHealth, 0, 16)
	channelHealthStore.Range(func(rawKey, rawEntry any) bool {
		id, ok := rawKey.(int)
		if !ok {
			return true
		}
		entry, ok := rawEntry.(*channelHealthEntry)
		if !ok {
			return true
		}
		rows = append(rows, smartHealthRowFromEntry(instance, smartHealthScopeChannel, strconv.Itoa(id), entry, now))
		return true
	})
	modelHealthStore.Range(func(rawKey, rawEntry any) bool {
		key, ok := rawKey.(string)
		if !ok {
			return true
		}
		entry, ok := rawEntry.(*channelHealthEntry)
		if !ok || key == "" {
			return true
		}
		rows = append(rows, smartHealthRowFromEntry(instance, smartHealthScopeModel, key, entry, now))
		return true
	})
	return rows
}

func flushChannelSmartHealth() {
	instance := smartHealthInstance()
	now := time.Now()
	rows := collectSmartHealthRows(instance, now)
	if len(rows) == 0 {
		return
	}

	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "instance"}, {Name: "scope"}, {Name: "entry_key"}},
			DoUpdates: clause.AssignmentColumns([]string{
				"succ_weight", "fail_weight", "ewma_ttft_ms", "ewma_latency_ms",
				"has_ttft", "has_latency", "cooldown_until_unix_nano",
				"last_update_unix_nano", "updated_at",
			}),
		}).Create(&rows).Error; err != nil {
			return err
		}
		cutoff := now.Add(-smartHealthRetention).Unix()
		return tx.Where("instance = ? AND updated_at < ?", instance, cutoff).
			Delete(&ChannelSmartHealth{}).Error
	})
	if err != nil {
		common.SysError("smart health: flush failed: " + err.Error())
	}
}

// StartChannelSmartHealthPersistence 建表、回载历史快照并启动周期刷写。
func StartChannelSmartHealthPersistence() {
	smartHealthPersistOnce.Do(func() {
		if !common.IsMasterNode && !*common.SkipMigrations {
			if err := initChannelSmartHealthTable(); err != nil {
				common.SysError("smart health: init table failed: " + err.Error())
				return
			}
		}
		if err := loadChannelSmartHealth(); err != nil {
			common.SysError("smart health: load failed: " + err.Error())
		}
		go func() {
			ticker := time.NewTicker(smartHealthFlushTick)
			defer ticker.Stop()
			for range ticker.C {
				flushChannelSmartHealth()
			}
		}()
	})
}
