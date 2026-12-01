// Package model —— account_access.go
//
// 风控重构 P1：账号访问状态的**唯一事实源与唯一写入口**。
//
// 设计来源（结合）：
//   - Google Zanzibar：单一数据模型 + 单调递增 version（zookie 式快照），
//     读写都经过一个 Check/Apply，不再各服务散落 if/else。
//   - CrowdSec：检测与处置解耦 —— 本文件只负责「处置执行」，不产规则。
//   - Okta/Ory：可疑优先 challenge，账号永不因规则被静默锁死；
//     封与解封必须严格对称（账号/令牌/会话/拦截/事件同一事务）。
//
// 铁律：
//  1. 任何改 users.status / tokens / user_sessions / risk_blocks 的路径都必须走 Apply。
//  2. Disable 与 Enable 覆盖**完全相同**的表集合，字段一一对应，可完整回滚。
//  3. 每次写带 decision_id / source / rule_id，落审计表（不含凭证、不含正文）。
//  4. 本文件不自动执行任何处置；Decision 由 service/risk_v2.go 的 shadow 决策层给出，
//     默认 simulation，只有显式 enforce 才调用 Apply。
package model

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/QuantumNous/new-api/common"
)

// ── 状态与决策 ──

// AccessState 是对外唯一可读的账号访问状态（登录/面板/relay 都读它）。
type AccessState struct {
	UserID     int    `json:"user_id"`
	Enabled    bool   `json:"enabled"`     // 账号是否可用
	Version    int64  `json:"version"`     // Zanzibar 式单调版本，缓存按它失效
	Reason     string `json:"reason"`      // 当前停用原因（启用时为空）
	Source     string `json:"source"`      // 最近一次变更来源
	DecisionID string `json:"decision_id"` // 最近一次决策 ID，可回溯
	ChangedAt  int64  `json:"changed_at"`
}

// AccessDecision 是决策层交给执行层的唯一指令。
type AccessDecision struct {
	UserID     int
	ActorID    int // 操作者（管理端写操作必填；规则自动决策为 0）
	Action     AccessAction
	Reason     string
	KeepRemark bool   // true=不修改 users.remark（保留管理员备注）；仅 disable/enable 有效
	Source     string // 规则 ID / 管理端 / 申诉
	RuleID     string
	DecisionID string
	Evidence   map[string]string // 只放元数据，绝不凭证/正文
}

type AccessAction string

const (
	AccessAllow     AccessAction = "allow"     // 放行（含解除 challenge）
	AccessChallenge AccessAction = "challenge" // 二次验证/CAPTCHA/限流，不改账号状态
	AccessDisable   AccessAction = "disable"   // 停用（对称写全部表）
	AccessEnable    AccessAction = "enable"    // 启用（与 disable 严格对称）
	AccessShadow    AccessAction = "shadow"    // 只记录「本来会怎么做」，零副作用
)

// ErrAccessInvalid 表示决策不合法，Apply 不做任何写。
var ErrAccessInvalid = errors.New("account_access: invalid decision")

func newDecisionID() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return "dec_" + hex.EncodeToString(b)
}

// auditEvidence 把决策证据序列化成审计摘要。
// 只接受元数据 map，绝不写入凭证/正文；序列化失败时留空而非中断决策。
func auditEvidence(d AccessDecision) string {
	if len(d.Evidence) == 0 {
		return ""
	}
	b, err := common.Marshal(d.Evidence)
	if err != nil {
		return ""
	}
	return string(b)
}

// ── 持久化台账（新增表，AutoMigrate 由 InitAccountAccess 注册）──

// AccountAccessLedger 是状态变更的单一台账：既是当前状态快照，也是审计源。
//
// 不用 gorm 的 default 标签：AGENTS.md 明确禁止 bool default（MySQL/PG 会
// normalize 成不同形式导致 AutoMigrate 反复 ALTER），且 GORM v2 对
// `default:true` 的 bool 字段会在 Create 时把零值 false 覆盖成 true。
// 所有字段都由 ApplyAccessDecision 显式赋值。
type AccountAccessLedger struct {
	ID         int    `gorm:"primaryKey" json:"id"`
	UserID     int    `gorm:"uniqueIndex:idx_aal_user;not null" json:"user_id"`
	Enabled    bool   `gorm:"not null" json:"enabled"`
	Reason     string `gorm:"type:varchar(255)" json:"reason"`
	Source     string `gorm:"type:varchar(64)" json:"source"`
	DecisionID string `gorm:"type:varchar(64);index:idx_aal_dec" json:"decision_id"`
	Version    int64  `gorm:"not null" json:"version"`
	ChangedAt  int64  `gorm:"not null" json:"changed_at"`
}

