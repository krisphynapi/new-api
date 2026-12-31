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

// 资源对接（个人中心「资源对接」页面）：用户提交上下游/路人资源信息，管理员跟进处理。
const (
	ResourceMatchRoleUpstream   = "upstream"   // 我是上游：可提供资源/服务/货源
	ResourceMatchRoleDownstream = "downstream" // 我是下游：有采购/资源需求
	ResourceMatchRolePasserby   = "passerby"   // 我是路人：围观/提建议/其他

	ResourceMatchStatusNew      = "new"      // 待处理
	ResourceMatchStatusFollowed = "followed" // 已跟进
	ResourceMatchStatusArchived = "archived" // 已归档
)

func IsValidResourceMatchRole(role string) bool {
	return role == ResourceMatchRoleUpstream || role == ResourceMatchRoleDownstream || role == ResourceMatchRolePasserby
}

func IsValidResourceMatchStatus(status string) bool {
	return status == ResourceMatchStatusNew || status == ResourceMatchStatusFollowed || status == ResourceMatchStatusArchived
}

// ResourceMatch 是一条资源对接提交记录。
type ResourceMatch struct {
	Id          int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId      int    `json:"user_id" gorm:"index;not null"`
	Role        string `json:"role" gorm:"type:varchar(16);not null"`
	Region      string `json:"region" gorm:"type:varchar(64);not null"`
	ResourceUrl string `json:"resource_url" gorm:"type:varchar(512);not null;default:''"`
	Content     string `json:"content" gorm:"type:text;not null"`
	Anonymous   bool   `json:"anonymous" gorm:"not null;default:false"`
	Status      string `json:"status" gorm:"type:varchar(16);index;not null;default:'new'"`
	// 对接会话未读按角色分开：提交者与管理员各自清零，互不影响。
	UserUnread    int   `json:"user_unread" gorm:"not null;default:0"`
	AdminUnread   int   `json:"admin_unread" gorm:"not null;default:0"`
	LastMessageAt int64 `json:"last_message_at" gorm:"type:bigint;not null;default:0"`
	CreatedAt     int64 `json:"created_at" gorm:"type:bigint;not null;default:0"`
	UpdatedAt     int64 `json:"updated_at" gorm:"type:bigint;not null;default:0"`

	// 仅管理员列表填充，不落库。
	Username    string `json:"username,omitempty" gorm:"-"`
	DisplayName string `json:"display_name,omitempty" gorm:"-"`
	// 会话消息数，列表读取时批量填充。
	MessageCount int64 `json:"message_count,omitempty" gorm:"-"`
}

func (ResourceMatch) TableName() string {
	return "resource_matches"
}

func (m *ResourceMatch) BeforeCreate(tx *gorm.DB) error {
	_ = tx
	now := common.GetTimestamp()
	if m.CreatedAt == 0 {
		m.CreatedAt = now
	}
	m.UpdatedAt = now
	if m.Status == "" {
		m.Status = ResourceMatchStatusNew
	}
	return nil
}

// CreateResourceMatch 写入一条资源对接记录（参数化插入）。
func CreateResourceMatch(m *ResourceMatch) error {
	return DB.Create(m).Error
}

// FindRecentDuplicateResourceMatch 查找该用户最近 sec 秒内是否有相同内容的提交，防止连点/重复提交。
func FindRecentDuplicateResourceMatch(userId int, role, region, resourceUrl, content string, sec int64) (*ResourceMatch, error) {
	var m ResourceMatch
	cutoff := common.GetTimestamp() - sec
	err := DB.Where(
		"user_id = ? AND role = ? AND region = ? AND resource_url = ? AND content = ? AND created_at >= ?",
		userId, role, region, resourceUrl, content, cutoff,
	).Order("id DESC").First(&m).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &m, nil
}

// ListResourceMatchesByUser 返回该用户最近的资源对接记录。
func ListResourceMatchesByUser(userId int, limit int) ([]ResourceMatch, error) {
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	var rows []ResourceMatch
	if err := DB.Where("user_id = ?", userId).Order("id DESC").Limit(limit).Find(&rows).Error; err != nil {
		return nil, err
	}
	fillResourceMatchMessageCounts(rows)
	return rows, nil
}

// AdminListResourceMatches 管理员分页查询（可按状态、关键词过滤）。
func AdminListResourceMatches(status, keyword string, page, pageSize int) ([]ResourceMatch, int64, error) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 || pageSize > 200 {
		pageSize = 50
	}
	query := DB.Model(&ResourceMatch{})
	if status != "" {
		query = query.Where("status = ?", status)
	}
	if kw := strings.TrimSpace(keyword); kw != "" {
		like := "%" + kw + "%"
		query = query.Where("(content LIKE ? OR resource_url LIKE ? OR region LIKE ?)", like, like, like)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []ResourceMatch
	if err := query.Order("id DESC").Offset((page - 1) * pageSize).Limit(pageSize).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	if len(rows) > 0 {
		ids := make([]int, 0, len(rows))
		seen := make(map[int]struct{}, len(rows))
		for _, row := range rows {
			if _, ok := seen[row.UserId]; !ok {
				seen[row.UserId] = struct{}{}
				ids = append(ids, row.UserId)
			}
		}
		var users []User
		if err := DB.Select("id, username, display_name").Where("id IN ?", ids).Find(&users).Error; err == nil {
			byId := make(map[int]User, len(users))
			for _, u := range users {
				byId[u.Id] = u
			}
			for i := range rows {
				if u, ok := byId[rows[i].UserId]; ok {
					rows[i].Username = u.Username
					rows[i].DisplayName = u.DisplayName
				}
			}
		}
		fillResourceMatchMessageCounts(rows)
	}
	return rows, total, nil
}

