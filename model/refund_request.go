package model

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

// RefundRequest 充值退款申请。状态仅表示人工审核流转，不触发自动退款。
type RefundRequest struct {
	Id                  int64  `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId              int    `json:"user_id" gorm:"index;index:idx_refund_user_status,priority:1"`
	TopUpId             int    `json:"topup_id" gorm:"uniqueIndex:uk_refund_topup"`
	TradeNo             string `json:"trade_no" gorm:"type:varchar(255);index"`
	PaymentProvider     string `json:"payment_provider" gorm:"type:varchar(50)"`
	PaymentMethod       string `json:"payment_method" gorm:"type:varchar(50)"`
	OriginalAmountMinor int64  `json:"original_amount_minor"`
	RefundAmountMinor   int64  `json:"refund_amount_minor"`
	Currency            string `json:"currency" gorm:"type:varchar(16);default:'USD'"`
	RatioBasisPoints    int    `json:"ratio_basis_points"`
	DeadlineDays        int    `json:"deadline_days"`
	QrcodeObjectName    string `json:"-" gorm:"type:varchar(255);not null"`
	QrcodeUrl           string `json:"qrcode_url,omitempty" gorm:"-"`
	Note                string `json:"note" gorm:"type:varchar(500);default:''"`
	Status              string `json:"status" gorm:"type:varchar(16);index:idx_refund_user_status,priority:2;index:idx_refund_status_created,priority:1"`
	AdminNote           string `json:"admin_note" gorm:"type:varchar(500);default:''"`
	ReviewedBy          int    `json:"reviewed_by"`
	ReviewedAt          int64  `json:"reviewed_at"`
	CreatedAt           int64  `json:"created_at" gorm:"index:idx_refund_status_created,priority:2"`
	UpdatedAt           int64  `json:"updated_at"`
}

func (RefundRequest) TableName() string { return "refund_requests" }

const (
	RefundStatusPending   = "pending"
	RefundStatusApproved  = "approved"
	RefundStatusRejected  = "rejected"
	RefundStatusCancelled = "cancelled"
)

var (
	ErrRefundDisabled       = errors.New("退款功能未启用")
	ErrRefundTopUpNotFound  = errors.New("充值订单不存在或无权申请")
	ErrRefundNotEligible    = errors.New("该订单不符合退款条件")
	ErrRefundAlreadyApplied = errors.New("该订单已提交退款申请")
	ErrRefundQRCodeInvalid  = errors.New("收款码无效")
	ErrRefundRequestInvalid = errors.New("退款申请不存在")
	ErrRefundStatusInvalid  = errors.New("退款申请状态不允许该操作")
)

type RefundEligibleOrder struct {
	Id                  int     `json:"id"`
	UserId              int     `json:"user_id"`
	Amount              int64   `json:"amount"`
	Money               float64 `json:"money"`
	TradeNo             string  `json:"trade_no"`
	PaymentMethod       string  `json:"payment_method"`
	PaymentProvider     string  `json:"payment_provider"`
	CreateTime          int64   `json:"create_time"`
	CompleteTime        int64   `json:"complete_time"`
	RefundAmountMinor   int64   `json:"refund_amount_minor"`
	OriginalAmountMinor int64   `json:"original_amount_minor"`
	Currency            string  `json:"currency"`
}

func isRealPaidTopUp(t *TopUp) bool {
	if t == nil || t.Status != common.TopUpStatusSuccess || t.Money <= 0 || t.Amount <= 0 || t.CompleteTime <= 0 {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(t.PaymentProvider)) {
	case "epay", "stripe", "creem", "waffo", "waffo_pancake":
		return true
	default:
		return false
	}
}

func ListEligibleRefundOrders(userId int) ([]RefundEligibleOrder, error) {
	setting := operation_setting.GetRefundSetting()
	if !setting.Enabled {
		return []RefundEligibleOrder{}, nil
	}
	now := common.GetTimestamp()
	cutoff := now - int64(setting.DeadlineDays)*86400
	var tops []TopUp
	if err := DB.Where("user_id = ? AND status = ? AND money > 0 AND amount > 0 AND complete_time > ? AND complete_time >= ?",
		userId, common.TopUpStatusSuccess, 0, cutoff).
		Order("complete_time desc").Find(&tops).Error; err != nil {
		return nil, err
	}
	out := make([]RefundEligibleOrder, 0, len(tops))
	for _, t := range tops {
		if !isRealPaidTopUp(&t) {
			continue
		}
		if !setting.AllowManualTopUps && isManualCompletedTopUp(t.TradeNo) {
			continue
		}
		var count int64
		if err := DB.Model(&RefundRequest{}).Where("topup_id = ?", t.Id).Count(&count).Error; err != nil {
			return nil, err
		}
		if count > 0 {
			continue
		}
		originalMinor := moneyToMinor(t.Money)
		refundMinor := originalMinor * int64(setting.RatioBasisPoints) / 10000
		out = append(out, RefundEligibleOrder{
			Id: t.Id, UserId: t.UserId, Amount: t.Amount, Money: t.Money,
			TradeNo: t.TradeNo, PaymentMethod: t.PaymentMethod, PaymentProvider: t.PaymentProvider,
			CreateTime: t.CreateTime, CompleteTime: t.CompleteTime,
			RefundAmountMinor: refundMinor, OriginalAmountMinor: originalMinor,
			Currency: "USD",
		})
	}
	return out, nil
}

func isManualCompletedTopUp(tradeNo string) bool {
	var count int64
	_ = DB.Model(&Log{}).
		Where("content LIKE ? AND content LIKE ?", "%"+tradeNo+"%", "%补单%").
		Count(&count).Error
	return count > 0
}

func moneyToMinor(money float64) int64 {
	return int64(money*100 + 0.5)
}

func GetRefundRequestById(id int64) (*RefundRequest, error) {
	if id <= 0 {
		return nil, ErrRefundRequestInvalid
	}
	var req RefundRequest
	if err := DB.Where("id = ?", id).First(&req).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrRefundRequestInvalid
		}
		return nil, err
	}
	return &req, nil
}

func ListUserRefundRequests(userId int) ([]RefundRequest, error) {
	var rows []RefundRequest
	if err := DB.Where("user_id = ?", userId).Order("id desc").Find(&rows).Error; err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].QrcodeUrl = "/api/user/refund/qrcode/" + rows[i].QrcodeObjectName
	}
	return rows, nil
}

func ListAllRefundRequests(status string, keyword string, startIdx, pageSize int) ([]RefundRequest, int64, error) {
	q := DB.Model(&RefundRequest{})
	if status != "" {
		q = q.Where("status = ?", status)
	}
	if keyword != "" {
		like := "%" + keyword + "%"
		q = q.Where("trade_no LIKE ? OR CAST(user_id AS TEXT) LIKE ?", like, like)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []RefundRequest
	if err := q.Order("id desc").Limit(pageSize).Offset(startIdx).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	for i := range rows {
		rows[i].QrcodeUrl = "/api/refund-qrcode/" + rows[i].QrcodeObjectName
	}
	return rows, total, nil
}

// CreateRefundRequest 在事务内重新校验订单资格并写入申请，确保防重与越权。
func CreateRefundRequest(userId int, topUpId int, qrcodeObjectName, note string) (*RefundRequest, error) {
	setting := operation_setting.GetRefundSetting()
	if !setting.Enabled {
		return nil, ErrRefundDisabled
	}
	if strings.TrimSpace(qrcodeObjectName) == "" {
		return nil, ErrRefundQRCodeInvalid
	}
	var req *RefundRequest
	err := DB.Transaction(func(tx *gorm.DB) error {
		var existing RefundRequest
		res := tx.Where("qrcode_object_name = ? AND status = ?", qrcodeObjectName, RefundStatusPending).
			First(&existing)
		if res.Error == nil || (res.RowsAffected > 0 && existing.UserId != userId) {
			return ErrRefundQRCodeInvalid
		}
		var count int64
		if err := tx.Model(&RefundRequest{}).Where("topup_id = ?", topUpId).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return ErrRefundAlreadyApplied
		}
		var topUp TopUp
		if err := tx.Where("id = ? AND user_id = ?", topUpId, userId).First(&topUp).Error; err != nil {
			return ErrRefundTopUpNotFound
		}
		if !isRealPaidTopUp(&topUp) {
			return ErrRefundNotEligible
		}
		cutoff := common.GetTimestamp() - int64(setting.DeadlineDays)*86400
		if topUp.CompleteTime < cutoff {
			return ErrRefundNotEligible
		}
		if !setting.AllowManualTopUps && isManualCompletedTopUp(topUp.TradeNo) {
			return ErrRefundNotEligible
		}
		now := common.GetTimestamp()
		req = &RefundRequest{
			UserId: userId, TopUpId: topUp.Id, TradeNo: topUp.TradeNo,
			PaymentProvider: topUp.PaymentProvider, PaymentMethod: topUp.PaymentMethod,
			OriginalAmountMinor: moneyToMinor(topUp.Money),
			RefundAmountMinor:   moneyToMinor(topUp.Money) * int64(setting.RatioBasisPoints) / 10000,
			Currency:            "USD", RatioBasisPoints: setting.RatioBasisPoints,
			DeadlineDays: setting.DeadlineDays, QrcodeObjectName: qrcodeObjectName,
			Note: note, Status: RefundStatusPending, CreatedAt: now, UpdatedAt: now,
		}
		return tx.Create(req).Error
	})
	if err != nil {
		return nil, err
	}
	return req, nil
}

func ReviewRefundRequest(id int64, approve bool, adminNote string, reviewerId int) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var req RefundRequest
		if err := lockForUpdate(tx).Where("id = ?", id).First(&req).Error; err != nil {
			return ErrRefundRequestInvalid
		}
		if req.Status != RefundStatusPending {
			return ErrRefundStatusInvalid
		}
		if approve {
			req.Status = RefundStatusApproved
		} else {
			req.Status = RefundStatusRejected
		}
		req.AdminNote = adminNote
		req.ReviewedBy = reviewerId
		req.ReviewedAt = common.GetTimestamp()
		req.UpdatedAt = req.ReviewedAt
		return tx.Save(&req).Error
	})
}

func CancelRefundRequest(id int64, userId int) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var req RefundRequest
		if err := lockForUpdate(tx).Where("id = ? AND user_id = ?", id, userId).First(&req).Error; err != nil {
			return ErrRefundRequestInvalid
		}
		if req.Status != RefundStatusPending {
			return ErrRefundStatusInvalid
		}
		req.Status = RefundStatusCancelled
		req.UpdatedAt = common.GetTimestamp()
		return tx.Save(&req).Error
	})
}
