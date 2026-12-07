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
// ----------------------------------------------------------------------------
// 推荐返佣（Krisphyn）
//
// 与现有「邀请梯度奖励」并行：
//   - 梯度奖励：受邀者完成 OAuth 绑定 1/2/3 次时，按 InviterRewardTiers 发固定额度
//   - 推荐返佣：受邀者充值成功后，按实付金额 × 配置比例 发额度
// 返佣单独记入邀请者的 users.rebate_quota（与邀请奖励 aff_quota 分账），
// 用户可在钱包「充值返佣」卡片主动转出到余额。
//
// 返佣规则（2026-11-01 确认）：
//   - 单向：只给邀请者，不给受邀者
//   - 基数：订单实付金额（top_ups.money）
//   - 去向：users.rebate_quota（不直接进余额，与邀请奖励分账）
//   - 幂等：同一 (source, trade_no) 只发一次（唯一索引）
//   - 失败不影响用户充值，只记录 status=failed 供补发
// ----------------------------------------------------------------------------
package model

import (
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// 返佣来源
const (
	ReferralRebateSourceTopUp = "topup"
)

// 返佣状态
const (
	ReferralRebateStatusGranted = "granted"
	ReferralRebateStatusSkipped = "skipped"
	ReferralRebateStatusFailed  = "failed"
)

// ReferralRebate 一条返佣记录。
type ReferralRebate struct {
	Id          int64   `json:"id"`
	InviterId   int     `json:"inviter_id" gorm:"index"`
	InviteeId   int     `json:"invitee_id" gorm:"index"`
	Source      string  `json:"source" gorm:"type:varchar(32);not null;uniqueIndex:uni_referral_rebate_source_trade"`
	TradeNo     string  `json:"trade_no" gorm:"type:varchar(255);not null;uniqueIndex:uni_referral_rebate_source_trade"`
	BaseAmount  float64 `json:"base_amount"` // 返佣基数（实付金额）
	Percent     float64 `json:"percent"`     // 发放时的比例快照（百分数）
	RewardQuota int     `json:"reward_quota"`
	Status      string  `json:"status" gorm:"type:varchar(16)"`
	Reason      string  `json:"reason" gorm:"type:varchar(255)"`
	CreateTime  int64   `json:"create_time"`
}

// referralRebateConfig 读取返佣配置。
func referralRebateConfig() (enabled bool, percent, maxPerOrder, monthlyCap decimal.Decimal) {
	common.OptionMapRWMutex.RLock()
	enabled = common.OptionMap["ReferralRebateEnabled"] == "true"
	percentRaw := common.OptionMap["ReferralRebatePercent"]
	maxRaw := common.OptionMap["ReferralRebateMaxPerOrder"]
	capRaw := common.OptionMap["ReferralRebateMonthlyCap"]
	common.OptionMapRWMutex.RUnlock()

	percent = parseDecimalOrZero(percentRaw)
	maxPerOrder = parseDecimalOrZero(maxRaw)
	monthlyCap = parseDecimalOrZero(capRaw)

	// 比例做上下界保护：0 ~ 50%
	if percent.IsNegative() {
		percent = decimal.Zero
	}
	if percent.GreaterThan(decimal.NewFromInt(50)) {
		percent = decimal.NewFromInt(50)
	}
	if maxPerOrder.IsNegative() {
		maxPerOrder = decimal.Zero
	}
	if monthlyCap.IsNegative() {
		monthlyCap = decimal.Zero
	}
	return enabled, percent, maxPerOrder, monthlyCap
}

func parseDecimalOrZero(raw string) decimal.Decimal {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return decimal.Zero
	}
	value, err := decimal.NewFromString(raw)
	if err != nil {
		return decimal.Zero
	}
	return value
}

// inviterRebateQuotaThisMonth 返回邀请者本月已发放的返佣额度。
func inviterRebateQuotaThisMonth(inviterId int, now int64) (int, error) {
	start := monthStartOf(now)

	var total int
	err := DB.Model(&ReferralRebate{}).
		Where("inviter_id = ? AND status = ? AND create_time >= ?",
			inviterId, ReferralRebateStatusGranted, start).
		Select("COALESCE(SUM(reward_quota), 0)").
		Scan(&total).Error
	return total, err
}

// monthStartOf 返回给定时间戳所在自然月的 1 日 00:00（服务器本地时区）。
func monthStartOf(ts int64) int64 {
	t := time.Unix(ts, 0)
	return time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, t.Location()).Unix()
}

