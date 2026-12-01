package authz

import (
	"errors"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// 权限变更后，各实例在 ≤2s 内就能看到新版本号并重载策略，
// 满足「撤销授权 5 秒内全站生效」的约束。
const (
	policyRevisionRowID  = 1
	policyRevisionPollMS = 2 * time.Second
)

// BumpPolicyRevisionInTx 在权限变更的同一事务里递增全局策略版本号。
// 与策略写入同事务保证「库里有新策略」和「版本号变化」不会分叉：
// 任何实例看到新版本号时，读到的必然是新策略。
func BumpPolicyRevisionInTx(tx *gorm.DB) error {
	if tx == nil {
		return nil
	}
	now := common.GetTimestamp()
	row := model.AuthzPolicyRevision{Id: policyRevisionRowID, Revision: 1, UpdatedAt: now}
	return tx.Clauses(policyRevisionUpsertClause(now)).Create(&row).Error
}

func policyRevisionUpsertClause(now int64) clause.OnConflict {
	return clause.OnConflict{
		Columns: []clause.Column{{Name: "id"}},
		DoUpdates: clause.Assignments(map[string]any{
			// Qualify the target table: ON CONFLICT exposes both the target row and
			// the excluded row, making a bare `revision` ambiguous on PostgreSQL.
			"revision":   gorm.Expr("authz_policy_revisions.revision + 1"),
			"updated_at": now,
		}),
	}
}

// CurrentPolicyRevision 读取当前全局策略版本号（无记录时为 0）。
func CurrentPolicyRevision() (int64, error) {
	db := model.DB
	if db == nil {
		return 0, fmt.Errorf("database is not initialized")
	}
	var row model.AuthzPolicyRevision
	err := db.Where("id = ?", policyRevisionRowID).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	return row.Revision, nil
}

// watchPolicyRevision 轮询版本号；发现变化就重载本实例的 Casbin 快照。
// 重载失败时不推进 last，下一轮继续重试，避免漏掉一次变更。
func watchPolicyRevision() {
	var last int64 = -1
	ticker := time.NewTicker(policyRevisionPollMS)
	defer ticker.Stop()
	for range ticker.C {
		revision, err := CurrentPolicyRevision()
		if err != nil {
			continue
		}
		if last < 0 {
			last = revision
			continue
		}
		if revision == last {
			continue
		}
		if err := ReloadPolicy(); err != nil {
			common.SysError("failed to reload authz policy after revision change: " + err.Error())
			continue
		}
		last = revision
	}
}