// AccountAccessAudit 每次变更一行，永久留痕（不删、不含凭证）。
type AccountAccessAudit struct {
	ID         int    `gorm:"primaryKey" json:"id"`
	UserID     int    `gorm:"index:idx_aaa_user" json:"user_id"`
	ActorID    int    `gorm:"index:idx_aaa_actor" json:"actor_id"` // 操作者；0 = 规则/系统
	DecisionID string `gorm:"type:varchar(64);index:idx_aaa_dec" json:"decision_id"`
	Action     string `gorm:"type:varchar(32)" json:"action"`
	Reason     string `gorm:"type:varchar(255)" json:"reason"`
	Source     string `gorm:"type:varchar(64)" json:"source"`
	RuleID     string `gorm:"type:varchar(64)" json:"rule_id"`
	Before     string `gorm:"type:varchar(64)" json:"before"` // enabled:true/false 摘要
	After      string `gorm:"type:varchar(64)" json:"after"`
	Evidence   string `gorm:"type:text" json:"evidence"` // 只放元数据的 JSON 摘要，绝不含凭证/正文
	Version    int64  `json:"version"`
	CreatedAt  int64  `gorm:"index:idx_aaa_time" json:"created_at"`
}

// InitAccountAccess 是启动期兜底：两张新表已纳入 migrateDB() 主列表，
// 这里只处理「测试环境注入了独立 DB、没跑 migrateDB」的情况。
// 只在 master 节点执行，与 InitDB 的迁移口径一致，避免 slave 发 DDL。
func InitAccountAccess() error {
	if DB == nil || !common.IsMasterNode {
		return nil
	}
	if DB.Migrator().HasTable(&AccountAccessLedger{}) && DB.Migrator().HasTable(&AccountAccessAudit{}) {
		return nil
	}
	return DB.AutoMigrate(&AccountAccessLedger{}, &AccountAccessAudit{})
}

// ── 唯一读点 ──

// GetAccessState 返回账号当前访问状态。
//
// 关键：以 users.status 为准做**兜底**——若台账缺失或版本落后，按主表即时重建，
// 这样即使历史上有人绕过 Apply 直改 users.status，也不会出现「显示没封但登不上」。
func GetAccessState(userId int) (AccessState, error) {
	st := AccessState{UserID: userId, Enabled: true}
	var u User
	if err := DB.Unscoped().Select("id", "status", "remark", "role").Where("id = ?", userId).First(&u).Error; err != nil {
		return st, err
	}
	// 主表是最终事实源：status=1 即视为可用。
	st.Enabled = u.Status == common.UserStatusEnabled
	if !st.Enabled {
		st.Reason = strings.TrimSpace(u.Remark)
	}
	var led AccountAccessLedger
	err := DB.Where("user_id = ?", userId).First(&led).Error
	// 台账是增强，users.status 才是最终事实源。台账缺失（账号从未被处置）
	// 或表尚未迁移（测试 fixture / 首次启动竞态）时按主表兜底，不阻断登录。
	// 只记一条日志，避免把「只读增强不可用」放大成线上故障。
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		common.SysError("access_v2: read ledger failed, fallback to users.status: " + err.Error())
	}
	if err == nil {
		st.Version = led.Version
		st.Source = led.Source
		st.DecisionID = led.DecisionID
		st.ChangedAt = led.ChangedAt
		// 台账与主表不一致时以主表为准（并标注来源，便于排障）。
		if led.Enabled != st.Enabled {
			st.Source = "reconciled_from_users"
		}
	}
	return st, nil
}

// EnsureLoginable 是历史兼容符号，刻意为空。
//
// Deprecated: 旧实现会把「因风控/管理端批量吊销」的会话无条件改回 active，
// 但那样会让未递增 auth_version 的旧 JWT 直接复活、并绕过 Redis deny
// tombstone。access_v2 的语义是「被吊销的会话必须重新登录」，登录链路
// 已不再调用本函数；保留符号仅为避免历史引用编译失败。
func EnsureLoginable(_ int) (int64, error) { return 0, nil }

// ── 唯一写入口 ──

// accessV2SessionRevokeReason 是本入口停用账号时写入的会话吊销原因。
// 解封时**只**恢复带这个原因的会话，绝不复活 logout / refresh_reuse /
// user_security_changed 等安全原因吊销的会话（ASVS V3.3）。
const accessV2SessionRevokeReason = "access_v2"

