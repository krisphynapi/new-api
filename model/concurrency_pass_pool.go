package model

import (
	"errors"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// concurrencyPassPendingOrderTTL is how long an unpaid subscription order is
// treated as a reservation against the group pool. After this window the
// pending order no longer blocks other buyers.
const concurrencyPassPendingOrderTTL int64 = 30 * 60

var (
	ErrConcurrencyPassPoolNotConfigured = errors.New("并发日卡分组尚未配置并发池，暂不可购买")
	ErrConcurrencyPassPoolExhausted     = errors.New("并发日卡并发池已售罄")
)

// ConcurrencyPassPool is the global concurrency capacity of one dedicated
// concurrency day-pass group. Every active day pass consumes its slots from
// this pool until the pass expires; unused active slots still occupy the pool,
// so the pool bounds how many passes can be sold in total at the same time.
type ConcurrencyPassPool struct {
	Group     string `json:"group" gorm:"column:pool_group;type:varchar(64);primaryKey"`
	PoolSize  int    `json:"pool_size" gorm:"not null;default:0"`
	UpdatedAt int64  `json:"updated_at" gorm:"bigint;not null;default:0"`
}

func (ConcurrencyPassPool) TableName() string { return "concurrency_pass_pools" }

// ConcurrencyPassPoolSnapshot is a realtime view of one group pool.
type ConcurrencyPassPoolSnapshot struct {
	Group           string `json:"group"`
	Configured      bool   `json:"configured"`
	PoolSize        int    `json:"pool_size"`
	ActiveSlots     int    `json:"active_slots"`      // active sold pass slots
	PendingSlots    int    `json:"pending_slots"`     // reserved by recent pending orders
	CommittedSlots  int    `json:"committed_slots"`   // active + pending
	RemainingSlots  int    `json:"remaining_slots"`   // still purchasable
	InUseSlots      int    `json:"in_use_slots"`      // currently executing requests
	IdleActiveSlots int    `json:"idle_active_slots"` // active sold but not executing
}

func normalizePoolGroup(group string) string {
	return strings.TrimSpace(group)
}

func countConcurrencyPassActiveSlotsTx(tx *gorm.DB, group string, now int64) (int, error) {
	var total int64
	err := tx.Table("user_subscriptions").
		Joins("JOIN subscription_plans ON subscription_plans.id = user_subscriptions.plan_id").
		Where("user_subscriptions.status = ? AND user_subscriptions.start_time <= ? AND user_subscriptions.end_time > ?", "active", now, now).
		Where("subscription_plans.plan_type = ? AND subscription_plans.concurrency_group = ?", SubscriptionPlanTypeConcurrencyDay, group).
		Select("COALESCE(SUM(user_subscriptions.concurrency_slots), 0)").
		Scan(&total).Error
	return int(total), err
}

func countConcurrencyPassPendingSlotsTx(tx *gorm.DB, group string, now int64, excludeTradeNo string) (int, error) {
	var total int64
	query := tx.Table("subscription_orders").
		Joins("JOIN subscription_plans ON subscription_plans.id = subscription_orders.plan_id").
		Where("subscription_orders.status = ? AND subscription_orders.create_time >= ?", common.TopUpStatusPending, now-concurrencyPassPendingOrderTTL).
		Where("subscription_plans.plan_type = ? AND subscription_plans.concurrency_group = ?", SubscriptionPlanTypeConcurrencyDay, group)
	if strings.TrimSpace(excludeTradeNo) != "" {
		query = query.Where("subscription_orders.trade_no <> ?", strings.TrimSpace(excludeTradeNo))
	}
	err := query.Select("COALESCE(SUM(subscription_orders.quantity * subscription_plans.concurrency_per_unit), 0)").
		Scan(&total).Error
	return int(total), err
}

func lockConcurrencyPassPoolTx(tx *gorm.DB, group string) (*ConcurrencyPassPool, error) {
	var pool ConcurrencyPassPool
	query := tx
	if tx != nil {
		query = lockForUpdate(tx)
	}
	if err := query.Where("pool_group = ?", group).First(&pool).Error; err != nil {
		return nil, err
	}
	return &pool, nil
}

func ensureConcurrencyPassPoolCapacityTx(tx *gorm.DB, plan *SubscriptionPlan, requestedSlots int, excludeTradeNo string) error {
	if tx == nil || plan == nil || !plan.IsConcurrencyDayPass() {
		return nil
	}
	group := normalizePoolGroup(plan.ConcurrencyGroup)
	if group == "" {
		return ErrConcurrencyPassPoolNotConfigured
	}
	if requestedSlots <= 0 {
		requestedSlots = plan.ConcurrencyPerUnit
	}
	pool, err := lockConcurrencyPassPoolTx(tx, group)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrConcurrencyPassPoolNotConfigured
		}
		return err
	}
	if pool.PoolSize <= 0 {
		return ErrConcurrencyPassPoolNotConfigured
	}
	now := getDBTimestampTx(tx)
	activeSlots, err := countConcurrencyPassActiveSlotsTx(tx, group, now)
	if err != nil {
		return err
	}
	pendingSlots, err := countConcurrencyPassPendingSlotsTx(tx, group, now, excludeTradeNo)
	if err != nil {
		return err
	}
	remaining := pool.PoolSize - activeSlots - pendingSlots
	if remaining < 0 {
		remaining = 0
	}
	if requestedSlots > remaining {
		return fmt.Errorf("%w：池总量 %d，已占用 %d，剩余可购 %d，本次需要 %d", ErrConcurrencyPassPoolExhausted, pool.PoolSize, activeSlots+pendingSlots, remaining, requestedSlots)
	}
	return nil
}

