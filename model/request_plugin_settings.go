package model

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrRequestPluginRevisionConflict = errors.New("request plugin settings changed")
var requestPluginOptionMutex sync.Mutex

func requestPluginRevision(value string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(value)))
}

func LoadRequestPluginSettings() (request_plugin_setting.Instances, string, error) {
	var option Option
	err := DB.Where(&Option{Key: request_plugin_setting.InstancesOption}).Take(&option).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return request_plugin_setting.Instances{}, requestPluginRevision("[]"), nil
	}
	if err != nil {
		return nil, "", err
	}
	instances := request_plugin_setting.Instances{}
	if err := common.UnmarshalJsonStr(option.Value, &instances); err != nil {
		return nil, "", err
	}
	return instances, requestPluginRevision(option.Value), nil
}

// SaveRequestPluginSettings keeps the revision check and write in the same
// transaction. The local lock also orders the committed value and option reloads.
func SaveRequestPluginSettings(expected, value string) (string, error) {
	requestPluginOptionMutex.Lock()
	defer requestPluginOptionMutex.Unlock()

	err := DB.Transaction(func(tx *gorm.DB) error {
		key := request_plugin_setting.InstancesOption
		initial := Option{Key: key, Value: "[]"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&initial).Error; err != nil {
			return err
		}
		var current Option
		if err := lockForUpdate(tx).Where(&Option{Key: key}).Take(&current).Error; err != nil {
			return err
		}
		if requestPluginRevision(current.Value) != expected {
			return ErrRequestPluginRevisionConflict
		}
		if current.Value == value {
			return nil
		}
		return tx.Model(&current).Update("value", value).Error
	})
	if err != nil {
		return "", err
	}
	if err := updateOptionMap(request_plugin_setting.InstancesOption, value); err != nil {
		return "", err
	}
	BumpSyncTopic(SyncTopicOptions)
	return requestPluginRevision(value), nil
}