// GrantReferralRebate 在充值成功后给邀请者发放返佣。
//
// 必须在订单事务提交之后调用；本函数自身不返回影响主流程的错误，
// 任何异常都记录到 referral_rebates（status=failed/skipped）并返回 nil。
func GrantReferralRebate(source string, tradeNo string, inviteeId int, baseAmount float64) {
	if source == "" || tradeNo == "" || inviteeId <= 0 {
		return
	}

	enabled, percent, maxPerOrder, monthlyCap := referralRebateConfig()
	if !enabled || percent.LessThanOrEqual(decimal.Zero) {
		return
	}

	// 已存在记录（幂等）：直接返回
	var existed int64
	if err := DB.Model(&ReferralRebate{}).
		Where("source = ? AND trade_no = ?", source, tradeNo).
		Count(&existed).Error; err == nil && existed > 0 {
		return
	}

	invitee := &User{}
	if err := DB.Select("id, inviter_id").First(invitee, "id = ?", inviteeId).Error; err != nil {
		return
	}
	inviterId := invitee.InviterId

	record := &ReferralRebate{
		InviterId:  inviterId,
		InviteeId:  inviteeId,
		Source:     source,
		TradeNo:    tradeNo,
		BaseAmount: baseAmount,
		Percent:    percent.InexactFloat64(),
		CreateTime: common.GetTimestamp(),
	}

	// 无邀请关系 / 自邀：跳过
	if inviterId <= 0 {
		saveRebateRecord(record, ReferralRebateStatusSkipped, "no inviter")
		return
	}
	if inviterId == inviteeId {
		saveRebateRecord(record, ReferralRebateStatusSkipped, "self invite")
		return
	}

	base := decimal.NewFromFloat(baseAmount)
	if base.LessThanOrEqual(decimal.Zero) {
		saveRebateRecord(record, ReferralRebateStatusSkipped, "non-positive base amount")
		return
	}

	// 返佣金额（订单币种）
	rewardMoney := base.Mul(percent).Div(decimal.NewFromInt(100))
	if maxPerOrder.GreaterThan(decimal.Zero) && rewardMoney.GreaterThan(maxPerOrder) {
		rewardMoney = maxPerOrder
	}

	// 月度上限（换算成额度比较）
	if monthlyCap.GreaterThan(decimal.Zero) {
		usedQuota, err := inviterRebateQuotaThisMonth(inviterId, common.GetTimestamp())
		if err != nil {
			saveRebateRecord(record, ReferralRebateStatusFailed, "query monthly usage failed: "+err.Error())
			return
		}
		capQuota := int(monthlyCap.Mul(decimal.NewFromFloat(common.QuotaPerUnit)).Floor().IntPart())
		remain := capQuota - usedQuota
		if remain <= 0 {
			saveRebateRecord(record, ReferralRebateStatusSkipped, "monthly cap reached")
			return
		}
		rewardQuota := int(rewardMoney.Mul(decimal.NewFromFloat(common.QuotaPerUnit)).Floor().IntPart())
		if rewardQuota > remain {
			rewardQuota = remain
			rewardMoney = decimal.NewFromInt(int64(rewardQuota)).
				Div(decimal.NewFromFloat(common.QuotaPerUnit))
		}
	}

	rewardQuota := int(rewardMoney.Mul(decimal.NewFromFloat(common.QuotaPerUnit)).Floor().IntPart())
	if rewardQuota <= 0 {
		saveRebateRecord(record, ReferralRebateStatusSkipped, "reward quota rounds to zero")
		return
	}
	record.RewardQuota = rewardQuota

	// 发放：累加到邀请者 rebate_quota/rebate_history（佣金独立分账）
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&User{}).Where("id = ?", inviterId).
			Updates(map[string]any{
				"rebate_quota":   gorm.Expr("rebate_quota + ?", rewardQuota),
				"rebate_history": gorm.Expr("rebate_history + ?", rewardQuota),
			}).Error; err != nil {
			return err
		}
		record.Status = ReferralRebateStatusGranted
		record.Reason = ""
		return tx.Create(record).Error
	})
	if err != nil {
		// 唯一索引冲突说明并发下已被处理，视为成功
		if isDuplicateKeyError(err) {
			return
		}
		saveRebateRecord(record, ReferralRebateStatusFailed, err.Error())
		return
	}

	RecordLog(inviterId, LogTypeSystem, common.NewMessage(
		"推荐返佣："+logger.LogQuota(rewardQuota)+"（好友充值 "+strconv.FormatFloat(baseAmount, 'f', 2, 64)+
			" × "+percent.String()+"%）"))
}

