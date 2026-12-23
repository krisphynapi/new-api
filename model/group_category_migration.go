package model

import (
	"errors"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
)

const (
	groupCategoriesOptionKey   = "group_ratio_setting.group_categories"
	groupCategoriesBackfillKey = "group_categories_backfill_v1"
)

// groupCategoryAssignmentBackfill classifies the production groups that were
// still unassigned when the pricing group filter shipped. The migration only
// fills missing assignments for groups that exist in GroupRatio, keeps every
// existing classification (including custom categories), and is recorded once
// so an administrator can later leave a group uncategorized on purpose.
var groupCategoryAssignmentBackfill = map[string]string{
	"Deepseek UltraFast": "deepseek",
	"Deepseek 管房":        "deepseek",
	"Per Req":            "gemini",
	"Rice":               "general",
	"Test":               "general",
	"临时":                 "general",
	"前沿模型":               "general",
	"限时福利":               "general",
}

// MigrateGroupCategoryAssignments runs once on the master node and persists
// the backfill into the stored option so the pricing page and admin settings
// share the same classification.
func MigrateGroupCategoryAssignments() error {
	if DB == nil {
		return errors.New("database is not initialized")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var done Option
		if err := tx.Where(&Option{Key: groupCategoriesBackfillKey}).First(&done).Error; err == nil {
			return nil
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}

		var option Option
		if err := tx.Where(&Option{Key: groupCategoriesOptionKey}).First(&option).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		var setting ratio_setting.GroupCategorySetting
		if err := common.UnmarshalJsonStr(option.Value, &setting); err != nil {
			// Leave malformed operator input untouched and try again next start.
			return nil
		}
		if len(setting.Categories) == 0 {
			return nil
		}

		existingGroups := map[string]bool{}
		var ratioOption Option
		if err := tx.Where(&Option{Key: "GroupRatio"}).First(&ratioOption).Error; err == nil {
			var ratios map[string]float64
			if common.UnmarshalJsonStr(ratioOption.Value, &ratios) == nil {
				for group := range ratios {
					existingGroups[group] = true
				}
			}
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}

		validCategories := make(map[string]bool, len(setting.Categories))
		for _, category := range setting.Categories {
			validCategories[category.ID] = true
		}
		if setting.Assignments == nil {
			setting.Assignments = map[string]string{}
		}
		changed := false
		for group, categoryID := range groupCategoryAssignmentBackfill {
			if len(existingGroups) > 0 && !existingGroups[group] {
				continue
			}
			if _, assigned := setting.Assignments[group]; assigned {
				continue
			}
			if !validCategories[categoryID] {
				continue
			}
			setting.Assignments[group] = categoryID
			changed = true
		}
		if changed {
			normalized, err := ratio_setting.NormalizeGroupCategorySetting(setting)
			if err != nil {
				return err
			}
			raw, err := common.Marshal(normalized)
			if err != nil {
				return err
			}
			if err := tx.Model(&Option{}).Where(commonKeyCol+" = ?", groupCategoriesOptionKey).Update("value", string(raw)).Error; err != nil {
				return err
			}
		}
		return tx.Create(&Option{Key: groupCategoriesBackfillKey, Value: "true"}).Error
	})
}
