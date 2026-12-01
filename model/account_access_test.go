package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// account_access_test.go —— 只写内存 SQLite，绝不连生产库。
// 覆盖：封/解封严格对称、版本快照、shadow/allow/challenge 零副作用、登录兜底。

func setupAccessV2DB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(
		&User{}, &Token{}, &UserSession{},
		&AccountAccessLedger{}, &AccountAccessAudit{},
	))
	old := DB
	DB = db
	t.Cleanup(func() { DB = old })
	return db
}

func TestApplyAccessDecisionDisableEnableSymmetric(t *testing.T) {
	db := setupAccessV2DB(t)
	require.NoError(t, db.Create(&User{Id: 16, Username: "u", Status: common.UserStatusEnabled, Role: 1}).Error)
	require.NoError(t, db.Create(&Token{Id: 1, UserId: 16, Status: common.TokenStatusEnabled}).Error)
	require.NoError(t, db.Create(&UserSession{SID: "s1", UserID: 16, Status: UserSessionStatusActive, ExpiresAt: time.Now().Unix() + 3600}).Error)

	off, err := ApplyAccessDecision(AccessDecision{
		UserID: 16, Action: AccessDisable, Reason: "test", Source: "unit", RuleID: "r1",
	})
	require.NoError(t, err)
	require.False(t, off.Enabled)
	require.Equal(t, int64(1), off.Version)

	var u User
	require.NoError(t, db.First(&u, 16).Error)
	require.Equal(t, common.UserStatusDisabled, u.Status)
	var tk Token
	require.NoError(t, db.First(&tk, 1).Error)
	require.Equal(t, common.TokenStatusDisabled, tk.Status)
	var s UserSession
	require.NoError(t, db.Where("sid=?", "s1").First(&s).Error)
	require.NotEqual(t, UserSessionStatusActive, s.Status)
	require.NotZero(t, s.RevokedAt)

	on, err := ApplyAccessDecision(AccessDecision{
		UserID: 16, Action: AccessEnable, Reason: "", Source: "unit", RuleID: "r1",
	})
	require.NoError(t, err)
	require.True(t, on.Enabled)
	require.Equal(t, int64(2), on.Version)

	require.NoError(t, db.First(&u, 16).Error)
	require.Equal(t, common.UserStatusEnabled, u.Status)
	require.Empty(t, u.Remark)
	require.NoError(t, db.First(&tk, 1).Error)
	require.Equal(t, common.TokenStatusEnabled, tk.Status)
	// 会话不恢复：解封后强制重新登录（auth_version 已递增，旧会话必然失配）。
	require.NoError(t, db.Where("sid=?", "s1").First(&s).Error)
	require.NotEqual(t, UserSessionStatusActive, s.Status)
	require.NotZero(t, s.RevokedAt)
	// auth_version 每次 disable/enable 各递增一次
	require.Equal(t, int64(3), u.AuthVersion)

	// 审计每个动作一行，版本递增
	var audits []AccountAccessAudit
	require.NoError(t, db.Order("id").Find(&audits).Error)
	require.Len(t, audits, 2)
	require.Equal(t, "disable", audits[0].Action)
	require.Equal(t, "enable", audits[1].Action)
}

func TestApplyAccessDecisionShadowAndChallengeNoSideEffects(t *testing.T) {
	db := setupAccessV2DB(t)
	require.NoError(t, db.Create(&User{Id: 17, Username: "u2", Status: common.UserStatusEnabled, Role: 1}).Error)

	for _, a := range []AccessAction{AccessShadow, AccessAllow, AccessChallenge} {
		_, err := ApplyAccessDecision(AccessDecision{UserID: 17, Action: a, Source: "unit"})
		require.NoError(t, err)
		var u User
		require.NoError(t, db.First(&u, 17).Error)
		require.Equal(t, common.UserStatusEnabled, u.Status, "action %s must not change status", a)
	}
	var led int64
	require.NoError(t, db.Model(&AccountAccessLedger{}).Where("user_id=?", 17).Count(&led).Error)
	require.Zero(t, led, "shadow/allow/challenge 不写台账")
	var audits int64
	require.NoError(t, db.Model(&AccountAccessAudit{}).Where("user_id=?", 17).Count(&audits).Error)
	require.Equal(t, int64(2), audits, "allow/challenge 各留一行审计，shadow 不留")
}

func TestGetAccessStateReconcilesFromUsers(t *testing.T) {
	db := setupAccessV2DB(t)
	// 模拟历史旁路：有人直接把 users.status 改了，台账没跟上
	require.NoError(t, db.Create(&User{Id: 18, Username: "u3", Status: common.UserStatusEnabled, Role: 1, Remark: "风控处置"}).Error)
	st, err := GetAccessState(18)
	require.NoError(t, err)
	require.True(t, st.Enabled, "主表 status=1 即视为可用")

	require.NoError(t, db.Model(&User{}).Where("id=?", 18).Update("status", common.UserStatusDisabled).Error)
	st, err = GetAccessState(18)
	require.NoError(t, err)
	require.False(t, st.Enabled)
	require.Equal(t, "风控处置", st.Reason)
}

