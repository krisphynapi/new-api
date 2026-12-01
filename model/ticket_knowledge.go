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

const (
	// TicketKnowledgeMaxTitleLen 知识条目标题长度上限。
	TicketKnowledgeMaxTitleLen = 200
	// TicketKnowledgeMaxContentLen 知识条目内容长度上限。
	TicketKnowledgeMaxContentLen = 8000
	// TicketKnowledgeMaxKeywords 知识条目关键词数量上限。
	TicketKnowledgeMaxKeywords = 20
)

var (
	ErrKnowledgeNotFound   = errors.New("knowledge entry not found")
	ErrKnowledgeInvalid    = errors.New("invalid knowledge entry")
	ErrKnowledgeEntryLimit = errors.New("too many knowledge entries")
)

// TicketKnowledge 是一条知识库条目，供工单机器人在回答时检索。
//
// 条目由管理员自行维护；检索采用关键词打分（标题/关键词命中权重更高），
// 不依赖外部向量服务，管理员不需要额外部署。
type TicketKnowledge struct {
	Id int `json:"id" gorm:"primaryKey;autoIncrement"`

	Title   string `json:"title" gorm:"type:varchar(200);not null"`
	Content string `json:"content" gorm:"type:text;not null"`
	// Keywords 是逗号分隔的关键词，命中时权重更高。
	Keywords string `json:"keywords" gorm:"type:varchar(500)"`
	// Category 对应工单分类，留空表示通用条目。
	Category string `json:"category" gorm:"type:varchar(24);index"`
	// Enabled 是否参与检索。
	//
	// 这里刻意**不带** default:true：GORM 在字段为零值时会省略该列并套用数据库
	// 默认值，导致「显式传入 false」被悄悄改成 true。默认值由创建方显式赋值。
	Enabled bool `json:"enabled" gorm:"not null"`
	// HitCount 累计命中次数，便于后台判断哪条知识最常用。
	HitCount int `json:"hit_count" gorm:"not null;default:0"`

	CreatedAt int64 `json:"created_at" gorm:"bigint;not null;default:0"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;not null;default:0"`
}

func (TicketKnowledge) TableName() string {
	return "ticket_knowledges"
}

func (entry *TicketKnowledge) BeforeCreate(tx *gorm.DB) error {
	_ = tx
	now := common.GetTimestamp()
	if entry.CreatedAt == 0 {
		entry.CreatedAt = now
	}
	entry.UpdatedAt = now
	return nil
}

func (entry *TicketKnowledge) BeforeUpdate(tx *gorm.DB) error {
	_ = tx
	entry.UpdatedAt = common.GetTimestamp()
	return nil
}

// NormalizeTicketKnowledge 修剪并校验一条知识条目。
func NormalizeTicketKnowledge(title, content, keywords, category string) (string, string, string, string, bool) {
	title = strings.TrimSpace(title)
	content = strings.TrimSpace(content)
	if title == "" || content == "" {
		return "", "", "", "", false
	}
	if len([]rune(title)) > TicketKnowledgeMaxTitleLen ||
		len([]rune(content)) > TicketKnowledgeMaxContentLen {
		return "", "", "", "", false
	}
	keywords = strings.TrimSpace(keywords)
	if len([]rune(keywords)) > 500 {
		keywords = string([]rune(keywords)[:500])
	}
	return title, content, keywords, NormalizeTicketCategory(category), true
}

// CreateTicketKnowledge 新增知识条目。
func CreateTicketKnowledge(entry *TicketKnowledge) error {
	return DB.Create(entry).Error
}

// GetTicketKnowledge 按 id 读取知识条目。
func GetTicketKnowledge(id int) (*TicketKnowledge, error) {
	if id <= 0 {
		return nil, ErrKnowledgeNotFound
	}
	var entry TicketKnowledge
	if err := DB.First(&entry, "id = ?", id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrKnowledgeNotFound
		}
		return nil, err
	}
	return &entry, nil
}

// ListTicketKnowledge 列出知识条目（可按分类过滤）。
func ListTicketKnowledge(category string) ([]*TicketKnowledge, error) {
	query := DB.Model(&TicketKnowledge{})
	if category != "" {
		query = query.Where("category = ?", category)
	}
	var entries []*TicketKnowledge
	if err := query.Order("id DESC").Find(&entries).Error; err != nil {
		return nil, err
	}
	return entries, nil
}

// UpdateTicketKnowledge 更新知识条目。
func UpdateTicketKnowledge(id int, title, content, keywords, category string, enabled bool) (*TicketKnowledge, error) {
	if _, _, _, _, ok := NormalizeTicketKnowledge(title, content, keywords, category); !ok {
		return nil, ErrKnowledgeInvalid
	}
	result := DB.Model(&TicketKnowledge{}).Where("id = ?", id).Updates(map[string]any{
		"title":    title,
		"content":  content,
		"keywords": keywords,
		"category": category,
		"enabled":  enabled,
	})
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, ErrKnowledgeNotFound
	}
	return GetTicketKnowledge(id)
}