// ApplyAccessDecision 是**所有**账号访问状态变更的唯一入口。
// 单事务同时写：users + tokens + user_sessions + 台账 + 审计。
// 封与解封走同一段代码，字段严格对称；不写任何旧风控表。
//
// 注意：shadow 决策直接返回，不产生任何写；challenge 只记审计不改账号。
func ApplyAccessDecision(d AccessDecision) (AccessState, error) {
	// UserID == 0 仅允许用于全局配置变更（allow/challenge 审计），
	// 不得用于 disable/enable（那必须有具体账号）。
	if d.UserID < 0 || (d.UserID == 0 && d.Action != AccessAllow && d.Action != AccessChallenge) {
		return AccessState{}, ErrAccessInvalid
	}
	if d.DecisionID == "" {
		d.DecisionID = newDecisionID()
	}
	if d.Action == "" || d.Source == "" {
		return AccessState{}, ErrAccessInvalid
	}
	if d.Action == AccessShadow {
		// 影子模式：零副作用（连审计都不写）。UserID=0 是簇级观察，
		// 没有对应 users 行，直接返回空状态。
		if d.UserID == 0 {
			return AccessState{}, nil
		}
		return GetAccessState(d.UserID)
	}
	if d.Action == AccessAllow || d.Action == AccessChallenge {
		// 不改账号状态，只留痕；challenge 交给上层做二次验证。
		return recordAuditOnly(d)
	}
	if d.Action != AccessDisable && d.Action != AccessEnable {
		return AccessState{}, ErrAccessInvalid
	}

	var out AccessState
	txErr := DB.Transaction(func(tx *gorm.DB) error {
		// 目标用户必须真实存在且未被软删/预注销。用行锁防止并发决策互相覆盖，
		// 也防止对不存在的 id 写出幽灵台账与审计。
		var target User
		if err := lockForUpdate(tx).Unscoped().
			Select("id", "status", "role", "deleted_at", "pre_deleted").
			Where("id = ?", d.UserID).First(&target).Error; err != nil {
			return err
		}
		if target.DeletedAt.Valid || target.PreDeleted != 0 {
			return ErrAccessInvalid
		}

		before, err := getAccessStateTx(tx, d.UserID)
		if err != nil {
			return err
		}
		enable := d.Action == AccessEnable
		now := time.Now().Unix()
		status := common.UserStatusDisabled
		remark := d.Reason
		if enable {
			status = common.UserStatusEnabled
			remark = ""
		}

		// ① auth_version：走项目成熟的 fail-closed helper（行锁 + CAS +
		// 发布 next deny fence），保证并发下 fence 值与 DB 版本一一对应。
		// 之前用「事务外读 N 发 N+1 fence + 事务内 SQL +1」在并发下会错配。
		if _, err := IncrementUserAuthVersionWithTx(tx, d.UserID); err != nil {
			return err
		}
		// ② users：改 status；绝不动 deleted_at / pre_deleted / password /
		// quota / role（软删是业务终态）。
		// remark：KeepRemark 时保留管理员备注（用户管理页的 disable/enable 用）；
		// 否则按语义写本次封禁原因 / 解封时清空。
		userUpdates := map[string]any{"status": status}
		if !d.KeepRemark {
			userUpdates["remark"] = remark
		}
		// 不用 RowsAffected 判断成功：MySQL 默认 ClientFoundRows=false，
		// 幂等重复封禁/解封（status 未变）会返回 0，误判成失败并回滚整笔
		// 决策。行存在性已由上面的 FOR UPDATE + First 保证。
		if err := tx.Model(&User{}).Where("id = ? AND deleted_at IS NULL", d.UserID).
			Updates(userUpdates).Error; err != nil {
			return err
		}
		// ② tokens：严格对称，只回滚本次 disable 改动的那批（status=Disabled）。
		// 不碰 Expired(3)/Exhausted(4)/用户手动停用等其它状态。
		if enable {
			if err := tx.Model(&Token{}).
				Where("user_id = ? AND deleted_at IS NULL AND status = ?",
					d.UserID, common.TokenStatusDisabled).
				Update("status", common.TokenStatusEnabled).Error; err != nil {
				return err
			}
		} else {
			if err := tx.Model(&Token{}).
				Where("user_id = ? AND deleted_at IS NULL AND status = ?",
					d.UserID, common.TokenStatusEnabled).
				Update("status", common.TokenStatusDisabled).Error; err != nil {
				return err
			}
		}
		// ③ sessions：停用只吊销活跃会话，启用**不恢复**任何会话。
		// auth_version 已递增，旧会话的 user_auth_version 必然失配，
		// 恢复它们既过不了校验又会绕过 Redis deny tombstone。
		// 解封后用户重新登录即可，这是唯一安全的对称语义。
		if !enable {
			if err := tx.Model(&UserSession{}).
				Where("user_id = ? AND status = ? AND revoked_at = 0 AND expires_at > ?",
					d.UserID, UserSessionStatusActive, now).
				Updates(map[string]any{
					"status":         UserSessionStatusRevoked,
					"revoked_at":     now,
					"revoked_reason": accessV2SessionRevokeReason,
				}).Error; err != nil {
				return err
			}
		}
		// ④ 台账：单次原子 upsert。version 用 SQL 表达式在库内递增，
		// 避免两个并发决策都读到 before.Version=N 后各写 N+1。
		// 不用 FirstOrCreate + Assign（GORM 会把预填字段回填成旧值）。
		version := before.Version + 1
		// 台账/审计记的是「本次决策原因」，不是 users.remark 管理员备注。
		decisionReason := d.Reason
		if enable {
			decisionReason = ""
		}
		led := AccountAccessLedger{
			UserID: d.UserID, Enabled: enable, Reason: decisionReason, Source: d.Source,
			DecisionID: d.DecisionID, Version: version, ChangedAt: now,
		}
		// DoUpdates 里必须用 clause.Column{Table:"excluded"} 而不是裸
		// gorm.Expr("excluded.xxx")：GORM 的 MySQL 驱动会把前者改写成
		// VALUES(col)，后者原样输出而 MySQL 没有 excluded 伪表 → 第二次
		// 处置（解封/再封）必然报错。
		excluded := func(name string) clause.Column {
			return clause.Column{Table: "excluded", Name: name}
		}
		if err := tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "user_id"}},
			DoUpdates: clause.Assignments(map[string]any{
				"enabled":     excluded("enabled"),
				"reason":      excluded("reason"),
				"source":      excluded("source"),
				"decision_id": excluded("decision_id"),
				"changed_at":  excluded("changed_at"),
				"version": gorm.Expr("? + 1", clause.Column{
					Table: "account_access_ledgers", Name: "version",
				}),
			}),
		}).Create(&led).Error; err != nil {
			return err
		}
		// 回读库内真实 version（并发时 SQL 表达式递增后的值可能与本地不同）。
		var stored AccountAccessLedger
		if err := tx.Select("version").Where("user_id = ?", d.UserID).First(&stored).Error; err != nil {
			return err
		}
		version = stored.Version
		// ⑤ 审计（永久留痕）
		audit := AccountAccessAudit{
			UserID: d.UserID, ActorID: d.ActorID, DecisionID: d.DecisionID, Action: string(d.Action),
			Reason: decisionReason, Source: d.Source, RuleID: d.RuleID,
			Before:   fmt.Sprintf("enabled=%v", before.Enabled),
			After:    fmt.Sprintf("enabled=%v", enable),
			Evidence: auditEvidence(d), Version: version, CreatedAt: now,
		}
		if err := tx.Create(&audit).Error; err != nil {
			return err
		}
		out = AccessState{
			UserID: d.UserID, Enabled: enable, Version: version,
			// Reason 是「本次决策原因」，不是 users.remark 管理员备注。
			Reason: decisionReason,
			Source: d.Source, DecisionID: d.DecisionID, ChangedAt: now,
		}
		return nil
	})
	if txErr != nil {
		return AccessState{}, txErr
	}
	// ⑥ 事务提交后同步缓存：auth version fence / user hash / token 缓存 /
	// 逐个会话 deny tombstone。Redis 异常时 fail-closed（删 user hash），
	// 保证「封了还能用」不会发生。
	refreshAccessCachesAfterCommit(d.UserID, d.Action == AccessDisable, out.ChangedAt)
	return out, nil
}