// 本轮新增：管理端写操作必须把操作者与证据落审计，便于回溯「谁改的、为什么」。
func TestApplyAccessDecisionRecordsActorAndEvidence(t *testing.T) {
	db := setupAccessV2DB(t)
	require.NoError(t, db.Create(&User{Id: 20, Username: "u5", Status: common.UserStatusEnabled, Role: 1}).Error)

	_, err := ApplyAccessDecision(AccessDecision{
		UserID: 20, ActorID: 99, Action: AccessDisable, Reason: "manual review",
		Source: "access_v2_panel", RuleID: "manual",
		Evidence: map[string]string{"actor_id": "99", "case": "batch-42"},
	})
	require.NoError(t, err)

	var audit AccountAccessAudit
	require.NoError(t, db.Where("user_id=?", 20).First(&audit).Error)
	require.Equal(t, 99, audit.ActorID)
	require.Contains(t, audit.Evidence, "actor_id")
	require.Contains(t, audit.Evidence, "batch-42")
	require.NotContains(t, audit.Evidence, "password")
}

// EnsureLoginable 现在是不恢复任何会话的空实现：旧风控吊销没递增
// auth_version，复活会让被盗/被吊销的旧 JWT 直接通过校验。
func TestEnsureLoginableNeverRevivesRevokedSessions(t *testing.T) {
	db := setupAccessV2DB(t)
	require.NoError(t, db.Create(&User{Id: 19, Username: "u4", Status: common.UserStatusEnabled, Role: 1}).Error)
	future := time.Now().Unix() + 3600
	for _, s := range []UserSession{
		{SID: "a", UserID: 19, Status: UserSessionStatusRevoked, RevokedAt: 1, RevokedReason: "risk_ban", ExpiresAt: future},
		{SID: "b", UserID: 19, Status: UserSessionStatusRevoked, RevokedAt: 1, RevokedReason: "user_logout", ExpiresAt: future},
		{SID: "c", UserID: 19, Status: UserSessionStatusRevoked, RevokedAt: 1, RevokedReason: accessV2SessionRevokeReason, ExpiresAt: future},
	} {
		require.NoError(t, db.Create(&s).Error)
	}

	n, err := EnsureLoginable(19)
	require.NoError(t, err)
	require.Zero(t, n)
	for _, sid := range []string{"a", "b", "c"} {
		var s UserSession
		require.NoError(t, db.Where("sid=?", sid).First(&s).Error)
		require.Equal(t, UserSessionStatusRevoked, s.Status, "%s 不得复活", sid)
	}
}

// 解封不恢复任何会话（含本入口自己吊销的），解封后强制重新登录。
func TestApplyAccessDecisionEnableDoesNotReviveSecurityRevokedSessions(t *testing.T) {
	db := setupAccessV2DB(t)
	future := time.Now().Unix() + 3600
	require.NoError(t, db.Create(&User{Id: 21, Username: "u6", Status: common.UserStatusEnabled, Role: 1}).Error)
	require.NoError(t, db.Create(&UserSession{SID: "own", UserID: 21, Status: UserSessionStatusActive, ExpiresAt: future}).Error)
	require.NoError(t, db.Create(&UserSession{SID: "logout", UserID: 21, Status: UserSessionStatusRevoked, RevokedAt: 1, RevokedReason: "user_logout", ExpiresAt: future}).Error)
	require.NoError(t, db.Create(&UserSession{SID: "reuse", UserID: 21, Status: UserSessionStatusRevoked, RevokedAt: 1, RevokedReason: "refresh_reuse", ExpiresAt: future}).Error)

	_, err := ApplyAccessDecision(AccessDecision{UserID: 21, Action: AccessDisable, Reason: "x", Source: "unit"})
	require.NoError(t, err)
	_, err = ApplyAccessDecision(AccessDecision{UserID: 21, Action: AccessEnable, Source: "unit"})
	require.NoError(t, err)

	var own, logout, reuse UserSession
	require.NoError(t, db.Where("sid=?", "own").First(&own).Error)
	require.NoError(t, db.Where("sid=?", "logout").First(&logout).Error)
	require.NoError(t, db.Where("sid=?", "reuse").First(&reuse).Error)
	require.Equal(t, UserSessionStatusRevoked, own.Status, "解封不恢复任何会话，强制重新登录")
	require.Equal(t, UserSessionStatusRevoked, logout.Status, "主动登出不得复活")
	require.Equal(t, UserSessionStatusRevoked, reuse.Status, "refresh 重用吊销不得复活")
}

