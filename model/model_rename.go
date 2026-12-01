package model

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"gorm.io/gorm"
)

// priceRenameTarget describes one model-name-indexed price map. RenameModelMetadata
// moves the entry keyed by oldName to newName while preserving its value.
type priceRenameTarget struct {
	optionKey string
	copyFn    func() map[string]float64
	updateFn  func(string) error
}

var modelPriceRenameTargets = []priceRenameTarget{
	{"ModelRatio", ratio_setting.GetModelRatioCopy, ratio_setting.UpdateModelRatioByJSONString},
	{"CompletionRatio", ratio_setting.GetCompletionRatioCopy, ratio_setting.UpdateCompletionRatioByJSONString},
	{"ModelPrice", ratio_setting.GetModelPriceCopy, ratio_setting.UpdateModelPriceByJSONString},
	{"CacheRatio", ratio_setting.GetCacheRatioCopy, ratio_setting.UpdateCacheRatioByJSONString},
	{"CreateCacheRatio", ratio_setting.GetCreateCacheRatioCopy, ratio_setting.UpdateCreateCacheRatioByJSONString},
	{"ImageRatio", ratio_setting.GetImageRatioCopy, ratio_setting.UpdateImageRatioByJSONString},
	{"AudioRatio", ratio_setting.GetAudioRatioCopy, ratio_setting.UpdateAudioRatioByJSONString},
	{"AudioCompletionRatio", ratio_setting.GetAudioCompletionRatioCopy, ratio_setting.UpdateAudioCompletionRatioByJSONString},
}

// RenameModelMetadata migrates every reference of oldName to newName in a single
// transaction: channel model lists, abilities, perf_metrics history and all
// model-name-indexed price options. In-memory maps and caches are refreshed after
// commit. Prices keep their original values; only the key is renamed.
func RenameModelMetadata(oldName, newName string) error {
	oldName = strings.TrimSpace(oldName)
	newName = strings.TrimSpace(newName)
	if oldName == "" || newName == "" || oldName == newName {
		return fmt.Errorf("invalid rename: %q -> %q", oldName, newName)
	}
	// Build migrated price JSON payloads from snapshots before the transaction.
	pricePayloads := make(map[string]string, len(modelPriceRenameTargets))
	for _, target := range modelPriceRenameTargets {
		src := target.copyFn()
		migrated := make(map[string]float64, len(src))
		for k, v := range src {
			if k == oldName {
				migrated[newName] = v
			} else {
				migrated[k] = v
			}
		}
		b, err := json.Marshal(migrated)
		if err != nil {
			return err
		}
		pricePayloads[target.optionKey] = string(b)
	}

	err := metadataTransaction(func(tx *gorm.DB) error {
		// 1. channels.models: replace exact-name entries.
		var channels []Channel
		if err := lockForUpdate(tx).Select("id", "models").Find(&channels).Error; err != nil {
			return err
		}
		for i := range channels {
			models := channels[i].GetModels()
			changed := false
			for j, name := range models {
				if strings.TrimSpace(name) == oldName {
					models[j] = newName
					changed = true
				}
			}
			if !changed {
				continue
			}
			channels[i].Models = strings.Join(models, ",")
			if err := tx.Model(&Channel{}).Where("id = ?", channels[i].Id).Update("models", channels[i].Models).Error; err != nil {
				return err
			}
			if err := channels[i].UpdateAbilities(tx); err != nil {
				return err
			}
		}

		// 2. abilities.model: rename with dedup on (channel_id, group, model).
		var abilities []Ability
		if err := lockForUpdate(tx).Where("model = ?", oldName).Find(&abilities).Error; err != nil {
			return err
		}
		for _, ability := range abilities {
			var exists int64
			if err := tx.Model(&Ability{}).
				Where("channel_id = ? AND "+commonGroupCol+" = ? AND model = ?", ability.ChannelId, ability.Group, newName).
				Count(&exists).Error; err != nil {
				return err
			}
			if exists > 0 {
				if err := tx.Delete(&Ability{}, "channel_id = ? AND "+commonGroupCol+" = ? AND model = ?", ability.ChannelId, ability.Group, oldName).Error; err != nil {
					return err
				}
				continue
			}
			if err := tx.Model(&Ability{}).
				Where("channel_id = ? AND "+commonGroupCol+" = ? AND model = ?", ability.ChannelId, ability.Group, oldName).
				Update("model", newName).Error; err != nil {
				return err
			}
		}

		// 3. perf_metrics.model_name history.
		if err := tx.Model(&PerfMetric{}).Where("model_name = ?", oldName).Update("model_name", newName).Error; err != nil {
			return err
		}

		// 4. price option rows (DB side); memory maps refreshed after commit.
		for _, target := range modelPriceRenameTargets {
			payload := pricePayloads[target.optionKey]
			if err := tx.Where(commonKeyCol+" = ?", target.optionKey).
				Assign(Option{Key: target.optionKey, Value: payload}).
				FirstOrCreate(&Option{}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}

	// Refresh in-memory price maps and caches after commit.
	for _, target := range modelPriceRenameTargets {
		if err := target.updateFn(pricePayloads[target.optionKey]); err != nil {
			common.SysError("rename model price refresh failed for " + target.optionKey + ": " + err.Error())
		}
	}
	InitChannelCache()
	clearCacheHitRatesCache()
	return nil
}

func clearCacheHitRatesCache() {
	cacheHitRatesCache.Lock()
	cacheHitRatesCache.at = time.Time{}
	cacheHitRatesCache.Unlock()
}