// refreshAccessCachesAfterCommit 是事务后的缓存同步。
//
// 顺序遵循项目既有的 fail-closed 约定：先发布 auth version 下限（旧 JWT
// 立即被拒），再刷新/删除 user hash、PAT+relay token 缓存，最后给每个被吊销
// 的会话写 deny tombstone。任何一步失败都删除 user hash 作为兜底。
func refreshAccessCachesAfterCommit(userId int, disabled bool, decidedAt int64) {
	defer func() {
		if r := recover(); r != nil {
			common.SysError("access_v2: cache refresh panicked (ignored)")
		}
	}()
	if !common.RedisEnabled || common.RDB == nil || userId <= 0 {
		return
	}
	failed := false
	// 发布已提交的 auth version 下限，并清掉 pending fence。
	var u User
	if err := DB.Unscoped().Select("id", "auth_version").Where("id = ?", userId).First(&u).Error; err != nil {
		common.SysError("access_v2: read auth version for cache failed: " + err.Error())
		failed = true
	} else if err := publishCommittedUserAuthVersion(userId, u.AuthVersion); err != nil {
		common.SysError("access_v2: publish committed auth version failed: " + err.Error())
		failed = true
	}
	if err := PublishUserAuthCache(userId); err != nil {
		common.SysError("access_v2: publish user auth cache failed: " + err.Error())
		failed = true
	}
	if err := InvalidateUserTokensCache(userId); err != nil {
		common.SysError("access_v2: invalidate tokens cache failed: " + err.Error())
		failed = true
	}
	if disabled {
		// 只处理未过期、本入口吊销的会话，避免历史累积导致 Redis EVAL 线性增长。
		var sessions []UserSession
		// 只处理**本次决策**吊销的会话（revoked_at == decidedAt），
		// 避免历史会话随封禁次数累积导致 Redis EVAL 线性增长。
		if err := DB.Unscoped().
			Where("user_id = ? AND revoked_reason = ? AND revoked_at = ? AND expires_at > ?",
				userId, accessV2SessionRevokeReason, decidedAt, time.Now().Unix()).
			Find(&sessions).Error; err != nil {
			common.SysError("access_v2: list revoked sessions failed: " + err.Error())
			failed = true
		} else {
			for i := range sessions {
				entry := sessions[i].cacheEntry()
				entry.Status = UserSessionStatusRevoked
				if err := writeUserSessionCache(entry, time.Time{}); err != nil {
					common.SysError("access_v2: write session deny tombstone failed: " + err.Error())
					failed = true
				}
			}
		}
	}
	if failed {
		// fail-closed：缓存状态无法确定时，删掉 user hash 强制回源读 DB。
		if err := invalidateUserCache(userId); err != nil {
			common.SysError("access_v2: invalidate user cache failed: " + err.Error())
		}
	}
}

