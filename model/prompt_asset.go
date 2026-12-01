/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package model

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// PromptAsset 是用户保存的一条提示词资产（spec 244）。
//
// 借鉴「提示词库」的产品形态：提示词可以分类、打标签，
// 正文里支持 {变量} 占位符，套用时由用户填值。
type PromptAsset struct {
	Id int `json:"id" gorm:"primaryKey;autoIncrement"`

	UserId int `json:"user_id" gorm:"index;not null"`

	// Title 标题（必填）。
	Title string `json:"title" gorm:"type:varchar(120);not null"`

	// Content 正文，可含 {变量} 占位符。
	Content string `json:"content" gorm:"type:text"`

	// Category 分类（用户自建，存字符串；空表示未分类）。
	Category string `json:"category" gorm:"type:varchar(60);index"`

	// Tags 标签，逗号分隔。
	Tags string `json:"tags" gorm:"type:varchar(255)"`

	// UsageCount 被套用次数，用于「常用提示词」排序。
	UsageCount int `json:"usage_count" gorm:"not null;default:0"`

	CreatedAt int64 `json:"created_at" gorm:"bigint;not null;default:0"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;not null;default:0"`
}

func (p *PromptAsset) BeforeCreate(tx *gorm.DB) error {
	_ = tx
	now := common.GetTimestamp()
	if p.CreatedAt == 0 {
		p.CreatedAt = now
	}
	p.UpdatedAt = now
	return nil
}

func (p *PromptAsset) BeforeUpdate(tx *gorm.DB) error {
	_ = tx
	p.UpdatedAt = common.GetTimestamp()
	return nil
}

// ListPromptAssets 列出用户的提示词资产。
//
// category 非空时只看该分类；keyword 非空时按标题/正文/标签模糊匹配。
func ListPromptAssets(userId int, category string, keyword string) ([]*PromptAsset, error) {
	if userId <= 0 {
		return nil, errors.New("invalid user id")
	}
	tx := DB.Model(&PromptAsset{}).Where("user_id = ?", userId)
	if category = strings.TrimSpace(category); category != "" {
		tx = tx.Where("category = ?", category)
	}
	if keyword = strings.TrimSpace(keyword); keyword != "" {
		like := "%" + keyword + "%"
		tx = tx.Where("title LIKE ? OR content LIKE ? OR tags LIKE ?", like, like, like)
	}
	var list []*PromptAsset
	err := tx.Order("usage_count desc, updated_at desc").Find(&list).Error
	return list, err
}

// GetPromptAsset 按 id 读取一条（校验归属）。
func GetPromptAsset(userId int, id int) (*PromptAsset, error) {
	if userId <= 0 || id <= 0 {
		return nil, errors.New("invalid prompt asset id")
	}
	var asset PromptAsset
	if err := DB.Where("id = ? AND user_id = ?", id, userId).First(&asset).Error; err != nil {
		return nil, err
	}
	return &asset, nil
}

// SavePromptAsset 新建或更新一条提示词资产。
func SavePromptAsset(userId int, asset *PromptAsset) error {
	if userId <= 0 {
		return errors.New("invalid user id")
	}
	if asset == nil {
		return errors.New("invalid asset")
	}
	asset.Title = strings.TrimSpace(asset.Title)
	if asset.Title == "" {
		return errors.New("提示词标题不能为空")
	}
	asset.Content = strings.TrimSpace(asset.Content)
	asset.Category = strings.TrimSpace(asset.Category)
	asset.Tags = strings.TrimSpace(asset.Tags)
	asset.UserId = userId
	if asset.Id > 0 {
		return DB.Model(&PromptAsset{}).Where("id = ? AND user_id = ?", asset.Id, userId).
			Select("title", "content", "category", "tags", "updated_at").
			Updates(map[string]any{
				"title":      asset.Title,
				"content":    asset.Content,
				"category":   asset.Category,
				"tags":       asset.Tags,
				"updated_at": common.GetTimestamp(),
			}).Error
	}
	asset.Id = 0
	asset.UsageCount = 0
	return DB.Create(asset).Error
}

// DeletePromptAsset 删除一条（校验归属）。
func DeletePromptAsset(userId int, id int) error {
	if userId <= 0 || id <= 0 {
		return errors.New("invalid prompt asset id")
	}
	return DB.Where("id = ? AND user_id = ?", id, userId).Delete(&PromptAsset{}).Error
}

// MarkPromptAssetUsed 记录一次套用（用于常用排序）。
func MarkPromptAssetUsed(userId int, id int) error {
	if userId <= 0 || id <= 0 {
		return errors.New("invalid prompt asset id")
	}
	return DB.Model(&PromptAsset{}).Where("id = ? AND user_id = ?", id, userId).
		UpdateColumn("usage_count", gorm.Expr("usage_count + ?", 1)).Error
}
