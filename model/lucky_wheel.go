package model

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// 充值抽奖大转盘（spec recharge-lucky-wheel）
//
// LuckyWheelChance 抽奖券：充值里程碑 / 每周用量榜 / 后台发放，带有效期，抽奖只消耗券不动额度。
// LuckyWheelDraw 抽奖记录：谁在何时用哪张券抽中何奖品、到账多少额度。
// LuckyWheelMilestoneGrant 里程碑发券去重：每用户每档终身一次。
// LuckyWheelWeeklyGrant 周榜发券去重：每周每用户一次。

const (
	LuckyWheelChanceStatusAvailable = 0
	LuckyWheelChanceStatusUsed      = 1
	LuckyWheelChanceStatusExpired   = 2
)

type LuckyWheelChance struct {
	Id            int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId        int    `json:"user_id" gorm:"index;not null"`
	SourceTopupId int64  `json:"source_topup_id" gorm:"index;not null;default:0"`
	SourceKey     string `json:"source_key" gorm:"type:varchar(80);uniqueIndex;not null"`
	SourceType    string `json:"source_type" gorm:"type:varchar(24);not null;default:''"`
	GrantedAt     int64  `json:"granted_at" gorm:"not null"`
	ExpiresAt     int64  `json:"expires_at" gorm:"not null"`
	Status        int    `json:"status" gorm:"index;not null;default:0"`
}

func (LuckyWheelChance) TableName() string { return "lucky_wheel_chances" }

type LuckyWheelDraw struct {
	Id          int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId      int    `json:"user_id" gorm:"index;not null"`
	ChanceId    int    `json:"chance_id" gorm:"not null"`
	DrawnAt     int64  `json:"drawn_at" gorm:"index;not null"`
	PrizeId     string `json:"prize_id" gorm:"type:varchar(64);not null"`
	PrizeName   string `json:"prize_name" gorm:"type:varchar(128);not null;default:''"`
	QuotaAmount int64  `json:"quota_amount" gorm:"not null;default:0"`
	PrizeType   string `json:"prize_type" gorm:"type:varchar(16);not null;default:'quota'"`
	Content     string `json:"content" gorm:"type:text;not null"`
}

func (LuckyWheelDraw) TableName() string { return "lucky_wheel_draws" }

type LuckyWheelMilestoneGrant struct {
	Id          int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId      int    `json:"user_id" gorm:"uniqueIndex:idx_lw_milestone;not null"`
	MilestoneId string `json:"milestone_id" gorm:"type:varchar(64);uniqueIndex:idx_lw_milestone;not null"`
	GrantedAt   int64  `json:"granted_at" gorm:"not null"`
}

func (LuckyWheelMilestoneGrant) TableName() string { return "lucky_wheel_milestone_grants" }

type LuckyWheelWeeklyGrant struct {
	Id        int    `json:"id" gorm:"primaryKey;autoIncrement"`
	WeekKey   string `json:"week_key" gorm:"type:varchar(16);uniqueIndex:idx_lw_week;not null"`
	UserId    int    `json:"user_id" gorm:"uniqueIndex:idx_lw_week;not null"`
	GrantedAt int64  `json:"granted_at" gorm:"not null"`
}

func (LuckyWheelWeeklyGrant) TableName() string { return "lucky_wheel_weekly_grants" }

// LuckyWheelPrize 额度奖：名称 + 概率 + 库存 + 额度数值。
type LuckyWheelPrize struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Probability float64 `json:"probability"`
	Stock       int     `json:"stock"`
	Quota       int64   `json:"quota"`
	Type        string  `json:"type"`
	Content     string  `json:"content"`
	Order       int     `json:"order"`
}

// LuckyWheelMilestone 充值里程碑：累计充值满 threshold 元发 tickets 张券。
type LuckyWheelMilestone struct {
	ID        string  `json:"id"`
	Threshold float64 `json:"threshold"`
	Tickets   int     `json:"tickets"`
}

// LuckyWheelRankingTier 每周用量榜第 rank 名奖励 tickets 张券。
type LuckyWheelRankingTier struct {
	Rank    int `json:"rank"`
	Tickets int `json:"tickets"`
}

