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

// 工单状态（spec 315）
const (
	TicketStatusOpen       = "open"       // 待处理：用户刚提交
	TicketStatusProcessing = "processing" // 处理中：管理员已开始跟进
	TicketStatusResolved   = "resolved"   // 已解决
	TicketStatusClosed     = "closed"     // 已关闭（用户或管理员关闭）
)

// 工单消息来源
const (
	TicketMessageAuthor = "author" // 用户或管理员本人
	TicketMessageBot    = "bot"    // 机器人自动回复
)

// 工单分类（扩充为常见场景；保留 technical 作为 api 的兼容别名）
const (
	TicketCategoryBilling   = "billing"   // 计费与额度
	TicketCategoryAccount   = "account"   // 账号与登录
	TicketCategoryAPI       = "api"       // API 与接口
	TicketCategoryModel     = "model"     // 模型效果
	TicketCategoryFeature   = "feature"   // 功能建议
	TicketCategoryBug       = "bug"       // 故障报错
	TicketCategoryComplaint = "complaint" // 投诉反馈
	TicketCategoryOther     = "other"     // 其它
	// TicketCategoryTechnical 兼容旧值，归一到 api。
	TicketCategoryTechnical = "technical"
)

// 工单最大长度限制
const (
	TicketSubjectMaxLen = 200
	TicketBodyMaxLen    = 5000
	TicketReplyMaxLen   = 5000
	TicketPerUserLimit  = 20 // 单用户未关闭工单上限
)

var (
	ErrTicketNotFound      = errors.New("ticket not found")
	ErrTicketLimit         = errors.New("too many open tickets")
	ErrTicketInvalidStatus = errors.New("invalid ticket status")
)

// SupportTicket 是一张用户工单。
//
// 工单归属用户本人；管理员可以查看与回复。机器人回复也落在同一条消息流里
// （AuthorKind = TicketMessageBot），这样用户看到的对话是完整的一条线。
type SupportTicket struct {
	Id int `json:"id" gorm:"primaryKey;autoIncrement"`

	UserId    int    `json:"user_id" gorm:"index;not null"`
	Username  string `json:"username" gorm:"type:varchar(64)"`
	Subject   string `json:"subject" gorm:"type:varchar(200);not null"`
	Category  string `json:"category" gorm:"type:varchar(24);index;default:'other'"`
	Status    string `json:"status" gorm:"type:varchar(16);index;default:'open'"`
	Priority  int    `json:"priority" gorm:"not null;default:0"`
	RequestId string `json:"request_id" gorm:"type:varchar(64);index"`
	// OccurredAt 用户填写的问题发生时间（unix 秒），0 表示未填写。
	OccurredAt int64 `json:"occurred_at" gorm:"bigint;not null;default:0"`
	// Images 附件图片 URL 列表（JSON 数组文本），最多 3 张。
	Images      string `json:"images" gorm:"type:text"`
	LastReplyAt int64  `json:"last_reply_at" gorm:"bigint;not null;default:0"`
	// 未读计数：用户回复时 admin_unread+1，管理员回复时 user_unread+1；
	// 打开详情（用户/管理员）即清零，驱动导航上的消息气泡。
	UserUnread  int `json:"user_unread" gorm:"not null;default:0"`
	AdminUnread int `json:"admin_unread" gorm:"not null;default:0"`

	CreatedAt int64 `json:"created_at" gorm:"bigint;not null;default:0"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;not null;default:0"`

	// Messages 仅在读取详情时填充，不落库。
	Messages []*SupportTicketMessage `json:"messages,omitempty" gorm:"-"`
}

// SupportTicketMessage 是工单里的一条消息。
type SupportTicketMessage struct {
	Id int `json:"id" gorm:"primaryKey;autoIncrement"`

	TicketId int `json:"ticket_id" gorm:"index;not null"`
	// AuthorKind 见 TicketMessage* 常量。
	AuthorKind string `json:"author_kind" gorm:"type:varchar(16);not null;default:'author'"`
	// AuthorId 是发言者用户 id；机器人消息为 0。
	AuthorId   int    `json:"author_id" gorm:"not null;default:0"`
	AuthorName string `json:"author_name" gorm:"type:varchar(64)"`
	Content    string `json:"content" gorm:"type:text;not null"`
	// BotMatched 记录机器人回复时命中的知识库条目数，便于后台排查。
	BotMatched int `json:"bot_matched" gorm:"not null;default:0"`

	CreatedAt int64 `json:"created_at" gorm:"bigint;not null;default:0"`
}

