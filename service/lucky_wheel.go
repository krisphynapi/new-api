package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/bytedance/gopkg/util/gopool"
	"gorm.io/gorm"
)

// 充值抽奖大转盘服务层（spec recharge-lucky-wheel）

const LuckyWheelOptionKey = "LuckyWheelConfig"

var luckyWheelMu sync.Mutex

var (
	ErrLuckyWheelDisabled = errors.New("抽奖活动未启用")
	ErrNoChance           = errors.New("抽奖券不足")
	ErrDailyLimit         = errors.New("今日抽奖次数已达上限")
	ErrBadProbability     = errors.New("奖品概率之和必须等于 100")
	ErrBadConfig          = errors.New("抽奖配置无效")
)

func GetLuckyWheelConfig() model.LuckyWheelConfig {
	common.OptionMapRWMutex.RLock()
	raw := strings.TrimSpace(common.OptionMap[LuckyWheelOptionKey])
	common.OptionMapRWMutex.RUnlock()
	cfg := model.DefaultLuckyWheelConfig()
	if raw == "" {
		return cfg
	}
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return model.DefaultLuckyWheelConfig()
	}
	return cfg
}

func validateLuckyWheelConfig(cfg model.LuckyWheelConfig) error {
	if len(cfg.Prizes) == 0 {
		return ErrBadConfig
	}
	if cfg.MoneyPerChance <= 0 || cfg.ChanceValidityDays <= 0 || cfg.DailyDrawLimit < 0 {
		return ErrBadConfig
	}
	sum := 0.0
	seen := map[string]bool{}
	for _, p := range cfg.Prizes {
		if strings.TrimSpace(p.ID) == "" {
			return ErrBadConfig
		}
		if seen[p.ID] { return ErrBadConfig }
		seen[p.ID] = true
		if p.Probability < 0 || p.Stock < 0 || p.Quota < 0 { return ErrBadConfig }
		if p.Type == "content" && strings.TrimSpace(p.Content) == "" { return ErrBadConfig }
		sum += p.Probability
	}
	if diff := sum - 100; diff < -0.0001 || diff > 0.0001 {
		return ErrBadProbability
	}
	for _, tier := range cfg.RankingTiers {
		if tier.Rank <= 0 || tier.Tickets <= 0 { return ErrBadConfig }
	}
	seenM := map[string]bool{}
	for _, m := range cfg.Milestones {
		if strings.TrimSpace(m.ID) == "" || m.Threshold <= 0 || m.Tickets <= 0 || seenM[m.ID] {
			return ErrBadConfig
		}
		seenM[m.ID] = true
	}
	return nil
}

func SaveLuckyWheelConfig(cfg model.LuckyWheelConfig) error {
	if err := validateLuckyWheelConfig(cfg); err != nil { return err }
	b, err := json.Marshal(cfg)
	if err != nil { return err }
	return model.UpdateOption(LuckyWheelOptionKey, string(b))
}

// OnTopUpSuccess 兼容旧调用点：里程碑发券由 model.GrantLuckyChancesForTopUp 处理。
func OnTopUpSuccess(userId int, topUpId int64, money float64) (int, error) {
	return 0, nil
}