type LuckyWheelConfig struct {
	Enabled            bool                    `json:"enabled"`
	MoneyPerChance     float64                 `json:"money_per_chance"`
	ChanceValidityDays int                     `json:"chance_validity_days"`
	DailyDrawLimit     int                     `json:"daily_draw_limit"`
	Prizes             []LuckyWheelPrize       `json:"prizes"`
	Milestones         []LuckyWheelMilestone   `json:"milestones"`
	RankingEnabled     bool                    `json:"ranking_enabled"`
	RankingTiers       []LuckyWheelRankingTier `json:"ranking_tiers"`
}

func DefaultLuckyWheelConfig() LuckyWheelConfig {
	return LuckyWheelConfig{
		Enabled: false, MoneyPerChance: 10, ChanceValidityDays: 30, DailyDrawLimit: 0,
		Prizes: []LuckyWheelPrize{
			{ID: "p1", Name: "谢谢参与", Probability: 60, Stock: 0, Quota: 0, Order: 0},
			{ID: "p2", Name: "1 元额度", Probability: 30, Stock: 100, Quota: 500000, Order: 1},
			{ID: "p3", Name: "10 元额度", Probability: 10, Stock: 10, Quota: 5000000, Order: 2},
		},
		Milestones: []LuckyWheelMilestone{
			{ID: "m1", Threshold: 100, Tickets: 1},
			{ID: "m2", Threshold: 500, Tickets: 3},
			{ID: "m3", Threshold: 1000, Tickets: 10},
		},
		RankingEnabled: false,
		RankingTiers: []LuckyWheelRankingTier{
			{Rank: 1, Tickets: 3},
			{Rank: 2, Tickets: 2},
			{Rank: 3, Tickets: 1},
		},
	}
}

func AutoMigrateLuckyWheelTables() error {
	return DB.AutoMigrate(&LuckyWheelChance{}, &LuckyWheelDraw{},
		&LuckyWheelMilestoneGrant{}, &LuckyWheelWeeklyGrant{})
}

// GrantChances 发放抽奖券。sourceKey 唯一索引去重；sourceType 标记来源。
func GrantChances(userId int, sourceTopupId int64, times int, validityDays int, sourceType string) (int, error) {
	if times <= 0 {
		return 0, nil
	}
	now := time.Now().Unix()
	expiresAt := now + int64(validityDays)*86400
	granted := 0
	prefix := fmt.Sprintf("manual:%d:%d", userId, now)
	if sourceTopupId != 0 {
		prefix = fmt.Sprintf("topup:%d", sourceTopupId)
	} else if sourceType != "" {
		prefix = fmt.Sprintf("%s:%d:%d", sourceType, userId, now)
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		for i := 0; i < times; i++ {
			chance := LuckyWheelChance{
				UserId: userId, SourceTopupId: sourceTopupId,
				SourceKey: fmt.Sprintf("%s:%d", prefix, i), SourceType: sourceType,
				GrantedAt: now, ExpiresAt: expiresAt, Status: LuckyWheelChanceStatusAvailable,
			}
			if err := tx.Create(&chance).Error; err != nil {
				if sourceTopupId != 0 || sourceType != "" {
					continue
				}
				return err
			}
			granted++
		}
		return nil
	})
	return granted, err
}

// TotalRecharged 用户历史累计成功充值金额（元）。
func TotalRecharged(userId int) (float64, error) {
	var total float64
	err := DB.Model(&TopUp{}).Where("user_id = ? AND status = ?", userId, common.TopUpStatusSuccess).
		Select("COALESCE(SUM(money), 0)").Scan(&total).Error
	return total, err
}

// MilestoneGrantExists 判断用户某里程碑是否已发放。
func MilestoneGrantExists(userId int, milestoneId string) (bool, error) {
	var count int64
	err := DB.Model(&LuckyWheelMilestoneGrant{}).
		Where("user_id = ? AND milestone_id = ?", userId, milestoneId).Count(&count).Error
	return count > 0, err
}

// RecordMilestoneGrant 记录里程碑发放（去重由唯一索引保证）。
func RecordMilestoneGrant(userId int, milestoneId string) error {
	return DB.Create(&LuckyWheelMilestoneGrant{
		UserId: userId, MilestoneId: milestoneId, GrantedAt: time.Now().Unix(),
	}).Error
}