// AddSupportTicketUnread 原子累加工单未读计数（delta 可为负数，最低 0）。
func AddSupportTicketUnread(ticketID, userDelta, adminDelta int) error {
	if userDelta == 0 && adminDelta == 0 {
		return nil
	}
	updates := map[string]any{}
	if userDelta != 0 {
		updates["user_unread"] = gorm.Expr("CASE WHEN user_unread + ? < 0 THEN 0 ELSE user_unread + ? END", userDelta, userDelta)
	}
	if adminDelta != 0 {
		updates["admin_unread"] = gorm.Expr("CASE WHEN admin_unread + ? < 0 THEN 0 ELSE admin_unread + ? END", adminDelta, adminDelta)
	}
	return DB.Model(&SupportTicket{}).Where("id = ?", ticketID).Updates(updates).Error
}

// ClearSupportTicketUnread 打开详情后清零：admin=true 清管理员侧，否则清用户侧。
func ClearSupportTicketUnread(ticketID int, admin bool) error {
	column := "user_unread"
	if admin {
		column = "admin_unread"
	}
	return DB.Model(&SupportTicket{}).Where("id = ?", ticketID).UpdateColumn(column, 0).Error
}

// SumUserTicketUnread 当前用户全部工单的用户侧未读数。
func SumUserTicketUnread(userID int) int64 {
	var total int64
	DB.Model(&SupportTicket{}).Where("user_id = ?", userID).
		Select("COALESCE(SUM(user_unread), 0)").Scan(&total)
	return total
}

// SumAdminTicketUnread 管理员侧未读数（不含已关闭工单）。
func SumAdminTicketUnread() int64 {
	var total int64
	DB.Model(&SupportTicket{}).Where("status <> ?", TicketStatusClosed).
		Select("COALESCE(SUM(admin_unread), 0)").Scan(&total)
	return total
}

func (SupportTicket) TableName() string {
	return "support_tickets"
}

func (SupportTicketMessage) TableName() string {
	return "support_ticket_messages"
}

func (ticket *SupportTicket) BeforeCreate(tx *gorm.DB) error {
	_ = tx
	now := common.GetTimestamp()
	if ticket.CreatedAt == 0 {
		ticket.CreatedAt = now
	}
	ticket.UpdatedAt = now
	return nil
}

func (ticket *SupportTicket) BeforeUpdate(tx *gorm.DB) error {
	_ = tx
	ticket.UpdatedAt = common.GetTimestamp()
	return nil
}

func (message *SupportTicketMessage) BeforeCreate(tx *gorm.DB) error {
	_ = tx
	if message.CreatedAt == 0 {
		message.CreatedAt = common.GetTimestamp()
	}
	return nil
}

// NormalizeTicketSubject 修剪并校验工单标题。
func NormalizeTicketSubject(subject string) (string, bool) {
	subject = strings.TrimSpace(subject)
	if subject == "" {
		return "", false
	}
	runes := []rune(subject)
	if len(runes) > TicketSubjectMaxLen {
		return "", false
	}
	return subject, true
}

// NormalizeTicketContent 修剪并校验工单正文/回复内容。
func NormalizeTicketContent(content string) (string, bool) {
	content = strings.TrimSpace(content)
	if content == "" {
		return "", false
	}
	runes := []rune(content)
	if len(runes) > TicketReplyMaxLen {
		return "", false
	}
	return content, true
}

// NormalizeTicketCategory 归一化工单分类，非法值回落到 other。
func NormalizeTicketCategory(category string) string {
	switch strings.TrimSpace(category) {
	case TicketCategoryBilling:
		return TicketCategoryBilling
	case TicketCategoryAccount:
		return TicketCategoryAccount
	case TicketCategoryAPI, TicketCategoryTechnical:
		return TicketCategoryAPI
	case TicketCategoryModel:
		return TicketCategoryModel
	case TicketCategoryFeature:
		return TicketCategoryFeature
	case TicketCategoryBug:
		return TicketCategoryBug
	case TicketCategoryComplaint:
		return TicketCategoryComplaint
	default:
		return TicketCategoryOther
	}
}