// CountResourceMatchByStatus 统计各状态数量，管理员列表页签使用。
func CountResourceMatchByStatus() (map[string]int64, error) {
	type row struct {
		Status string
		Cnt    int64
	}
	var rows []row
	if err := DB.Model(&ResourceMatch{}).
		Select("status, count(*) AS cnt").Group("status").Scan(&rows).Error; err != nil {
		return nil, err
	}
	out := map[string]int64{
		ResourceMatchStatusNew:      0,
		ResourceMatchStatusFollowed: 0,
		ResourceMatchStatusArchived: 0,
	}
	var total int64
	for _, r := range rows {
		out[r.Status] = r.Cnt
		total += r.Cnt
	}
	out["total"] = total
	return out, nil
}

// UpdateResourceMatchStatus 更新单条记录状态（参数化条件更新）。
func UpdateResourceMatchStatus(id int, status string) (bool, error) {
	res := DB.Model(&ResourceMatch{}).
		Where("id = ?", id).
		Updates(map[string]any{"status": status, "updated_at": common.GetTimestamp()})
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected > 0, nil
}

// GetResourceMatch 按 id 读取。
func GetResourceMatch(id int) (*ResourceMatch, error) {
	var m ResourceMatch
	if err := DB.Where("id = ?", id).First(&m).Error; err != nil {
		return nil, err
	}
	return &m, nil
}

// 资源对接会话：提交者（user）与站点管理员（admin）围绕一条对接记录留言。
const (
	ResourceMatchAuthorUser    = "user"  // 提交者本人
	ResourceMatchAuthorAdmin   = "admin" // 站点管理员
	ResourceMatchMessageMaxLen = 2000    // 单条消息最多字符数（rune）
)

// ResourceMatchMessage 是资源对接会话里的一条消息。
type ResourceMatchMessage struct {
	Id         int    `json:"id" gorm:"primaryKey;autoIncrement"`
	MatchId    int    `json:"match_id" gorm:"index;not null"`
	AuthorId   int    `json:"author_id" gorm:"not null;default:0"`
	AuthorName string `json:"author_name" gorm:"type:varchar(64)"`
	AuthorRole string `json:"author_role" gorm:"type:varchar(16);not null;default:'user'"`
	Content    string `json:"content" gorm:"type:text;not null"`
	CreatedAt  int64  `json:"created_at" gorm:"type:bigint;not null;default:0"`
}

func (ResourceMatchMessage) TableName() string {
	return "resource_match_messages"
}

// ListResourceMatchMessages 按时间顺序返回某条对接记录的全部会话消息。
func ListResourceMatchMessages(matchId int) ([]*ResourceMatchMessage, error) {
	var rows []*ResourceMatchMessage
	if err := DB.Where("match_id = ?", matchId).Order("id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	if rows == nil {
		rows = []*ResourceMatchMessage{}
	}
	return rows, nil
}

// ClearResourceMatchUnread 清零某一方的未读数（role 取 ResourceMatchAuthor*）。
func ClearResourceMatchUnread(matchId int, role string) error {
	column := ""
	switch role {
	case ResourceMatchAuthorUser:
		column = "user_unread"
	case ResourceMatchAuthorAdmin:
		column = "admin_unread"
	default:
		return nil
	}
	return DB.Model(&ResourceMatch{}).Where("id = ?", matchId).UpdateColumn(column, 0).Error
}

// SumResourceMatchUnread 汇总未读数：管理员看全站 admin_unread，提交者看自己的 user_unread。
func SumResourceMatchUnread(role string, userId int) int64 {
	var total int64
	q := DB.Model(&ResourceMatch{})
	switch role {
	case ResourceMatchAuthorAdmin:
		q.Select("COALESCE(SUM(admin_unread),0)").Scan(&total)
	case ResourceMatchAuthorUser:
		q.Where("user_id = ?", userId).Select("COALESCE(SUM(user_unread),0)").Scan(&total)
	}
	return total
}

// fillResourceMatchMessageCounts 为列表行批量填充会话消息数（一次 GROUP BY 查询）。
func fillResourceMatchMessageCounts(rows []ResourceMatch) {
	if len(rows) == 0 {
		return
	}
	ids := make([]int, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.Id)
	}
	type countRow struct {
		MatchId int
		Cnt     int64
	}
	var counts []countRow
	if err := DB.Model(&ResourceMatchMessage{}).
		Select("match_id, COUNT(*) AS cnt").
		Where("match_id IN ?", ids).
		Group("match_id").
		Scan(&counts).Error; err != nil {
		return
	}
	byId := make(map[int]int64, len(counts))
	for _, c := range counts {
		byId[c.MatchId] = c.Cnt
	}
	for i := range rows {
		rows[i].MessageCount = byId[rows[i].Id]
	}
}