// auth_version 每次状态变更都递增，旧 JWT 立即失效。
func TestApplyAccessDecisionBumpsAuthVersion(t *testing.T) {
	db := setupAccessV2DB(t)
	require.NoError(t, db.Create(&User{Id: 23, Username: "u8", Status: common.UserStatusEnabled, Role: 1, AuthVersion: 1}).Error)
	_, err := ApplyAccessDecision(AccessDecision{UserID: 23, Action: AccessDisable, Reason: "x", Source: "unit"})
	require.NoError(t, err)
	var u User
	require.NoError(t, db.First(&u, 23).Error)
	require.Equal(t, int64(2), u.AuthVersion)
	_, err = ApplyAccessDecision(AccessDecision{UserID: 23, Action: AccessEnable, Source: "unit"})
	require.NoError(t, err)
	require.NoError(t, db.First(&u, 23).Error)
	require.Equal(t, int64(3), u.AuthVersion)
}

// 并发决策下 version 单调递增（SQLite 单写者会让其中一个事务失败，
// 这里只验证成功提交的那些 version 不重复）。
func TestApplyAccessDecisionVersionsAreUnique(t *testing.T) {
	db := setupAccessV2DB(t)
	require.NoError(t, db.Create(&User{Id: 24, Username: "u9", Status: common.UserStatusEnabled, Role: 1}).Error)
	for i := 0; i < 4; i++ {
		_, err := ApplyAccessDecision(AccessDecision{UserID: 24, Action: AccessDisable, Reason: "x", Source: "unit"})
		require.NoError(t, err)
	}
	var led AccountAccessLedger
	require.NoError(t, db.Where("user_id=?", 24).First(&led).Error)
	require.Equal(t, int64(4), led.Version)
	var audits []AccountAccessAudit
	require.NoError(t, db.Order("id").Find(&audits).Error)
	seen := map[int64]bool{}
	for _, a := range audits {
		require.False(t, seen[a.Version], "version %d 重复", a.Version)
		seen[a.Version] = true
	}
}

// KeepRemark：用户管理页的 disable/enable 不得把管理员备注当封禁原因，
// 两个方向都必须保留 remark。
func TestApplyAccessDecisionKeepRemark(t *testing.T) {
	db := setupAccessV2DB(t)
	require.NoError(t, db.Create(&User{
		Id: 25, Username: "u10", Status: common.UserStatusEnabled, Role: 1,
		Remark: "VIP, do not ban",
	}).Error)

	off, err := ApplyAccessDecision(AccessDecision{
		UserID: 25, Action: AccessDisable, KeepRemark: true, Source: "user_manage",
	})
	require.NoError(t, err)
	require.NotEqual(t, "VIP, do not ban", off.Reason, "管理员备注不得污染 AccessState.Reason")
	var u User
	require.NoError(t, db.First(&u, 25).Error)
	require.Equal(t, "VIP, do not ban", u.Remark)
	var audit AccountAccessAudit
	require.NoError(t, db.Where("user_id=?", 25).First(&audit).Error)
	require.Empty(t, audit.Reason, "管理员备注不得被写进决策原因")

	_, err = ApplyAccessDecision(AccessDecision{
		UserID: 25, Action: AccessEnable, KeepRemark: true, Source: "user_manage",
	})
	require.NoError(t, err)
	require.NoError(t, db.First(&u, 25).Error)
	require.Equal(t, "VIP, do not ban", u.Remark, "解封也不得清空管理员备注")
	require.Equal(t, common.UserStatusEnabled, u.Status)
}

// 软删 / 不存在的账号不得被处置，更不能被顺带复活。
func TestApplyAccessDecisionRejectsDeletedAndMissingUsers(t *testing.T) {
	db := setupAccessV2DB(t)
	require.NoError(t, db.Create(&User{Id: 22, Username: "u7", Status: common.UserStatusEnabled, Role: 1}).Error)
	require.NoError(t, db.Delete(&User{}, 22).Error)

	_, err := ApplyAccessDecision(AccessDecision{UserID: 22, Action: AccessDisable, Reason: "x", Source: "unit"})
	require.Error(t, err)
	var count int64
	require.NoError(t, db.Unscoped().Model(&User{}).Where("id=? AND deleted_at IS NULL", 22).Count(&count).Error)
	require.Zero(t, count, "软删账号不得被复活")

	_, err = ApplyAccessDecision(AccessDecision{UserID: 999999, Action: AccessDisable, Reason: "x", Source: "unit"})
	require.Error(t, err)
	var audits int64
	require.NoError(t, db.Model(&AccountAccessAudit{}).Where("user_id=?", 999999).Count(&audits).Error)
	require.Zero(t, audits, "不存在的 id 不得写幽灵审计")
}