// saveRebateRecord 写入非发放状态的记录（skipped / failed）。写失败只记系统日志。
func saveRebateRecord(record *ReferralRebate, status string, reason string) {
	record.Status = status
	record.Reason = truncateReason(reason)
	if err := DB.Create(record).Error; err != nil && !isDuplicateKeyError(err) {
		common.SysError("记录推荐返佣失败: " + err.Error())
	}
}

func truncateReason(reason string) string {
	const maxLen = 250
	if len(reason) <= maxLen {
		return reason
	}
	return reason[:maxLen]
}

// isDuplicateKeyError 判断是否唯一索引冲突（三种方言的报错文本都包含 duplicate/key）。
func isDuplicateKeyError(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "duplicate") ||
		strings.Contains(msg, "unique constraint") ||
		strings.Contains(msg, "unique violation")
}

// ErrReferralRebateNotFound 返佣记录不存在。
var ErrReferralRebateNotFound = errors.New("返佣记录不存在")

// ReferralRebateQuery 返佣记录查询条件。
type ReferralRebateQuery struct {
	Page      int
	PageSize  int
	Status    string
	Keyword   string
	InviterId int
	Start     int64
	End       int64
}

// ReferralRebateView 列表视图（带邀请者/受邀者用户名）。
type ReferralRebateView struct {
	ReferralRebate
	InviterName string  `json:"inviter_name"`
	InviteeName string  `json:"invitee_name"`
	RewardMoney float64 `json:"reward_money"`
}

// ReferralRebateSummary 汇总（全量，不受分页影响）。
type ReferralRebateSummary struct {
	TotalCount   int64   `json:"total_count"`
	GrantedCount int64   `json:"granted_count"`
	FailedCount  int64   `json:"failed_count"`
	SkippedCount int64   `json:"skipped_count"`
	GrantedQuota int64   `json:"granted_quota"`
	GrantedMoney float64 `json:"granted_money"`
}

// ListReferralRebates 分页查询返佣记录。
func ListReferralRebates(query ReferralRebateQuery) ([]ReferralRebateView, int64, error) {
	if query.Page < 1 {
		query.Page = 1
	}
	if query.PageSize <= 0 || query.PageSize > 200 {
		query.PageSize = 20
	}

	tx := DB.Table("referral_rebates AS r").
		Joins("LEFT JOIN users AS ui ON ui.id = r.inviter_id").
		Joins("LEFT JOIN users AS ue ON ue.id = r.invitee_id")

	if query.Status != "" {
		tx = tx.Where("r.status = ?", query.Status)
	}
	if query.InviterId > 0 {
		tx = tx.Where("r.inviter_id = ?", query.InviterId)
	}
	if query.Start > 0 {
		tx = tx.Where("r.create_time >= ?", query.Start)
	}
	if query.End > 0 {
		tx = tx.Where("r.create_time <= ?", query.End)
	}
	if keyword := strings.TrimSpace(query.Keyword); keyword != "" {
		like := "%" + keyword + "%"
		tx = tx.Where(
			"r.trade_no LIKE ? OR ui.username LIKE ? OR ue.username LIKE ?",
			like, like, like,
		)
	}

	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	rows := make([]ReferralRebateView, 0, query.PageSize)
	if err := tx.Select(
		"r.*, COALESCE(ui.username, '') AS inviter_name, COALESCE(ue.username, '') AS invitee_name",
	).Order("r.id desc").
		Limit(query.PageSize).
		Offset((query.Page - 1) * query.PageSize).
		Scan(&rows).Error; err != nil {
		return nil, 0, err
	}
	if common.QuotaPerUnit > 0 {
		for i := range rows {
			rows[i].RewardMoney = float64(rows[i].RewardQuota) / common.QuotaPerUnit
		}
	}
	return rows, total, nil
}