// CreateSubscriptionOrderWithPoolGuard inserts a pending subscription order
// while holding the group pool row lock for concurrency day passes, so racing
// checkout requests cannot oversell the pool.
func CreateSubscriptionOrderWithPoolGuard(order *SubscriptionOrder, plan *SubscriptionPlan) error {
	if order == nil {
		return errors.New("invalid order")
	}
	if order.CreateTime == 0 {
		order.CreateTime = common.GetTimestamp()
	}
	if plan == nil || !plan.IsConcurrencyDayPass() {
		return DB.Create(order).Error
	}
	plan.NormalizeDefaults()
	qty := order.Quantity
	if qty <= 0 {
		qty = 1
	}
	if plan.MaxQuantityPerOrder > 0 && qty > plan.MaxQuantityPerOrder {
		return fmt.Errorf("该日卡单次最多购买 %d 份", plan.MaxQuantityPerOrder)
	}
	requestedSlots := plan.ConcurrencyPerUnit * qty
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := ensureConcurrencyPassPoolCapacityTx(tx, plan, requestedSlots, ""); err != nil {
			return err
		}
		return tx.Create(order).Error
	})
}

// GetConcurrencyPassPoolSnapshot computes the realtime pool allocation for a group.
func GetConcurrencyPassPoolSnapshot(group string) (ConcurrencyPassPoolSnapshot, error) {
	group = normalizePoolGroup(group)
	snapshot := ConcurrencyPassPoolSnapshot{Group: group}
	if group == "" {
		return snapshot, nil
	}
	now := GetDBTimestamp()
	var pool ConcurrencyPassPool
	if err := DB.Where("pool_group = ?", group).First(&pool).Error; err != nil {
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return snapshot, err
		}
	} else if pool.PoolSize > 0 {
		snapshot.Configured = true
		snapshot.PoolSize = pool.PoolSize
	}
	active, err := countConcurrencyPassActiveSlotsTx(DB, group, now)
	if err != nil {
		return snapshot, err
	}
	pending, err := countConcurrencyPassPendingSlotsTx(DB, group, now, "")
	if err != nil {
		return snapshot, err
	}
	snapshot.ActiveSlots = active
	snapshot.PendingSlots = pending
	snapshot.CommittedSlots = active + pending
	if snapshot.PoolSize > 0 {
		remaining := snapshot.PoolSize - snapshot.CommittedSlots
		if remaining < 0 {
			remaining = 0
		}
		snapshot.RemainingSlots = remaining
	}
	return snapshot, nil
}

// ListConcurrencyPassPoolGroups returns all groups that are configured as a pool
// or referenced by a concurrency day-pass plan.
func ListConcurrencyPassPoolGroups() ([]string, error) {
	seen := make(map[string]struct{})
	var poolGroups []string
	if err := DB.Model(&ConcurrencyPassPool{}).Pluck("pool_group", &poolGroups).Error; err != nil {
		return nil, err
	}
	for _, g := range poolGroups {
		if g = normalizePoolGroup(g); g != "" {
			seen[g] = struct{}{}
		}
	}
	var planGroups []string
	if err := DB.Model(&SubscriptionPlan{}).
		Where("plan_type = ? AND concurrency_group <> ''", SubscriptionPlanTypeConcurrencyDay).
		Distinct().Pluck("concurrency_group", &planGroups).Error; err != nil {
		return nil, err
	}
	for _, g := range planGroups {
		if g = normalizePoolGroup(g); g != "" {
			seen[g] = struct{}{}
		}
	}
	groups := make([]string, 0, len(seen))
	for g := range seen {
		groups = append(groups, g)
	}
	return groups, nil
}

// SetConcurrencyPassPool upserts a group's pool size. The pool cannot be
// shrunk below currently committed slots (active passes + recent pending
// orders), because those passes are already sold and must stay valid.
func SetConcurrencyPassPool(group string, poolSize int) error {
	group = normalizePoolGroup(group)
	if group == "" {
		return errors.New("分组不能为空")
	}
	if poolSize <= 0 {
		return errors.New("并发池总量必须大于 0")
	}
	if poolSize > 1000000 {
		return errors.New("并发池总量过大")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		now := getDBTimestampTx(tx)
		active, err := countConcurrencyPassActiveSlotsTx(tx, group, now)
		if err != nil {
			return err
		}
		pending, err := countConcurrencyPassPendingSlotsTx(tx, group, now, "")
		if err != nil {
			return err
		}
		committed := active + pending
		if poolSize < committed {
			return fmt.Errorf("并发池总量不能小于已占用数量（生效日卡 %d + 待支付预留 %d = %d）", active, pending, committed)
		}
		pool, err := lockConcurrencyPassPoolTx(tx, group)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if errors.Is(err, gorm.ErrRecordNotFound) || pool == nil {
			pool = &ConcurrencyPassPool{Group: group}
		}
		pool.PoolSize = poolSize
		pool.UpdatedAt = common.GetTimestamp()
		return tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "pool_group"}},
			DoUpdates: clause.AssignmentColumns([]string{"pool_size", "updated_at"}),
		}).Create(&pool).Error
	})
}
