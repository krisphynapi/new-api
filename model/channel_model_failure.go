package model

import (
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"gorm.io/gorm"
)

// CountEnabledChannelsForModel reports how many enabled channels other than
// excludeChannelId serve the model in the given group. The failure guard uses
// it to keep the last working provider of a model in place.
func CountEnabledChannelsForModel(group string, modelName string, excludeChannelId int) (int64, error) {
	var count int64
	err := DB.Model(&Ability{}).
		Where(map[string]any{"group": group, "model": modelName, "enabled": true}).
		Where("channel_id <> ?", excludeChannelId).
		Count(&count).Error
	return count, err
}

// GetChannelsWithModelFailureRemovals returns channels that still owe a
// scheduled restore to the model failure guard.
func GetChannelsWithModelFailureRemovals() ([]*Channel, error) {
	var channels []*Channel
	err := DB.
		Where("setting IS NOT NULL AND setting <> '' AND setting LIKE ?", "%model_failure_removals%").
		Find(&channels).Error
	return channels, err
}

func readChannelSettingsForUpdate(channel *Channel) (dto.ChannelSettings, error) {
	settings := dto.ChannelSettings{}
	if channel.Setting == nil || *channel.Setting == "" {
		return settings, nil
	}
	if err := common.Unmarshal([]byte(*channel.Setting), &settings); err != nil {
		return settings, fmt.Errorf("invalid channel setting for channel %d: %w", channel.Id, err)
	}
	return settings, nil
}

// MergeChannelModelFailureRemovals keeps pending restores when a channel is
// saved by a client that does not know about them. The guard owns these records;
// only the restore path clears them.
func MergeChannelModelFailureRemovals(incoming *string, existing *string) *string {
	if incoming == nil || strings.TrimSpace(*incoming) == "" {
		return incoming
	}
	incomingSettings := dto.ChannelSettings{}
	if err := common.Unmarshal([]byte(*incoming), &incomingSettings); err != nil {
		return incoming
	}
	if len(incomingSettings.ModelFailureRemovals) > 0 || existing == nil || strings.TrimSpace(*existing) == "" {
		return incoming
	}
	existingSettings := dto.ChannelSettings{}
	if err := common.Unmarshal([]byte(*existing), &existingSettings); err != nil {
		return incoming
	}
	if len(existingSettings.ModelFailureRemovals) == 0 {
		return incoming
	}
	incomingSettings.ModelFailureRemovals = existingSettings.ModelFailureRemovals
	encoded, err := common.Marshal(incomingSettings)
	if err != nil {
		return incoming
	}
	merged := string(encoded)
	return &merged
}

// RemoveChannelModel drops modelName from the channel model list and records the
// removal so the scheduled restore can add it back. Only the model is touched;
// the channel status, keys and other models stay unchanged.
func RemoveChannelModel(channelId int, modelName string, failureCount int, reason string, restoreAt int64) (*Channel, bool, error) {
	var updated *Channel
	err := DB.Transaction(func(tx *gorm.DB) error {
		var channel Channel
		if err := lockForUpdate(tx).Where("id = ?", channelId).First(&channel).Error; err != nil {
			return err
		}
		models := channel.GetModels()
		index := slices.Index(models, modelName)
		if index < 0 {
			return nil
		}
		settings, err := readChannelSettingsForUpdate(&channel)
		if err != nil {
			return err
		}
		settings.ModelFailureRemovals = append(settings.ModelFailureRemovals, dto.ChannelModelFailureRemoval{
			Model:        modelName,
			FailureCount: failureCount,
			RemovedAt:    common.GetTimestamp(),
			RestoreAt:    restoreAt,
			Reason:       reason,
		})
		encoded, err := common.Marshal(settings)
		if err != nil {
			return err
		}
		channel.Models = strings.Join(slices.Delete(models, index, index+1), ",")
		if err := tx.Model(&Channel{}).Where("id = ?", channel.Id).
			Updates(map[string]any{"models": channel.Models, "setting": string(encoded)}).Error; err != nil {
			return err
		}
		if err := channel.UpdateAbilities(tx); err != nil {
			return err
		}
		updated = &channel
		return nil
	})
	if err != nil {
		return nil, false, err
	}
	if updated == nil {
		return nil, false, nil
	}
	CacheUpdateChannel(updated)
	return updated, true, nil
}

// RestoreChannelModel puts a previously removed model back on the channel and
// clears its removal record. Restoring a model that is already present only
// clears the record.
func RestoreChannelModel(channelId int, modelName string) (*Channel, bool, error) {
	var updated *Channel
	err := DB.Transaction(func(tx *gorm.DB) error {
		var channel Channel
		if err := lockForUpdate(tx).Where("id = ?", channelId).First(&channel).Error; err != nil {
			return err
		}
		settings, err := readChannelSettingsForUpdate(&channel)
		if err != nil {
			return err
		}
		index := slices.IndexFunc(settings.ModelFailureRemovals, func(removal dto.ChannelModelFailureRemoval) bool {
			return removal.Model == modelName
		})
		if index < 0 {
			return nil
		}
		settings.ModelFailureRemovals = slices.Delete(settings.ModelFailureRemovals, index, index+1)
		encoded, err := common.Marshal(settings)
		if err != nil {
			return err
		}
		models := channel.GetModels()
		channel.Models = strings.Join(models, ",")
		updates := map[string]any{"setting": string(encoded)}
		if !slices.Contains(models, modelName) {
			channel.Models = strings.Join(append(models, modelName), ",")
			updates["models"] = channel.Models
		}
		if err := tx.Model(&Channel{}).Where("id = ?", channel.Id).Updates(updates).Error; err != nil {
			return err
		}
		if err := channel.UpdateAbilities(tx); err != nil {
			return err
		}
		updated = &channel
		return nil
	})
	if err != nil {
		return nil, false, err
	}
	if updated == nil {
		return nil, false, nil
	}
	CacheUpdateChannel(updated)
	return updated, true, nil
}