// SummarizeReferralRebates 返回返佣汇总。
func SummarizeReferralRebates() (ReferralRebateSummary, error) {
	var summary ReferralRebateSummary

	var rows []struct {
		Status string
		Count  int64
		Quota  int64
	}
	if err := DB.Model(&ReferralRebate{}).
		Select("status, COUNT(*) AS count, COALESCE(SUM(reward_quota), 0) AS quota").
		Group("status").
		Scan(&rows).Error; err != nil {
		return summary, err
	}

	for _, row := range rows {
		summary.TotalCount += row.Count
		switch row.Status {
		case ReferralRebateStatusGranted:
			summary.GrantedCount += row.Count
			summary.GrantedQuota += row.Quota
		case ReferralRebateStatusFailed:
			summary.FailedCount += row.Count
		case ReferralRebateStatusSkipped:
			summary.SkippedCount += row.Count
		}
	}
	if common.QuotaPerUnit > 0 {
		summary.GrantedMoney = float64(summary.GrantedQuota) / common.QuotaPerUnit
	}
	return summary, nil
}

// RetryReferralRebate 对 failed / skipped 记录重新计算并发放。
//
// 只处理未发放的记录；已 granted 直接返回错误。
// 重新计算会使用当前配置（比例、上限），并在成功后把记录更新为 granted。
func RetryReferralRebate(id int64) error {
	record := &ReferralRebate{}
	if err := DB.First(record, "id = ?", id).Error; err != nil {
		return ErrReferralRebateNotFound
	}
	if record.Status == ReferralRebateStatusGranted {
		return errors.New("该记录已发放，无需补发")
	}
	// 同一订单可能已有一条 granted（例如并发重试、或另一条记录先补发成功）。
	// 不拦住会造成二次加钱，且 rebate_history 也会重复累计。
	var grantedForOrder int64
	if err := DB.Model(&ReferralRebate{}).
		Where("source = ? AND trade_no = ? AND status = ?",
			record.Source, record.TradeNo, ReferralRebateStatusGranted).
		Count(&grantedForOrder).Error; err != nil {
		return err
	}
	if grantedForOrder > 0 {
		return errors.New("该订单已发放返佣，不能重复补发")
	}

	enabled, percent, maxPerOrder, monthlyCap := referralRebateConfig()
	if !enabled || percent.LessThanOrEqual(decimal.Zero) {
		return errors.New("推荐返佣未启用或比例无效")
	}
	if record.InviterId <= 0 {
		return errors.New("该记录没有有效邀请者")
	}

	base := decimal.NewFromFloat(record.BaseAmount)
	if base.LessThanOrEqual(decimal.Zero) {
		return errors.New("返佣基数无效")
	}

	rewardMoney := base.Mul(percent).Div(decimal.NewFromInt(100))
	if maxPerOrder.GreaterThan(decimal.Zero) && rewardMoney.GreaterThan(maxPerOrder) {
		rewardMoney = maxPerOrder
	}

	if monthlyCap.GreaterThan(decimal.Zero) {
		usedQuota, err := inviterRebateQuotaThisMonth(record.InviterId, common.GetTimestamp())
		if err != nil {
			return err
		}
		capQuota := int(monthlyCap.Mul(decimal.NewFromFloat(common.QuotaPerUnit)).Floor().IntPart())
		remain := capQuota - usedQuota
		if remain <= 0 {
			return errors.New("邀请者本月返佣额度已达上限")
		}
		rewardQuota := int(rewardMoney.Mul(decimal.NewFromFloat(common.QuotaPerUnit)).Floor().IntPart())
		if rewardQuota > remain {
			rewardQuota = remain
			rewardMoney = decimal.NewFromInt(int64(rewardQuota)).
				Div(decimal.NewFromFloat(common.QuotaPerUnit))
		}
	}

	rewardQuota := int(rewardMoney.Mul(decimal.NewFromFloat(common.QuotaPerUnit)).Floor().IntPart())
	if rewardQuota <= 0 {
		return errors.New("按当前配置计算出的返佣额度为 0")
	}

	return DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&User{}).Where("id = ?", record.InviterId).
			Updates(map[string]any{
				"rebate_quota":   gorm.Expr("rebate_quota + ?", rewardQuota),
				"rebate_history": gorm.Expr("rebate_history + ?", rewardQuota),
			}).Error; err != nil {
			return err
		}
		// 条件更新：并发下第二次补发时 RowsAffected=0，避免重复加钱
		updated := tx.Model(&ReferralRebate{}).
			Where("id = ? AND status <> ?", record.Id, ReferralRebateStatusGranted).
			Updates(map[string]any{
				"status":       ReferralRebateStatusGranted,
				"reward_quota": rewardQuota,
				"percent":      percent.InexactFloat64(),
				"reason":       "",
			})
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected == 0 {
			return errors.New("该记录已被其他请求补发")
		}
		return nil
	})
}