// DeleteTicketKnowledge 删除知识条目。
func DeleteTicketKnowledge(id int) error {
	result := DB.Where("id = ?", id).Delete(&TicketKnowledge{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return ErrKnowledgeNotFound
	}
	return nil
}

// SearchTicketKnowledge 按关键词检索知识条目，返回按相关度排序的前 limit 条。
//
// 相关度算法：标题命中权重 3，关键词命中权重 2，正文命中权重 1；完全不含
// 查询词的条目不返回。这样管理员不需要维护向量库也能得到可用结果。
func SearchTicketKnowledge(query string, category string, limit int) ([]*TicketKnowledge, error) {
	if limit <= 0 || limit > 10 {
		limit = 3
	}
	terms := knowledgeTerms(query)
	if len(terms) == 0 {
		return nil, nil
	}
	var entries []*TicketKnowledge
	if err := DB.Where("enabled = ?", true).Find(&entries).Error; err != nil {
		return nil, err
	}
	scored := make([]*TicketKnowledge, 0, len(entries))
	for _, entry := range entries {
		if category != "" && entry.Category != "" && entry.Category != category {
			continue
		}
		score := 0
		title := strings.ToLower(entry.Title)
		content := strings.ToLower(entry.Content)
		for _, term := range terms {
			if strings.Contains(title, term) {
				score += 3
			}
			for _, keyword := range splitKeywords(entry.Keywords) {
				if strings.Contains(keyword, term) {
					score += 2
					break
				}
			}
			if strings.Contains(content, term) {
				score++
			}
		}
		if score > 0 {
			scored = append(scored, &TicketKnowledge{
				Id:        entry.Id,
				Title:     entry.Title,
				Content:   entry.Content,
				Keywords:  entry.Keywords,
				Category:  entry.Category,
				Enabled:   entry.Enabled,
				HitCount:  entry.HitCount,
				CreatedAt: entry.CreatedAt,
				UpdatedAt: entry.UpdatedAt,
			})
		}
	}
	// 命中次数高的排在同分前面，帮助收敛到更常用的答案。
	sortKnowledgeByScore(scored)
	if len(scored) > limit {
		scored = scored[:limit]
	}
	if len(scored) > 0 {
		ids := make([]int, 0, len(scored))
		for _, entry := range scored {
			ids = append(ids, entry.Id)
		}
		DB.Model(&TicketKnowledge{}).Where("id IN ?", ids).
			UpdateColumn("hit_count", gorm.Expr("hit_count + 1"))
	}
	return scored, nil
}

func sortKnowledgeByScore(entries []*TicketKnowledge) {
	// 插入排序：条目量级很小（管理员维护的几十上百条），足够且无额外依赖。
	for i := 1; i < len(entries); i++ {
		current := entries[i]
		j := i - 1
		for j >= 0 && knowledgeScore(entries[j]) < knowledgeScore(current) {
			entries[j+1] = entries[j]
			j--
		}
		entries[j+1] = current
	}
}

func knowledgeScore(entry *TicketKnowledge) int {
	return entry.HitCount
}

// knowledgeTerms 把查询串切成检索词（中文按 2 字滑窗，英文按空格）。
func knowledgeTerms(query string) []string {
	query = strings.ToLower(strings.TrimSpace(query))
	if query == "" {
		return nil
	}
	terms := make([]string, 0, 8)
	fields := strings.FieldsFunc(query, func(r rune) bool {
		return r == ' ' || r == '\n' || r == '\t' || r == '，' || r == '。' ||
			r == '？' || r == '!' || r == ',' || r == '.' || r == '、'
	})
	for _, field := range fields {
		field = strings.TrimSpace(field)
		if field == "" {
			continue
		}
		runes := []rune(field)
		if len(runes) <= 2 {
			terms = append(terms, field)
			continue
		}
		// 中文没有空格分词，用 2 字滑窗覆盖大部分关键词。
		for i := 0; i+2 <= len(runes); i++ {
			terms = append(terms, string(runes[i:i+2]))
		}
	}
	if len(terms) > 16 {
		terms = terms[:16]
	}
	return terms
}

func splitKeywords(raw string) []string {
	if raw == "" {
		return nil
	}
	parts := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == '，' || r == ';' || r == '；' || r == ' ' || r == '\n'
	})
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		part = strings.ToLower(strings.TrimSpace(part))
		if part != "" {
			out = append(out, part)
		}
	}
	return out
}