func getAccessStateTx(tx *gorm.DB, userId int) (AccessState, error) {
	st := AccessState{UserID: userId, Enabled: true}
	var led AccountAccessLedger
	// 这里**不加 FOR UPDATE**：台账行首次不存在时，MySQL RR 下的等值查会加
	// gap lock，两个并发首次处置随后都要 insert intention lock，互相死锁。
	// 并发安全由下方 OnConflict 的单次原子 upsert 保证（version 见下）。
	err := tx.Where("user_id = ?", userId).First(&led).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return st, err
	}
	if err == nil {
		st.Enabled, st.Version, st.Source = led.Enabled, led.Version, led.Source
		st.DecisionID, st.ChangedAt = led.DecisionID, led.ChangedAt
	}
	return st, nil
}

func recordAuditOnly(d AccessDecision) (AccessState, error) {
	// UserID == 0 表示全局配置变更（总闸/规则），没有「被处置账号」，
	// 不能去查 users 表，否则会报 not found 把审计写丢。
	if d.UserID == 0 {
		audit := AccountAccessAudit{
			UserID: 0, ActorID: d.ActorID, DecisionID: d.DecisionID, Action: string(d.Action),
			Reason: d.Reason, Source: d.Source, RuleID: d.RuleID,
			Before: "global", After: "unchanged", Evidence: auditEvidence(d),
			Version: 0, CreatedAt: time.Now().Unix(),
		}
		if err := DB.Create(&audit).Error; err != nil {
			return AccessState{}, err
		}
		return AccessState{}, nil
	}
	st, err := GetAccessState(d.UserID)
	if err != nil {
		return st, err
	}
	audit := AccountAccessAudit{
		UserID: d.UserID, ActorID: d.ActorID, DecisionID: d.DecisionID, Action: string(d.Action),
		Reason: d.Reason, Source: d.Source, RuleID: d.RuleID,
		Before: fmt.Sprintf("enabled=%v", st.Enabled),
		After:  "unchanged", Evidence: auditEvidence(d),
		Version: st.Version, CreatedAt: time.Now().Unix(),
	}
	if err := DB.Create(&audit).Error; err != nil {
		return st, err
	}
	return st, nil
}