// IsValidTicketStatus 判断状态字面量是否合法。
func IsValidTicketStatus(status string) bool {
	switch status {
	case TicketStatusOpen, TicketStatusProcessing, TicketStatusResolved, TicketStatusClosed:
		return true
	}
	return false
}

// CreateSupportTicket 新建工单，同时写入首条消息。
func CreateSupportTicket(ticket *SupportTicket, firstMessage *SupportTicketMessage) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var openCount int64
		if err := tx.Model(&SupportTicket{}).
			Where("user_id = ? AND status IN ?", ticket.UserId,
				[]string{TicketStatusOpen, TicketStatusProcessing}).
			Count(&openCount).Error; err != nil {
			return err
		}
		if openCount >= TicketPerUserLimit {
			return ErrTicketLimit
		}
		if err := tx.Create(ticket).Error; err != nil {
			return err
		}
		firstMessage.TicketId = ticket.Id
		return tx.Create(firstMessage).Error
	})
}

// GetSupportTicket 按 id 读取工单。
func GetSupportTicket(id int) (*SupportTicket, error) {
	if id <= 0 {
		return nil, ErrTicketNotFound
	}
	var ticket SupportTicket
	if err := DB.First(&ticket, "id = ?", id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrTicketNotFound
		}
		return nil, err
	}
	return &ticket, nil
}

// GetUserSupportTicket 按 id 读取属于该用户的工单。
func GetUserSupportTicket(userID, id int) (*SupportTicket, error) {
	ticket, err := GetSupportTicket(id)
	if err != nil {
		return nil, err
	}
	if ticket.UserId != userID {
		// 不区分"不存在"与"不属于你"，避免泄露工单是否存在。
		return nil, ErrTicketNotFound
	}
	return ticket, nil
}

// ListUserSupportTickets 列出用户自己的工单（可按状态过滤）。
func ListUserSupportTickets(userID int, status string, page, size int) ([]*SupportTicket, int64, error) {
	query := DB.Model(&SupportTicket{}).Where("user_id = ?", userID)
	if status != "" {
		query = query.Where("status = ?", status)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if size <= 0 || size > 100 {
		size = 20
	}
	var tickets []*SupportTicket
	if err := query.Order("updated_at DESC").
		Limit(size).Offset((page - 1) * size).
		Find(&tickets).Error; err != nil {
		return nil, 0, err
	}
	return tickets, total, nil
}

// ListSupportTickets 管理端列出工单，可按状态/关键词过滤。
func ListSupportTickets(status, keyword string, page, size int) ([]*SupportTicket, int64, error) {
	query := DB.Model(&SupportTicket{})
	if status != "" {
		query = query.Where("status = ?", status)
	}
	if keyword != "" {
		like := "%" + keyword + "%"
		query = query.Where("subject LIKE ? OR username LIKE ? OR request_id LIKE ?", like, like, like)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if size <= 0 || size > 100 {
		size = 20
	}
	var tickets []*SupportTicket
	if err := query.Order("updated_at DESC").
		Limit(size).Offset((page - 1) * size).
		Find(&tickets).Error; err != nil {
		return nil, 0, err
	}
	return tickets, total, nil
}

// ListSupportTicketMessages 按时间顺序返回工单消息。
func ListSupportTicketMessages(ticketID int) ([]*SupportTicketMessage, error) {
	var messages []*SupportTicketMessage
	if err := DB.Where("ticket_id = ?", ticketID).
		Order("id ASC").Find(&messages).Error; err != nil {
		return nil, err
	}
	return messages, nil
}

// AddSupportTicketMessage 追加一条消息并刷新工单的更新时间。
func AddSupportTicketMessage(message *SupportTicketMessage) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(message).Error; err != nil {
			return err
		}
		return tx.Model(&SupportTicket{}).
			Where("id = ?", message.TicketId).
			Updates(map[string]any{
				"updated_at":    common.GetTimestamp(),
				"last_reply_at": message.CreatedAt,
			}).Error
	})
}

// UpdateSupportTicketStatus 更新工单状态。
func UpdateSupportTicketStatus(ticketID int, status string) (*SupportTicket, error) {
	if !IsValidTicketStatus(status) {
		return nil, ErrTicketInvalidStatus
	}
	result := DB.Model(&SupportTicket{}).Where("id = ?", ticketID).
		Updates(map[string]any{"status": status, "updated_at": common.GetTimestamp()})
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, ErrTicketNotFound
	}
	return GetSupportTicket(ticketID)
}
