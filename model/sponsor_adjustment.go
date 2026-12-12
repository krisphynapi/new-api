package model

import (
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// SponsorAdjustment 赞助榜手动调账记录（spec 039）。
//
// 业务背景：线下赞助（私信转账、现金等）不经过支付网关，不会进 top_ups，
// 因此不会出现在赞助榜里。管理员需要手动把这笔赞助计入某个用户，并标注
// 赞助时间段，保证「统计口径」一致。
//
// 统计口径：赞助榜总额 = top_ups（成功单） + sponsor_adjustments，按 user_id 汇总
// （见 GetSponsorTotals）。不直接改写 top_ups，保证支付流水表可审计、可回溯。
type SponsorAdjustment struct {
	Id     int     `json:"id"`
	UserId int     `json:"user_id" gorm:"index;index:idx_sponsor_user_mode,priority:1"`
	Amount float64 `json:"amount" gorm:"type:decimal(20,6);size:20"` // 可负：减少产生的差额；mode=set 时是**绝对总额**
	// Mode 本次操作类型：add / subtract / set。
	//
	// spec 075：老板要求「以后不用增加或减少，我们直接覆盖，可以直接填写他赞助了多少次、
	// 总金额是多少」。为了让「覆盖」成为**裁定值**而不是又一个差额，
	// 必须把操作类型持久化下来 —— 历史行没有该列，读作空串，按 add 处理（向后兼容）。
	Mode string `json:"mode" gorm:"type:varchar(16);index;index:idx_sponsor_user_mode,priority:2"`
	// Count 仅 mode=set 有意义：覆盖后的「赞助次数」（0 表示不覆盖次数）。
	Count int `json:"count"`
	// PeriodStart / PeriodEnd 该笔赞助的归属时间段（unix 秒）。
	// 用于审计对账，并作为「赞助榜按时间段筛选」的命中依据。
	PeriodStart  int64  `json:"period_start" gorm:"index"`
	PeriodEnd    int64  `json:"period_end"`
	Note         string `json:"note" gorm:"type:varchar(255)"`
	OperatorId   int    `json:"operator_id"`
	OperatorName string `json:"operator_name" gorm:"type:varchar(64)"`
	CreatedAt    int64  `json:"created_at" gorm:"index"`
}

func (SponsorAdjustment) TableName() string {
	return "sponsor_adjustments"
}

// CreateSponsorAdjustment 落一条调账记录（自动填创建时间）。
func CreateSponsorAdjustment(adj *SponsorAdjustment) error {
	adj.CreatedAt = common.GetTimestamp()
	return DB.Create(adj).Error
}

// ListSponsorAdjustmentsByUser 某用户的调账明细（新→旧）。
func ListSponsorAdjustmentsByUser(userId int, limit int) ([]SponsorAdjustment, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var rows []SponsorAdjustment
	err := DB.Where("user_id = ?", userId).Order("id DESC").Limit(limit).Find(&rows).Error
	return rows, err
}

// GetSponsorAdjustmentById 按 id 取单条（撤销前校验用）。
func GetSponsorAdjustmentById(id int) (*SponsorAdjustment, error) {
	var row SponsorAdjustment
	err := DB.Where("id = ?", id).First(&row).Error
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// DeleteSponsorAdjustment 撤销某条调账记录。
func DeleteSponsorAdjustment(id int) error {
	return DB.Where("id = ?", id).Delete(&SponsorAdjustment{}).Error
}

// GetSponsorRealTotalByUser 该用户的真实充值总额（top_ups 成功单）。
func GetSponsorRealTotalByUser(userId int) (float64, error) {
	var total float64
	err := DB.Table("top_ups").
		Select("COALESCE(SUM(money), 0)").
		Where("user_id = ? AND status = ?", userId, common.TopUpStatusSuccess).
		Scan(&total).Error
	return total, err
}

// GetSponsorAdjustmentTotalByUser 该用户的手动调整总额（可负）。
func GetSponsorAdjustmentTotalByUser(userId int) (float64, error) {
	var total float64
	err := DB.Table("sponsor_adjustments").
		Select("COALESCE(SUM(amount), 0)").
		Where("user_id = ?", userId).
		Scan(&total).Error
	return total, err
}

// SearchUsersForSponsor 调账选账号用的用户搜索（用户名 / ID / 邮箱 模糊匹配）。
func SearchUsersForSponsor(keyword string, limit int) ([]User, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	var users []User
	query := DB.Model(&User{}).
		Select("id", "username", "display_name", "email", "avatar", "github_id")
	kw := strings.TrimSpace(keyword)
	if kw != "" {
		if id, convErr := strconv.Atoi(kw); convErr == nil && id > 0 {
			query = query.Where("id = ? OR username LIKE ? OR email LIKE ?", id, "%"+kw+"%", "%"+kw+"%")
		} else {
			query = query.Where("username LIKE ? OR email LIKE ?", "%"+kw+"%", "%"+kw+"%")
		}
	}
	err := query.Order("id ASC").Limit(limit).Find(&users).Error
	return users, err
}