// AdminGrantChances 后台手动发/扣券。
func AdminGrantChances(userId int, delta int) error {
	if userId <= 0 || delta == 0 { return ErrBadConfig }
	if delta > 0 {
		cfg := GetLuckyWheelConfig()
		_, err := model.GrantChances(userId, 0, delta, cfg.ChanceValidityDays, "admin")
		return err
	}
	n := -delta
	return model.DB.Transaction(func(tx *gorm.DB) error {
		var chances []model.LuckyWheelChance
		if err := tx.Where("user_id = ? AND status = ? AND expires_at > ?", userId,
			model.LuckyWheelChanceStatusAvailable, time.Now().Unix()).Order("id ASC").Limit(n).Find(&chances).Error; err != nil {
			return err
		}
		if len(chances) < n { return ErrNoChance }
		for _, ch := range chances {
			if err := tx.Model(&model.LuckyWheelChance{}).Where("id = ?", ch.Id).Update("status", model.LuckyWheelChanceStatusUsed).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// GetMilestoneView 用户里程碑进度（累计充值、各档状态）。
func GetMilestoneView(userId int) (map[string]any, error) {
	cfg := GetLuckyWheelConfig()
	total, err := model.TotalRecharged(userId)
	if err != nil { return nil, err }
	items := make([]map[string]any, 0, len(cfg.Milestones))
	for _, m := range cfg.Milestones {
		reached := total >= m.Threshold
		var granted bool
		if reached {
			granted, _ = model.MilestoneGrantExists(userId, m.ID)
		}
		items = append(items, map[string]any{
			"id": m.ID, "threshold": m.Threshold, "tickets": m.Tickets,
			"reached": reached, "granted": granted,
		})
	}
	return map[string]any{
		"enabled": cfg.Enabled, "total_recharged": total, "milestones": items,
	}, nil
}

type LuckyWheelDrawResult struct {
	PrizeId    string `json:"prize_id"`
	PrizeName  string `json:"prize_name"`
	PrizeType  string `json:"prize_type"`
	Quota      int64  `json:"quota"`
	Content    string `json:"content"`
	Angle      int    `json:"angle"`
	Available  int64  `json:"available_chances"`
	DrawnToday int64  `json:"drawn_today"`
}

func pickPrize(prizes []model.LuckyWheelPrize, r float64) *model.LuckyWheelPrize {
	eligible := make([]model.LuckyWheelPrize, 0, len(prizes))
	for _, p := range prizes {
		// 谢谢参与（无额度、无内容）不受库存限制；有实际奖励的奖品库存耗尽则排除。
		hasReward := p.Quota > 0 || strings.TrimSpace(p.Content) != ""
		if hasReward && p.Stock <= 0 { continue }
		eligible = append(eligible, p)
	}
	if len(eligible) == 0 { return nil }
	total := 0.0
	for _, p := range eligible { total += p.Probability }
	if total <= 0 { return nil }
	x := r * total
	cum := 0.0
	for _, p := range eligible {
		cum += p.Probability
		if x < cum { return &p }
	}
	return &eligible[len(eligible)-1]
}

// Draw 只消耗券；中奖额度直接到账并留记录；失败整体回滚。
func Draw(userId int) (*LuckyWheelDrawResult, error) {
	luckyWheelMu.Lock()
	defer luckyWheelMu.Unlock()

	cfg := GetLuckyWheelConfig()
	if !cfg.Enabled { return nil, ErrLuckyWheelDisabled }
	if err := validateLuckyWheelConfig(cfg); err != nil { return nil, err }

	available, err := model.CountAvailableChances(userId)
	if err != nil { return nil, err }
	if available <= 0 { return nil, ErrNoChance }
	today, err := model.CountDrawsToday(userId)
	if err != nil { return nil, err }
	if cfg.DailyDrawLimit > 0 && today >= int64(cfg.DailyDrawLimit) { return nil, ErrDailyLimit }

	var chance model.LuckyWheelChance
	var prize *model.LuckyWheelPrize
	var angle int
	var ptype string
	var content string
	now := time.Now().Unix()

	err = model.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("user_id = ? AND status = ? AND expires_at > ?", userId,
			model.LuckyWheelChanceStatusAvailable, now).Order("id ASC").First(&chance).Error; err != nil {
			return ErrNoChance
		}
		res := tx.Model(&model.LuckyWheelChance{}).Where("id = ? AND status = ?", chance.Id,
			model.LuckyWheelChanceStatusAvailable).Update("status", model.LuckyWheelChanceStatusUsed)
		if res.Error != nil || res.RowsAffected != 1 { return ErrNoChance }

		prize = pickPrize(cfg.Prizes, rand.Float64())
		if prize == nil { prize = &model.LuckyWheelPrize{ID: "none", Name: "谢谢参与", Type: "quota"} }
		ptype = prize.Type
		if ptype == "" { ptype = "quota" }
		cumBefore := 0.0
		ordered := append([]model.LuckyWheelPrize(nil), cfg.Prizes...)
		sort.SliceStable(ordered, func(i, j int) bool { return ordered[i].Order < ordered[j].Order })
		for _, p := range ordered {
			if p.ID == prize.ID { break }
			cumBefore += p.Probability
		}
		angle = int((cumBefore + prize.Probability/2) / 100 * 360)

		if ptype == "quota" && prize.Quota > 0 {
			if err := tx.Model(&model.User{}).Where("id = ?", userId).
				Update("quota", gorm.Expr("quota + ?", prize.Quota)).Error; err != nil { return err }
		}
		content = ""
		if ptype == "content" { content = prize.Content }
		rec := model.LuckyWheelDraw{
			UserId: userId, ChanceId: chance.Id, DrawnAt: now,
			PrizeId: prize.ID, PrizeName: prize.Name, QuotaAmount: prize.Quota,
			PrizeType: ptype, Content: content,
		}
		if err := tx.Create(&rec).Error; err != nil { return err }
		if ptype != "none" {
			for i := range cfg.Prizes {
				if cfg.Prizes[i].ID == prize.ID {
					if cfg.Prizes[i].Stock > 0 { cfg.Prizes[i].Stock-- }
					break
				}
			}
			b, err := json.Marshal(cfg)
			if err != nil { return err }
			if err := model.UpdateOption(LuckyWheelOptionKey, string(b)); err != nil { return err }
		}
		return nil
	})
	if err != nil { return nil, err }

	model.RecordLog(userId, model.LogTypeManage, common.NewMessage(fmt.Sprintf("幸运大转盘抽中「%s」", prize.Name)))
	availAfter, _ := model.CountAvailableChances(userId)
	todayAfter, _ := model.CountDrawsToday(userId)
	return &LuckyWheelDrawResult{PrizeId: prize.ID, PrizeName: prize.Name, PrizeType: ptype,
		Quota: prize.Quota, Content: content, Angle: angle, Available: availAfter, DrawnToday: todayAfter}, nil
}

func GetMyView(userId int) (map[string]any, error) {
	cfg := GetLuckyWheelConfig()
	available, err := model.CountAvailableChances(userId)
	if err != nil { return nil, err }
	today, err := model.CountDrawsToday(userId)
	if err != nil { return nil, err }
	rows, total, err := model.ListMyDraws(userId, 1, 10)
	if err != nil { return nil, err }
	return map[string]any{
		"enabled": cfg.Enabled, "available": available, "drawn_today": today,
		"daily_limit": cfg.DailyDrawLimit, "records": rows, "records_total": total,
	}, nil
}

// ── 每周用量榜 TOP2 自动发券 ──
var weeklyGrantOnce sync.Once

func StartWeeklyUsageGrantTask() {
	weeklyGrantOnce.Do(func() {
		if !common.IsMasterNode { return }
		gopool.Go(func() {
			ticker := time.NewTicker(time.Hour)
			defer ticker.Stop()
			runWeeklyUsageGrantOnce()
			for range ticker.C { runWeeklyUsageGrantOnce() }
		})
	})
}

func runWeeklyUsageGrantOnce() {
	cfg := GetLuckyWheelConfig()
	if !cfg.RankingEnabled || len(cfg.RankingTiers) == 0 { return }
	now := time.Now()
	if now.Weekday() != time.Monday || now.Hour() < 1 { return }
	// 上一自然周（上周一 00:00 至本周一 00:00），按 UTC+0 厘定，使用本地时区边界。
	loc := now.Location()
	thisMonday := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
	lastMonday := thisMonday.AddDate(0, 0, -7)
	weekKey := lastMonday.Format("2006-01-02")
	// 用 option 标记该周是否已结算，避免重复发券。
	markerKey := "LuckyWheelWeeklySettled_" + weekKey
	common.OptionMapRWMutex.RLock()
	settled := strings.TrimSpace(common.OptionMap[markerKey]) == "1"
	common.OptionMapRWMutex.RUnlock()
	if settled { return }
	maxRank := 0
	for _, tier := range cfg.RankingTiers { if tier.Rank > maxRank { maxRank = tier.Rank } }
	tops, err := model.WeeklyQuotaTopUsers(lastMonday.Unix(), thisMonday.Unix(), maxRank)
	if err != nil {
		logger.LogWarn(nil, fmt.Sprintf("weekly usage grant query failed: %v", err))
		return
	}
	for i, top := range tops {
		if top.UserID <= 0 || top.Quota <= 0 { continue }
		rank := i + 1
		tickets := 0
		for _, tier := range cfg.RankingTiers { if tier.Rank == rank { tickets = tier.Tickets; break } }
		if tickets <= 0 { continue }
		exists, err := model.WeeklyGrantExists(weekKey, top.UserID)
		if err != nil || exists { continue }
		if err := model.RecordWeeklyGrant(weekKey, top.UserID); err != nil { continue }
		if _, err := model.GrantChances(top.UserID, 0, tickets, cfg.ChanceValidityDays, "weekly"); err != nil {
			logger.LogWarn(nil, fmt.Sprintf("weekly grant chance failed: user=%d err=%v", top.UserID, err))
		}
	}
	_ = model.UpdateOption(markerKey, "1")
}
