package model

import (
	"errors"
	"maps"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
)

var groupSettingsMutex sync.Mutex

// Save names and their bindings in one transaction; reject stale editors.
func SaveGroupSettings(values map[string]string, renames map[string]string, expected string) error {
	groupSettingsMutex.Lock()
	defer groupSettingsMutex.Unlock()
	if renames == nil {
		renames = map[string]string{}
	}
	for old, name := range renames {
		if old == name {
			delete(renames, old)
		}
	}
	groupRatio, savesGroupRatio := values["GroupRatio"]
	if savesGroupRatio {
		if err := ratio_setting.CheckGroupRatio(groupRatio); err != nil {
			return err
		}
	}
	var users []User
	var tokens []Token
	err := DB.Transaction(func(tx *gorm.DB) error {
		var current Option
		if err := tx.Where(Option{Key: "GroupRatio"}).Attrs(Option{Value: ratio_setting.GroupRatio2JSONString()}).FirstOrCreate(&current).Error; err != nil {
			return err
		}
		if err := lockForUpdate(tx).Where(commonKeyCol+" = ?", "GroupRatio").First(&current).Error; err != nil {
			return err
		}
		var before, after map[string]float64
		if common.UnmarshalJsonStr(current.Value, &before) != nil {
			return errors.New("invalid group ratios")
		}
		if savesGroupRatio {
			if common.UnmarshalJsonStr(groupRatio, &after) != nil {
				return errors.New("invalid group ratios")
			}
		} else {
			after = maps.Clone(before)
		}
		if strings.TrimSpace(expected) != "" {
			var expectedMap map[string]float64
			if common.UnmarshalJsonStr(expected, &expectedMap) != nil || !maps.Equal(before, expectedMap) {
				return errors.New("group settings changed concurrently, please refresh and retry")
			}
		}
		if after == nil {
			return errors.New("group ratios must be an object")
		}
		for name, ratio := range after {
			if strings.TrimSpace(name) != name || name == "" || strings.Contains(name, ",") || len(name) > 64 || math.IsNaN(ratio) || math.IsInf(ratio, 0) || ratio < 0 {
				return errors.New("invalid group name or ratio")
			}
		}
		if len(renames) == 0 {
			var removed, added []string
			for name := range before {
				if _, exists := after[name]; !exists {
					removed = append(removed, name)
				}
			}
			for name := range after {
				if _, exists := before[name]; !exists {
					added = append(added, name)
				}
			}
			if len(removed) == 1 && len(added) == 1 {
				renames[removed[0]] = added[0]
			}
			if len(removed) > 0 && len(added) > 0 && len(renames) == 0 {
				return errors.New("ambiguous group rename; rename one group at a time")
			}
		}
		targets := map[string]bool{}
		for old, name := range renames {
			if old == name {
				continue
			}
			if targets[name] {
				return errors.New("duplicate rename target")
			}
			targets[name] = true
			if old == "" || old == "auto" || name == "" || name == "auto" || strings.Contains(name, ",") {
				return errors.New("invalid group rename")
			}
			if _, ok := before[old]; !ok {
				return errors.New("original group does not exist")
			}
			if _, ok := before[name]; ok {
				return errors.New("target group already exists")
			}
			if _, ok := after[name]; !ok {
				return errors.New("renamed group is missing")
			}
			if _, ok := after[old]; ok {
				return errors.New("original group remains in settings")
			}
		}
		// A new name must not collide with orphaned bindings outside GroupRatio.
		for _, name := range renames {
			var count int64
			if err := tx.Model(&Ability{}).Where(commonGroupCol+" = ?", name).Count(&count).Error; err != nil {
				return err
			}
			if count > 0 {
				return errors.New("target group already has channel bindings")
			}
		}
		for key, value := range values {
			switch key {
			case "AutoGroups", "declaration_setting.overseas_groups", "group_ratio_setting.monitor_excluded_groups":
				var names []string
				if common.UnmarshalJsonStr(value, &names) != nil {
					return errors.New("invalid group list: " + key)
				}
			case "DefaultUseAutoGroup", "declaration_setting.enabled":
				if _, err := strconv.ParseBool(value); err != nil {
					return err
				}
			case "TopupGroupRatio":
				if err := ratio_setting.CheckGroupRatio(value); err != nil {
					return err
				}
			case "group_ratio_setting.group_special_usable_group":
				var rules map[string]map[string]string
				if common.UnmarshalJsonStr(value, &rules) != nil {
					return errors.New("invalid group visibility rules")
				}
			case "group_ratio_setting.group_media_tags":
				var tags map[string][]string
				if common.UnmarshalJsonStr(value, &tags) != nil {
					return errors.New("invalid group media tags")
				}
			case "group_ratio_setting.group_categories":
				if err := ratio_setting.CheckGroupCategoriesJSON(value); err != nil {
					return err
				}
			}
			if key == "GroupGroupRatio" || key == "group_ratio_setting.group_group_ratio" {
				var nested map[string]map[string]float64
				if common.UnmarshalJsonStr(value, &nested) != nil {
					return errors.New("invalid group ratio overrides")
				}
			}
			if key == "UserUsableGroups" {
				var descriptions map[string]string
				if common.UnmarshalJsonStr(value, &descriptions) != nil {
					return errors.New("invalid group descriptions")
				}
			}
			if isGroupReferenceOption(key) && key != "GroupRatio" {
				var data any
				if err := common.UnmarshalJsonStr(value, &data); err != nil || data == nil {
					return errors.New("invalid group reference setting: " + key)
				}
			}
			if err := validateOptionValue(key, value); err != nil {
				return err
			}
		}
		if len(renames) > 0 {
			var channels []Channel
			if err := tx.Select("id", commonGroupCol).Find(&channels).Error; err != nil {
				return err
			}
			for _, channel := range channels {
				groups := strings.Split(channel.Group, ",")
				for i, group := range groups {
					if name, ok := renames[group]; ok {
						groups[i] = name
					}
				}
				if strings.Join(groups, ",") == channel.Group {
					continue
				}
				if err := tx.Model(&Channel{}).Where("id = ?", channel.Id).Update("group", strings.Join(groups, ",")).Error; err != nil {
					return err
				}
			}
			if err := tx.Find(&tokens).Error; err != nil {
				return err
			}
			if err := invalidateTokensCache(tokens); err != nil {
				return err
			}
			for _, token := range tokens {
				updates := map[string]any{}
				if name, ok := renames[token.Group]; ok {
					updates["group"] = name
				}
				groups, err := token.GetAutoGroups()
				if err != nil {
					return err
				}
				changed := false
				for i, group := range groups {
					if name, ok := renames[group]; ok {
						groups[i], changed = name, true
					}
				}
				if changed {
					if err := token.SetAutoGroups(groups); err != nil {
						return err
					}
					updates["auto_groups"] = token.AutoGroups
				}
				if len(updates) > 0 {
					if err := tx.Model(&Token{}).Where("id = ?", token.Id).Updates(updates).Error; err != nil {
						return err
					}
				}
			}
			if err := tx.Select("id", commonGroupCol).Find(&users).Error; err != nil {
				return err
			}
			for old, name := range renames {
				for _, entry := range []any{&Ability{}, &User{}} {
					if err := tx.Model(entry).Where(commonGroupCol+" = ?", old).Update("group", name).Error; err != nil {
						return err
					}
				}
				for _, reference := range []struct {
					table   any
					columns []string
				}{
					{&SubscriptionPlan{}, []string{"upgrade_group", "downgrade_group"}},
					{&UserSubscription{}, []string{"upgrade_group", "downgrade_group", "prev_user_group"}},
					{&Task{}, []string{"group"}},
					{&ImageTask{}, []string{"group"}},
					{&PerfMetric{}, []string{"group"}},
				} {
					if !tx.Migrator().HasTable(reference.table) {
						continue
					}
					for _, column := range reference.columns {
						where := column
						if column == "group" {
							where = commonGroupCol
						}
						if err := tx.Model(reference.table).Where(where+" = ?", old).Update(column, name).Error; err != nil {
							return err
						}
					}
				}
			}
			var options []Option
			if err := tx.Find(&options).Error; err != nil {
				return err
			}
			for _, option := range options {
				if _, supplied := values[option.Key]; supplied {
					continue
				}
				if !isGroupReferenceOption(option.Key) {
					continue
				}
				var data any
				if common.UnmarshalJsonStr(option.Value, &data) != nil {
					continue
				}
				encoded, err := common.Marshal(data)
				if err != nil {
					return err
				}
				values[option.Key] = string(encoded)
			}
		}
		for key, value := range values {
			option := Option{Key: key}
			if err := tx.FirstOrCreate(&option, Option{Key: key}).Error; err != nil {
				return err
			}
			if len(renames) > 0 && isGroupReferenceOption(key) && key != "GroupRatio" {
				var data any
				if common.UnmarshalJsonStr(value, &data) == nil {
					encoded, err := common.Marshal(renameGroupOption(key, data, renames))
					if err != nil {
						return err
					}
					value = string(encoded)
					values[key] = value
				}
			}
			if err := tx.Model(&option).Update("value", value).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	for key, value := range values {
		if err := updateOptionMap(key, value); err != nil {
			return err
		}
	}
	for _, user := range users {
		if err := RefreshUserGroupCache(user.Id); err != nil {
			common.SysError(err.Error())
		}
	}
	if err := invalidateTokensCache(tokens); err != nil {
		common.SysError(err.Error())
	}
	InitChannelCache()
	cacheHitRatesCache.Lock()
	cacheHitRatesCache.at = time.Time{}
	cacheHitRatesCache.Unlock()
	return nil
}

func renameGroupOption(key string, value any, renames map[string]string) any {
	// Description strings are free text: only rename map keys, never their text.
	if key == "UserUsableGroups" || key == "GroupRatio" || key == "TopupGroupRatio" || key == "group_ratio_setting.group_media_tags" {
		if data, ok := value.(map[string]any); ok {
			out := make(map[string]any, len(data))
			for group, desc := range data {
				if name, exists := renames[group]; exists {
					group = name
				} else if strings.HasPrefix(group, "+:") || strings.HasPrefix(group, "-:") {
					if name, exists := renames[group[2:]]; exists {
						group = group[:2] + name
					}
				}
				out[group] = desc
			}
			return out
		}
	}
	if key == "group_ratio_setting.group_categories" {
		if data, ok := value.(map[string]any); ok {
			out := make(map[string]any, len(data))
			for field, entry := range data {
				out[field] = entry
			}
			if assignments, ok := data["assignments"].(map[string]any); ok {
				renamed := make(map[string]any, len(assignments))
				for group, categoryID := range assignments {
					if name, exists := renames[group]; exists {
						group = name
					}
					renamed[group] = categoryID
				}
				out["assignments"] = renamed
			}
			return out
		}
	}
	if key == "group_ratio_setting.group_special_usable_group" {
		if data, ok := value.(map[string]any); ok {
			out := make(map[string]any, len(data))
			for group, children := range data {
				if name, exists := renames[group]; exists {
					group = name
				}
				out[group] = renameGroupOption("UserUsableGroups", children, renames)
			}
			return out
		}
	}
	return renameGroupReferences(value, renames)
}

func isGroupReferenceOption(key string) bool {
	switch key {
	case "GroupRatio", "TopupGroupRatio", "UserUsableGroups", "GroupGroupRatio", "AutoGroups", "ModelRequestRateLimitGroup", "group_ratio_setting.group_ratio", "group_ratio_setting.group_group_ratio", "group_ratio_setting.group_special_usable_group", "group_ratio_setting.group_media_tags", "group_ratio_setting.group_categories", "group_ratio_setting.monitor_excluded_groups", "declaration_setting.overseas_groups":
		return true
	}
	return false
}

func renameGroupReferences(value any, renames map[string]string) any {
	switch data := value.(type) {
	case string:
		if name, ok := renames[data]; ok {
			return name
		}
	case []any:
		for i := range data {
			data[i] = renameGroupReferences(data[i], renames)
		}
	case map[string]any:
		result := make(map[string]any, len(data))
		for key, entry := range data {
			if name, ok := renames[key]; ok {
				key = name
			}
			result[key] = renameGroupReferences(entry, renames)
		}
		return result
	}
	return value
}