// WeeklyGrantExists 判断某周某用户是否已发放周榜奖励。
func WeeklyGrantExists(weekKey string, userId int) (bool, error) {
	var count int64
	err := DB.Model(&LuckyWheelWeeklyGrant{}).
		Where("week_key = ? AND user_id = ?", weekKey, userId).Count(&count).Error
	return count > 0, err
}

// RecordWeeklyGrant 记录周榜发券。
func RecordWeeklyGrant(weekKey string, userId int) error {
	return DB.Create(&LuckyWheelWeeklyGrant{
		WeekKey: weekKey, UserId: userId, GrantedAt: time.Now().Unix(),
	}).Error
}

// WeeklyQuotaTopUsers 统计某周（[start,end) Unix 秒）quota 消耗前 N 名用户。
func WeeklyQuotaTopUsers(start, end int64, limit int) ([]struct {
	UserID int
	Quota  int64
}, error) {
	type row struct {
		UserID int   `gorm:"column:user_id"`
		Quota  int64 `gorm:"column:quota"`
	}
	var rows []row
	err := LOG_DB.Model(&Log{}).
		Select("user_id, SUM(quota) AS quota").
		Where("type = ? AND created_at >= ? AND created_at < ?", LogTypeConsume, start, end).
		Group("user_id").Order("quota DESC").Limit(limit).Scan(&rows).Error
	out := make([]struct {
		UserID int
		Quota  int64
	}, len(rows))
	for i, r := range rows {
		out[i].UserID, out[i].Quota = r.UserID, r.Quota
	}
	return out, err
}

func ExpireStaleChances(userId int) error {
	return DB.Model(&LuckyWheelChance{}).
		Where("user_id = ? AND status = ? AND expires_at <= ?", userId, LuckyWheelChanceStatusAvailable, time.Now().Unix()).
		Update("status", LuckyWheelChanceStatusExpired).Error
}

func CountAvailableChances(userId int) (int64, error) {
	if err := ExpireStaleChances(userId); err != nil {
		return 0, err
	}
	var count int64
	err := DB.Model(&LuckyWheelChance{}).
		Where("user_id = ? AND status = ? AND expires_at > ?", userId, LuckyWheelChanceStatusAvailable, time.Now().Unix()).
		Count(&count).Error
	return count, err
}

// AdjustUserChances 管理端调整用户可用抽奖次数。
// mode: add（增加 value 次）/ subtract（减少 value 次）/ override（设为 value 次）。
// 返回调整后可用的次数。
func AdjustUserChances(userId int, mode string, value int) (int64, error) {
	if err := ExpireStaleChances(userId); err != nil {
		return 0, err
	}
	if value < 0 {
		value = 0
	}
	switch mode {
	case "add":
		if value > 0 {
			if _, err := GrantChances(userId, 0, value, 365, "manual"); err != nil {
				return 0, err
			}
		}
	case "subtract":
		if err := removeAvailableChances(userId, value); err != nil {
			return 0, err
		}
	case "override":
		current, err := CountAvailableChances(userId)
		if err != nil {
			return 0, err
		}
		if int64(value) > current {
			if _, err := GrantChances(userId, 0, int(int64(value)-current), 365, "manual"); err != nil {
				return 0, err
			}
		} else if int64(value) < current {
			if err := removeAvailableChances(userId, int(current)-value); err != nil {
				return 0, err
			}
		}
	default:
		return 0, fmt.Errorf("invalid mode: %s", mode)
	}
	return CountAvailableChances(userId)
}

// removeAvailableChances 从可用抽奖券中按最近发放优先删除 n 张（标记为已用，保留审计痕迹）。
func removeAvailableChances(userId int, n int) error {
	if n <= 0 {
		return nil
	}
	var ids []int64
	if err := DB.Model(&LuckyWheelChance{}).
		Where("user_id = ? AND status = ? AND expires_at > ?", userId, LuckyWheelChanceStatusAvailable, time.Now().Unix()).
		Order("id desc").Limit(n).Pluck("id", &ids).Error; err != nil {
		return err
	}
	if len(ids) == 0 {
		return nil
	}
	return DB.Model(&LuckyWheelChance{}).Where("id IN ?", ids).
		Update("status", LuckyWheelChanceStatusUsed).Error
}

func CountDrawsToday(userId int) (int64, error) {
	now := time.Now()
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Unix()
	var count int64
	err := DB.Model(&LuckyWheelDraw{}).Where("user_id = ? AND drawn_at >= ?", userId, start).Count(&count).Error
	return count, err
}

