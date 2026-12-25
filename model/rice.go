package model

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// RiceBalance Rice「大白饭」额度（每用户一行）。
//   - 每日额度：DailyUsedTokens 在当天累计，跨天由每日任务清零；
//     DailyDate 记录当前额度所属日期（上海时区 YYYYMMDD）。
//   - 永久额度：PermanentTokens 为剩余可用（邀请获得、不清零），
//     PermanentUsedTokens 为累计已用（仅用于统计）。
type RiceBalance struct {
	ID     int64 `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId int64 `json:"user_id" gorm:"uniqueIndex"`

	DailyDate            int   `json:"daily_date" gorm:"index"` // 当前每日额度所属日期 YYYYMMDD
	DailyLimitTokens     int64 `json:"daily_limit_tokens"`      // 当日发放额度（token）
	DailyUsedTokens      int64 `json:"daily_used_tokens"`       // 当日额度已用（token）
	DailyTotalUsedTokens int64 `json:"daily_total_used_tokens"` // 当日 Rice 总消耗（每日+永久），用于全站日上限

	PermanentTokens     int64 `json:"permanent_tokens"`      // 永久额度剩余
	PermanentUsedTokens int64 `json:"permanent_used_tokens"` // 永久额度累计已用
	InviteRewardTokens  int64 `json:"invite_reward_tokens"`  // 邀请奖励累计实际发放

	UpdatedAt int64 `json:"updated_at"`
}

func (RiceBalance) TableName() string { return "rice_balances" }

func InitRiceTable() error {
	if err := DB.AutoMigrate(&RiceBalance{}); err != nil {
		return err
	}
	return DB.AutoMigrate(&RiceModelLimit{}, &RiceDailyAdmission{})
}

// riceToday 返回上海时区的当日 YYYYMMDD 与当日零点时间戳。
func riceToday() (int, int64) {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.Local
	}
	now := time.Now().In(loc)
	date := now.Year()*10000 + int(now.Month())*100 + now.Day()
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc).Unix()
	return date, midnight
}

// riceTokensFromE 把「亿」换算成 token 数。
func riceTokensFromE(e float64) int64 {
	if e <= 0 {
		return 0
	}
	return int64(e * 1e8)
}

// RiceTokensFromE 对外暴露「亿」到 token 的换算，供统计接口展示当前规则。
func RiceTokensFromE(e float64) int64 { return riceTokensFromE(e) }

// RiceDailyLimitTokens 返回配置的每人每日额度（token）。
// DailyMaxE 是上限：DailyBaseE 超过上限时按上限发放；上限小于等于 0 时忽略。
func RiceDailyLimitTokens() int64 {
	settings := operation_setting.GetRiceSetting()
	limit := riceTokensFromE(settings.DailyBaseE)
	if maxTokens := riceTokensFromE(settings.DailyMaxE); maxTokens > 0 && maxTokens < limit {
		limit = maxTokens
	}
	return limit
}

// GetRiceBalance 读取某用户的 Rice 额度；若当天未发放则按配置发放当日额度。
// 返回的值已按「每日额度」当天规则结算（跨天会重置每日部分）。
func GetRiceBalance(userId int64) (*RiceBalance, error) {
	if !operation_setting.IsRiceEnabled() {
		return GetRiceBalanceReadOnly(userId)
	}
	var balance *RiceBalance
	err := DB.Transaction(func(tx *gorm.DB) error {
		var err error
		balance, err = loadRiceBalanceForUpdate(tx, userId)
		if err != nil {
			return err
		}
		if ensureDailyGrant(balance) {
			return saveRiceBalance(tx, balance)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return balance, nil
}

// GetRiceBalanceReadOnly 读取某用户的 Rice 额度，但**不发放、不写库**。
// 统计接口必须用它，否则用户只是打开页面就会创建额度行，进而改变全站统计。
// 若当天尚未发放，则按配置在内存里返回当天的额度与 0 已用。
func GetRiceBalanceReadOnly(userId int64) (*RiceBalance, error) {
	var rb RiceBalance
	err := DB.Where("user_id = ?", userId).First(&rb).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	date, _ := riceToday()
	limit := int64(0)
	if operation_setting.IsRiceEnabled() {
		limit = RiceDailyLimitTokens()
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return &RiceBalance{UserId: userId, DailyDate: date, DailyLimitTokens: limit}, nil
	}
	if rb.DailyDate != date {
		rb.DailyDate = date
		rb.DailyLimitTokens = limit
		rb.DailyUsedTokens = 0
	} else if operation_setting.IsRiceEnabled() {
		// 管理员改过每日额度后，页面立即按新规则展示（余额会在下次计费时落库）。
		rb.DailyLimitTokens = limit
	}
	return &rb, nil
}

// ensureDailyGrant applies the daily grant to a locked balance.
func ensureDailyGrant(rb *RiceBalance) bool {
	date, _ := riceToday()
	return ensureRiceGrantForDate(rb, date)
}

func ensureRiceGrantForDate(rb *RiceBalance, date int) bool {
	if !operation_setting.IsRiceEnabled() {
		return false
	}
	dailyLimit := RiceDailyLimitTokens()
	changed := false
	if rb.DailyDate != date {
		rb.DailyDate = date
		rb.DailyLimitTokens = dailyLimit
		rb.DailyUsedTokens = 0
		rb.DailyTotalUsedTokens = 0
		changed = true
	} else if rb.DailyLimitTokens != dailyLimit {
		// 当日配置变更即时生效：不清空已用，只调整额度。
		rb.DailyLimitTokens = dailyLimit
		changed = true
	}
	return changed
}

func loadRiceBalanceForUpdate(tx *gorm.DB, userId int64) (*RiceBalance, error) {
	// Ensure the unique row exists before trying to lock it, including when
	// this is the user's first request on either gateway.
	if err := tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "user_id"}},
		DoNothing: true,
	}).Create(&RiceBalance{UserId: userId, UpdatedAt: common.GetTimestamp()}).Error; err != nil {
		return nil, err
	}
	var balance RiceBalance
	err := lockForUpdate(tx).Where("user_id = ?", userId).First(&balance).Error
	return &balance, err
}

func saveRiceBalance(tx *gorm.DB, rb *RiceBalance) error {
	rb.UpdatedAt = common.GetTimestamp()
	return tx.Save(rb).Error
}

// GrantRiceInviteReward 给邀请人累加永久额度（每邀请一人）。幂等由调用方按 invitee 保证。
func riceBalanceInviteRewardUpsertClause(delta int64, updatedAt int64) clause.OnConflict {
	return clause.OnConflict{
		Columns: []clause.Column{{Name: "user_id"}},
		DoUpdates: clause.Assignments(map[string]any{
			"permanent_tokens":     gorm.Expr("rice_balances.permanent_tokens + ?", delta),
			"invite_reward_tokens": gorm.Expr("rice_balances.invite_reward_tokens + ?", delta),
			"updated_at":           updatedAt,
		}),
	}
}

func GrantRiceInviteReward(inviterId int64) error {
	if !operation_setting.IsRiceEnabled() || inviterId <= 0 {
		return nil
	}
	reward := riceTokensFromE(operation_setting.GetRiceSetting().InviteRewardE)
	if reward <= 0 {
		return nil
	}
	now := common.GetTimestamp()
	return DB.Clauses(riceBalanceInviteRewardUpsertClause(reward, now)).Create(&RiceBalance{
		UserId:             inviterId,
		PermanentTokens:    reward,
		InviteRewardTokens: reward,
		UpdatedAt:          common.GetTimestamp(),
	}).Error
}

// ReconcileRiceInviteRewards 按真实邀请关系补齐邀请永久额度（幂等）：
// expected = 邀请人数 × 当前每人奖励；只补 invite_reward_tokens 的差额，
// 不会重复发放，也能覆盖历史上其它注册路径漏发的邀请。
func ReconcileRiceInviteRewards() (int, error) {
	if !operation_setting.IsRiceEnabled() {
		return 0, nil
	}
	reward := riceTokensFromE(operation_setting.GetRiceSetting().InviteRewardE)
	if reward <= 0 {
		return 0, nil
	}
	fixed := 0
	// 用事务 + 邀请人行锁串行化：多个实例同时启动时，第二个会看到已补齐的
	// invite_reward_tokens 而跳过，避免重复发放。
	err := DB.Transaction(func(tx *gorm.DB) error {
		lockSQL := "SELECT inviter_id FROM users WHERE inviter_id > 0 FOR UPDATE"
		if tx.Dialector.Name() == "sqlite" {
			lockSQL = "SELECT inviter_id FROM users WHERE inviter_id > 0"
		}
		var lockedIds []int64
		if err := tx.Raw(lockSQL).Scan(&lockedIds).Error; err != nil {
			return err
		}

		type inviteCount struct {
			InviterId int64
			Count     int64
		}
		var rows []inviteCount
		if err := tx.Model(&User{}).
			Select("inviter_id, COUNT(*) AS count").
			Where("inviter_id > 0").
			Group("inviter_id").
			Scan(&rows).Error; err != nil {
			return err
		}
		for _, row := range rows {
			expected := row.Count * reward
			actual := int64(0)
			var rb RiceBalance
			if err := tx.Where("user_id = ?", row.InviterId).First(&rb).Error; err == nil {
				actual = rb.InviteRewardTokens
			}
			gap := expected - actual
			if gap <= 0 {
				continue
			}
			now := common.GetTimestamp()
			if err := tx.Clauses(riceBalanceInviteRewardUpsertClause(gap, now)).Create(&RiceBalance{
				UserId:             row.InviterId,
				PermanentTokens:    gap,
				InviteRewardTokens: gap,
				UpdatedAt:          common.GetTimestamp(),
			}).Error; err != nil {
				return err
			}
			fixed++
		}
		return nil
	})
	if err != nil {
		return fixed, err
	}
	return fixed, nil
}

// StartRiceInviteReconcileTask 启动即补一次，之后每小时校对；覆盖历史漏发。
func StartRiceInviteReconcileTask() {
	go func() {
		run := func() {
			n, err := ReconcileRiceInviteRewards()
			if err != nil {
				common.SysError("rice: reconcile invite rewards failed: " + err.Error())
				return
			}
			if n > 0 {
				common.SysLog(fmt.Sprintf("rice: reconciled invite rewards for %d inviters", n))
			}
		}
		run()
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			run()
		}
	}()
}

// RiceGlobalStats 全站 Rice 额度汇总。
type RiceGlobalStats struct {
	UsedTokens      int64 `json:"used_tokens"`
	RemainingTokens int64 `json:"remaining_tokens"`
	TotalTokens     int64 `json:"total_tokens"`
}

// GetRiceGlobalStats 返回「当天」全站 Rice 额度汇总。
// 永久额度是每个用户的独立余额，不属于每日池，单独在个人页展示，不混入这里。
func GetRiceGlobalStats() (RiceGlobalStats, error) {
	var res RiceGlobalStats
	date, _ := riceToday()
	type agg struct {
		DailyTotalUsed int64
		DailyLimit     int64
	}
	var a agg
	err := DB.Model(&RiceBalance{}).
		Where("daily_date = ?", date).
		Select("COALESCE(SUM(daily_total_used_tokens),0) AS daily_total_used, COALESCE(SUM(daily_limit_tokens),0) AS daily_limit").
		Scan(&a).Error
	if err != nil {
		return res, err
	}
	used := a.DailyTotalUsed
	// 全站上限是「当天总用量」上限；配置为 0 时退化为按所有用户的日额度合计展示。
	total := a.DailyLimit
	if capTokens := RiceSiteCapTokens(); capTokens > 0 {
		total = capTokens
	}
	if used > total {
		used = total
	}
	res.UsedTokens = used
	res.RemainingTokens = total - used
	res.TotalTokens = total
	return res, nil
}

// RiceLeaderboardItem 蹬神榜条目（不含邮箱等隐私字段）。
type RiceLeaderboardItem struct {
	Rank       int    `json:"rank"`
	Name       string `json:"name"`
	UsedTokens int64  `json:"used_tokens"`
	IsMe       bool   `json:"is_me"`
}

// RiceLeaderboard 今日大米饭消耗榜：Top N + 当前用户自己的排名。
type RiceLeaderboard struct {
	Items []RiceLeaderboardItem `json:"items"`
	Me    *RiceLeaderboardItem  `json:"me"`
}

// GetRiceDailyLeaderboard 返回当天 Rice 总消耗（每日 + 永久）最高的用户。
func GetRiceDailyLeaderboard(currentUserId int64, limit int) (*RiceLeaderboard, error) {
	date, _ := riceToday()
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	type row struct {
		UserId      int64
		Username    string
		DisplayName string
		UsedTokens  int64
	}
	var rows []row
	err := DB.Table("rice_balances AS rb").
		Joins("JOIN users u ON u.id = rb.user_id").
		Where("rb.daily_date = ? AND rb.daily_total_used_tokens > 0", date).
		Select("rb.user_id, u.username, u.display_name, rb.daily_total_used_tokens AS used_tokens").
		Order("rb.daily_total_used_tokens DESC, rb.user_id ASC").
		Limit(limit).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	itemName := func(r row) string {
		if name := strings.TrimSpace(r.DisplayName); name != "" {
			return name
		}
		if name := strings.TrimSpace(r.Username); name != "" {
			return name
		}
		return fmt.Sprintf("User #%d", r.UserId)
	}
	res := &RiceLeaderboard{Items: make([]RiceLeaderboardItem, 0, len(rows))}
	meListed := false
	for index, r := range rows {
		item := RiceLeaderboardItem{
			Rank:       index + 1,
			Name:       itemName(r),
			UsedTokens: r.UsedTokens,
			IsMe:       r.UserId == currentUserId,
		}
		if item.IsMe {
			meListed = true
			me := item
			res.Me = &me
		}
		res.Items = append(res.Items, item)
	}
	if currentUserId > 0 && !meListed {
		var mine struct {
			Username    string
			DisplayName string
			UsedTokens  int64
		}
		err = DB.Table("rice_balances AS rb").
			Joins("JOIN users u ON u.id = rb.user_id").
			Where("rb.user_id = ? AND rb.daily_date = ? AND rb.daily_total_used_tokens > 0", currentUserId, date).
			Select("u.username, u.display_name, rb.daily_total_used_tokens AS used_tokens").
			Take(&mine).Error
		if err == nil {
			var higher int64
			if err = DB.Model(&RiceBalance{}).
				Where("daily_date = ? AND daily_total_used_tokens > ?", date, mine.UsedTokens).
				Count(&higher).Error; err != nil {
				return nil, err
			}
			res.Me = &RiceLeaderboardItem{
				Rank:       int(higher) + 1,
				Name:       itemName(row{UserId: currentUserId, Username: mine.Username, DisplayName: mine.DisplayName}),
				UsedTokens: mine.UsedTokens,
				IsMe:       true,
			}
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}
	return res, nil
}

// RiceSiteCapTokens 返回全站当天总用量上限（token）；0 表示不限制。
func RiceSiteCapTokens() int64 {
	return riceTokensFromE(operation_setting.GetRiceSetting().SiteTotalCapE)
}

// ResetRiceDailyQuota 每日任务：把所有用户跨天的每日额度清零并重发。
func ResetRiceDailyQuota() error {
	if !operation_setting.IsRiceEnabled() {
		return nil
	}
	date, _ := riceToday()
	// 每日重置对已有额度行的用户重新发放；新用户由 ensureDailyGrant 按封顶规则发放。
	dailyLimit := RiceDailyLimitTokens()
	err := DB.Model(&RiceBalance{}).
		Where("daily_date <> ?", date).
		Updates(map[string]interface{}{
			"daily_date":              date,
			"daily_limit_tokens":      dailyLimit,
			"daily_used_tokens":       0,
			"daily_total_used_tokens": 0,
			"updated_at":              common.GetTimestamp(),
		}).Error
	return err
}

// RiceInviteSummary 邀请汇总（仅数量与额度，不含具体用户信息）。
type RiceInviteSummary struct {
	Count             int64 `json:"count"`
	TodayJoined       int64 `json:"today_joined"`
	RecentJoined      int64 `json:"recent_joined"` // 最近 7 天新增
	TotalRewardTokens int64 `json:"total_reward_tokens"`
}

// GetRiceInviteSummary 统计某邀请人的邀请人数、今日新增、累计获得额度。
func GetRiceInviteSummary(inviterId int64) (RiceInviteSummary, error) {
	var res RiceInviteSummary
	if err := DB.Model(&User{}).Where("inviter_id = ?", inviterId).Count(&res.Count).Error; err != nil {
		return res, err
	}
	_, midnight := riceToday()
	if err := DB.Model(&User{}).Where("inviter_id = ? AND created_at >= ?", inviterId, midnight).Count(&res.TodayJoined).Error; err != nil {
		return res, err
	}
	weekAgo := common.GetTimestamp() - 7*86400
	if err := DB.Model(&User{}).Where("inviter_id = ? AND created_at >= ?", inviterId, weekAgo).Count(&res.RecentJoined).Error; err != nil {
		return res, err
	}
	// 已发放奖励按真实邀请记录 × 当前奖励规则计算。
	// 这样即使邀请是管理员创建/历史流程产生，也能正确显示用户应得的永久奖励。
	reward := riceTokensFromE(operation_setting.GetRiceSetting().InviteRewardE)
	res.TotalRewardTokens = res.Count * reward
	return res, nil
}

// StartRiceDailyResetTask 启动每日额度重置任务：
// 每小时检查一次，跨天则把上一日未重置的每日额度清零并重发当日额度。
func StartRiceDailyResetTask() {
	go func() {
		// 启动即先跑一次，避免重启后当天额度未发放。
		if err := ResetRiceDailyQuota(); err != nil {
			common.SysError("rice: daily reset failed: " + err.Error())
		}
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			if err := ResetRiceDailyQuota(); err != nil {
				common.SysError("rice: daily reset failed: " + err.Error())
			}
		}
	}()
}

// ErrInsufficientRiceQuota Rice 额度不足。
var ErrInsufficientRiceQuota = errors.New("rice quota insufficient")

// RiceAvailableTokens 当前用户可用于本次调用的 Rice 额度总量（今日剩余 + 永久剩余）。
func RiceAvailableTokens(rb *RiceBalance) int64 {
	dailyRemaining := rb.DailyLimitTokens - rb.DailyUsedTokens
	if dailyRemaining < 0 {
		dailyRemaining = 0
	}
	return dailyRemaining + min(math.MaxInt64-dailyRemaining, max(0, rb.PermanentTokens))
}

func (r *RiceReservation) adjustBalance(tx *gorm.DB, rb *RiceBalance, delta int64) error {
	if delta > 0 {
		// 补扣：优先今日剩余，再永久
		dailyRemaining := rb.DailyLimitTokens - rb.DailyUsedTokens
		if dailyRemaining < 0 {
			dailyRemaining = 0
		}
		fromDaily := delta
		if fromDaily > dailyRemaining {
			fromDaily = dailyRemaining
		}
		fromPermanent := delta - fromDaily
		rb.DailyUsedTokens += fromDaily
		if fromPermanent > 0 {
			// 允许永久额度不足时扣到 0（不产生负值）
			if fromPermanent > rb.PermanentTokens {
				fromPermanent = rb.PermanentTokens
			}
			if rb.PermanentUsedTokens > math.MaxInt64-fromPermanent {
				return ErrInsufficientRiceQuota
			}
			rb.PermanentTokens -= fromPermanent
			rb.PermanentUsedTokens += fromPermanent
			r.permanent += fromPermanent
		}
		if rb.DailyTotalUsedTokens > math.MaxInt64-delta {
			return ErrInsufficientRiceQuota
		}
		rb.DailyTotalUsedTokens += delta
	} else {
		// Undo this request's last debits first. Never exchange another
		// request's daily allowance for permanent credit.
		refund := -delta
		backPerm := min(refund, r.permanent, rb.PermanentUsedTokens)
		backDaily := min(refund-min(refund, r.permanent), rb.DailyUsedTokens)
		rb.DailyUsedTokens -= backDaily
		if backPerm > 0 {
			if rb.PermanentTokens > math.MaxInt64-backPerm {
				return ErrInsufficientRiceQuota
			}
			rb.PermanentTokens += backPerm
			rb.PermanentUsedTokens -= backPerm
			r.permanent -= backPerm
			if rb.PermanentUsedTokens < 0 {
				rb.PermanentUsedTokens = 0
			}
		}
		rb.DailyTotalUsedTokens -= refund
		if rb.DailyTotalUsedTokens < 0 {
			rb.DailyTotalUsedTokens = 0
		}
	}
	return saveRiceBalance(tx, rb)
}