func ListMyDraws(userId int, page, size int) ([]LuckyWheelDraw, int64, error) {
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 50 {
		size = 20
	}
	var total int64
	if err := DB.Model(&LuckyWheelDraw{}).Where("user_id = ?", userId).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []LuckyWheelDraw
	err := DB.Where("user_id = ?", userId).Order("drawn_at DESC").
		Offset((page - 1) * size).Limit(size).Find(&rows).Error
	return rows, total, err
}

func ListAllDraws(userId int, page, size int) ([]LuckyWheelDraw, int64, error) {
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 100 {
		size = 20
	}
	base := DB.Model(&LuckyWheelDraw{})
	if userId > 0 {
		base = base.Where("user_id = ?", userId)
	}
	var total int64
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	q := DB.Model(&LuckyWheelDraw{})
	if userId > 0 {
		q = q.Where("user_id = ?", userId)
	}
	var rows []LuckyWheelDraw
	err := q.Order("drawn_at DESC").Offset((page - 1) * size).Limit(size).Find(&rows).Error
	return rows, total, err
}

// GrantLuckyChancesForTopUp 充值成功回调：里程碑自动发券（每档一次）。
func GrantLuckyChancesForTopUp(userId int, topUpId int64, money float64) {
	_ = topUpId
	_ = money
	cfg := GetLuckyWheelConfigFromOption()
	if !cfg.Enabled || len(cfg.Milestones) == 0 {
		return
	}
	total, err := TotalRecharged(userId)
	if err != nil {
		common.SysError(fmt.Sprintf("lucky wheel total recharged failed: user=%d err=%v", userId, err))
		return
	}
	for _, m := range cfg.Milestones {
		if total < m.Threshold || m.Tickets <= 0 {
			continue
		}
		exists, err := MilestoneGrantExists(userId, m.ID)
		if err != nil || exists {
			continue
		}
		if err := RecordMilestoneGrant(userId, m.ID); err != nil {
			continue
		}
		if _, err := GrantChances(userId, 0, m.Tickets, cfg.ChanceValidityDays, "milestone"); err != nil {
			common.SysError(fmt.Sprintf("lucky wheel milestone grant failed: user=%d m=%s err=%v", userId, m.ID, err))
		}
	}
}

// GetLuckyWheelConfigFromOption 从 OptionMap 读配置（供 model 层使用，避免依赖 service）。
func GetLuckyWheelConfigFromOption() LuckyWheelConfig {
	common.OptionMapRWMutex.RLock()
	raw := strings.TrimSpace(common.OptionMap["LuckyWheelConfig"])
	common.OptionMapRWMutex.RUnlock()
	cfg := DefaultLuckyWheelConfig()
	if raw == "" {
		return cfg
	}
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return DefaultLuckyWheelConfig()
	}
	return cfg
}

// LuckyWheelStats 管理页统计。
type LuckyWheelStats struct {
	TotalDraws   int64            `json:"total_draws"`
	TotalTickets int64            `json:"total_tickets_granted"`
	PrizeCounts  map[string]int64 `json:"prize_counts"`
	RecentDraws  []LuckyWheelDraw `json:"recent_draws"`
}

// GetLuckyWheelStats 汇总抽奖次数、发券总数、各奖品中奖次数与最近记录。
func GetLuckyWheelStats() (LuckyWheelStats, error) {
	st := LuckyWheelStats{PrizeCounts: map[string]int64{}}
	if err := DB.Model(&LuckyWheelDraw{}).Count(&st.TotalDraws).Error; err != nil {
		return st, err
	}
	if err := DB.Model(&LuckyWheelChance{}).Count(&st.TotalTickets).Error; err != nil {
		return st, err
	}
	type pc struct {
		PrizeId string `gorm:"column:prize_id"`
		CNT     int64  `gorm:"column:cnt"`
	}
	var rows []pc
	if err := DB.Model(&LuckyWheelDraw{}).Select("prize_id, COUNT(*) AS cnt").
		Group("prize_id").Scan(&rows).Error; err != nil {
		return st, err
	}
	for _, r := range rows {
		st.PrizeCounts[r.PrizeId] = r.CNT
	}
	st.RecentDraws, _, _ = ListAllDraws(0, 1, 20)
	return st, nil
}
