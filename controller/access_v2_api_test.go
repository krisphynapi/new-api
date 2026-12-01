package controller

// access_v2_api_test.go —— 管理端写接口的安全与接线回归（内存 SQLite，不连生产）。
//
// 覆盖：总闸确实改到引擎、规则 promote 接口、禁止停用管理员/root/自己、
// 审计含操作者。均为本轮修复的真断链/安全缺口。

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupAccessV2ControllerDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(
		&model.User{}, &model.Token{}, &model.UserSession{},
		&model.AccountAccessLedger{}, &model.AccountAccessAudit{},
	))
	old := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = old })
	return db
}

func newAccessV2Context(t *testing.T, method, path, body string, actorID int) (*gin.Context, *httptest.ResponseRecorder) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(method, path, strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", actorID)
	// 测试用例里的 actor 都是 root：authz.Can 对 RoleRootUser 直接放行。
	c.Set("role", common.RoleRootUser)
	return c, w
}

func TestAccessV2GateWiresIntoEngine(t *testing.T) {
	db := setupAccessV2ControllerDB(t)
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "root", Status: common.UserStatusEnabled, Role: common.RoleRootUser}).Error)
	old := setAccessV2Engine(service.NewRiskV2Engine())
	t.Cleanup(func() { setAccessV2Engine(old) })

	c, w := newAccessV2Context(t, http.MethodPut, "/api/account-access/gate", `{"enforce":true,"note":"test"}`, 1)
	SetAccessV2Gate(c)
	require.Equal(t, http.StatusOK, w.Code)
	require.True(t, accessV2Engine().MasterGate(), "总闸必须真正改到引擎，而不只是进程变量")

	c2, w2 := newAccessV2Context(t, http.MethodGet, "/api/account-access/gate", "", 1)
	GetAccessV2Gate(c2)
	require.Equal(t, http.StatusOK, w2.Code)
	require.Contains(t, w2.Body.String(), `"enforce":true`)

	c3, _ := newAccessV2Context(t, http.MethodPut, "/api/account-access/gate", `{"enforce":false,"note":""}`, 1)
	SetAccessV2Gate(c3)
	require.False(t, accessV2Engine().MasterGate(), "关回去立即生效")
}

func TestAccessV2RulePromoteEndpoint(t *testing.T) {
	db := setupAccessV2ControllerDB(t)
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "root", Status: common.UserStatusEnabled, Role: common.RoleRootUser}).Error)
	old := setAccessV2Engine(service.NewRiskV2Engine())
	t.Cleanup(func() { setAccessV2Engine(old) })

	c, w := newAccessV2Context(t, http.MethodPut,
		"/api/account-access/rules/v2.rapid_register", `{"mode":"enforce","note":"reviewed"}`, 1)
	c.Params = gin.Params{{Key: "id", Value: "v2.rapid_register"}}
	SetRiskV2RuleMode(c)
	require.Equal(t, http.StatusOK, w.Code)
	require.Equal(t, service.RuleEnforce, accessV2Engine().Rules()[0].Mode)

	c2, w2 := newAccessV2Context(t, http.MethodPut,
		"/api/account-access/rules/v2.rapid_register", `{"mode":"bogus"}`, 1)
	c2.Params = gin.Params{{Key: "id", Value: "v2.rapid_register"}}
	SetRiskV2RuleMode(c2)
	require.Equal(t, http.StatusBadRequest, w2.Code, "非法 mode 必须拒绝")
	require.Equal(t, service.RuleEnforce, accessV2Engine().Rules()[0].Mode, "拒绝后不改动")
}

// 用户列表「封禁原因」列依赖 audit?ids= 一次取回整页，不能漏掉某个账号、
// 也不能把其它账号的流水混进来（新体系替换旧 /risk/admin/ban-reasons 的契约）。
func TestAccessV2AuditFiltersByIDs(t *testing.T) {
	db := setupAccessV2ControllerDB(t)
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "root", AffCode: "aff-root", Status: common.UserStatusEnabled, Role: common.RoleRootUser}).Error)
	for _, row := range []model.AccountAccessAudit{
		{UserID: 3, Action: "disable", Reason: "batch-a", CreatedAt: 100},
		{UserID: 4, Action: "disable", Reason: "batch-b", CreatedAt: 101},
		{UserID: 3, Action: "enable", Reason: "", CreatedAt: 102},
	} {
		require.NoError(t, db.Create(&row).Error)
	}

	c, w := newAccessV2Context(t, http.MethodGet, "/api/account-access/audit?ids=3,4", "", 1)
	GetAccessV2Audit(c)
	require.Equal(t, http.StatusOK, w.Code)
	var resp struct {
		Success bool                       `json:"success"`
		Data    []model.AccountAccessAudit `json:"data"`
	}
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &resp))
	require.Len(t, resp.Data, 3)
	seen := map[int]bool{}
	for _, row := range resp.Data {
		seen[row.UserID] = true
	}
	require.True(t, seen[3])
	require.True(t, seen[4])

	c2, w2 := newAccessV2Context(t, http.MethodGet, "/api/account-access/audit?ids=bogus", "", 1)
	GetAccessV2Audit(c2)
	require.Equal(t, http.StatusBadRequest, w2.Code, "非法 ids 必须 400，不能静默当空")
}

// 缺必填 bool 字段必须 400，不能把「漏字段」静默当成最危险的那一侧。
// 审查发现的 P1：Evaluate 的返回值原本被全部丢弃，enforce 与 shadow 行为等价。
// 这里验证「开闸 + promote + 命中信号」确实会经 applyRiskV2Decision 落审计。
func TestAccessV2EnforceDecisionIsApplied(t *testing.T) {
	db := setupAccessV2ControllerDB(t)
	require.NoError(t, db.Create(&model.User{Id: 5, Username: "u", AffCode: "aff-5", Status: common.UserStatusEnabled, Role: common.RoleCommonUser}).Error)
	old := setAccessV2Engine(service.NewRiskV2Engine())
	t.Cleanup(func() { setAccessV2Engine(old) })

	// shadow 下：不写任何审计
	d, _ := accessV2Engine().Evaluate(5, []service.Signal{
		{Kind: "token_name_template", Value: "t_*", Weight: 3},
	}, service.ProtectionProfile{})
	applyRiskV2Decision(d)
	var count int64
	require.NoError(t, db.Model(&model.AccountAccessAudit{}).Count(&count).Error)
	require.Zero(t, count, "shadow 决策零副作用")

	// 开闸 + promote：challenge 决策应经唯一入口落审计（不改账号状态）
	accessV2Engine().SetMasterGate(true)
	require.True(t, accessV2Engine().SetRuleMode("v2.token_name_cluster", service.RuleEnforce))
	d2, findings := accessV2Engine().Evaluate(5, []service.Signal{
		{Kind: "token_name_template", Value: "t_*", Weight: 3},
	}, service.ProtectionProfile{})
	require.Len(t, findings, 1)
	require.False(t, d2.Shadow)
	applyRiskV2Decision(d2)
	require.NoError(t, db.Model(&model.AccountAccessAudit{}).Count(&count).Error)
	require.Equal(t, int64(1), count, "enforce 决策必须真正落地")
	var audit model.AccountAccessAudit
	require.NoError(t, db.First(&audit).Error)
	require.Equal(t, "challenge", audit.Action, "天花板仍是 challenge，绝不自动封号")
	var u model.User
	require.NoError(t, db.First(&u, 5).Error)
	require.Equal(t, common.UserStatusEnabled, u.Status, "challenge 不改账号状态")
}

// 幂等 PUT 的审计失败回滚必须回到「修改前的值」，不能用目标值的反值。
func TestAccessV2GateAuditFailureRollsBackToPreviousValue(t *testing.T) {
	setupAccessV2ControllerDB(t)
	old := setAccessV2Engine(service.NewRiskV2Engine())
	t.Cleanup(func() { setAccessV2Engine(old) })

	// 先开闸
	c0, w0 := newAccessV2Context(t, http.MethodPut, "/api/account-access/gate", `{"enforce":true,"note":"first"}`, 1)
	SetAccessV2Gate(c0)
	require.Equal(t, http.StatusOK, w0.Code)
	require.True(t, accessV2Engine().MasterGate())

	// 制造审计写失败：删掉审计表后再次幂等 PUT
	require.NoError(t, model.DB.Migrator().DropTable(&model.AccountAccessAudit{}))
	c1, w1 := newAccessV2Context(t, http.MethodPut, "/api/account-access/gate", `{"enforce":true,"note":"idempotent"}`, 1)
	SetAccessV2Gate(c1)
	require.Equal(t, http.StatusInternalServerError, w1.Code)
	require.True(t, accessV2Engine().MasterGate(), "审计失败后总闸必须保持修改前的值 true")
	require.Equal(t, "first", getAccessV2GateNote())
}

// audit?ids= 必须保证每个 id 至少取到自己的最新决策：构造一个账号
// 有 3000 条**更新**的流水、另一个账号只有一条**更旧**的流水，
// 全局 LIMIT 场景下后者会被完全挤出，这里绝不能发生。
func TestAccessV2AuditIDsNeverStarveAnAccount(t *testing.T) {
	db := setupAccessV2ControllerDB(t)
	rows := make([]model.AccountAccessAudit, 0, 3001)
	for i := 0; i < 3000; i++ {
		rows = append(rows, model.AccountAccessAudit{
			UserID: 3, Action: "disable", Reason: "noise", CreatedAt: int64(100 + i),
		})
	}
	rows = append(rows, model.AccountAccessAudit{
		UserID: 4, Action: "disable", Reason: "target", CreatedAt: 1,
	})
	require.NoError(t, db.CreateInBatches(rows, 500).Error)

	c, w := newAccessV2Context(t, http.MethodGet, "/api/account-access/audit?ids=3,4", "", 1)
	GetAccessV2Audit(c)
	require.Equal(t, http.StatusOK, w.Code)
	var resp struct {
		Data []model.AccountAccessAudit `json:"data"`
	}
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &resp))
	seen := map[int]bool{}
	for _, row := range resp.Data {
		seen[row.UserID] = true
	}
	require.True(t, seen[3])
	require.True(t, seen[4], "一条更旧流水的账号也必须出现，不能被 3000 条噪声挤掉")
}

// PAT scope 必须与路由的细粒度 RequirePermission 对得上：按细粒度授权
// 的管理员要能签出可调用同一端点的 PAT。
func TestAccessV2WriteRoutesUseMatchingScopes(t *testing.T) {
	for _, key := range []string{
		"PUT /api/account-access/gate",
		"PUT /api/account-access/rules/:id",
	} {
		rule, ok := middleware.AccessTokenRouteRule(key)
		require.True(t, ok, key)
		require.Equal(t, "scope", rule.Kind())
		require.Equal(t, service.AccessTokenScopeOf(authz.RiskSettingsWrite), rule.Scope(), key)
	}
	rule, ok := middleware.AccessTokenRouteRule("POST /api/account-access/accounts")
	require.True(t, ok)
	require.Equal(t, service.AccessTokenScopeOf(authz.RiskWrite), rule.Scope())
}

// 令牌名簇固定只产 Finding（不落账号决策），且每簇用自己的 signal，
// 不会把别的簇的 pattern 串进证据、不会重复/放大写审计。
func TestTokenNameClusterProducesFindingsOnly(t *testing.T) {
	db := setupAccessV2ControllerDB(t)
	oldEngine := setAccessV2Engine(service.NewRiskV2Engine())
	t.Cleanup(func() { setAccessV2Engine(oldEngine) })
	oldObserver := setAccessV2Observer(service.NewTokenNameObserver())
	t.Cleanup(func() { setAccessV2Observer(oldObserver) })

	now := time.Now().Unix()
	for i := 0; i < 6; i++ {
		accessV2Observer().Observe(service.TokenNameRecord{
			UserID: 100 + i, Name: "t_" + strconv.Itoa(i), CreatedAt: now,
		})
	}
	e := accessV2Engine()
	e.SetMasterGate(true)
	require.True(t, e.SetRuleMode("v2.token_name_cluster", service.RuleEnforce))
	recalcTokenNameClusters()
	recalcTokenNameClusters() // 重复重算不得放大

	// 每次重算都产 finding，且簇的模板信息进入 Evidence；重复重算不写审计。
	findings := e.ShadowReport()
	require.NotEmpty(t, findings)
	for _, f := range findings {
		require.Equal(t, "v2.token_name_cluster", f.RuleID)
		require.Equal(t, "t_*", f.Evidence["pattern"])
		require.NotEmpty(t, f.Evidence["sample_user_ids"], "样本账号必须可见")
	}
	count := len(findings)
	recalcTokenNameClusters()
	require.Greater(t, len(e.ShadowReport()), count, "每次重算都新增 finding")
	var audits int64
	require.NoError(t, db.Model(&model.AccountAccessAudit{}).Count(&audits).Error)
	require.Zero(t, audits, "簇检测绝不写账号决策审计")
}

func TestAccessV2WriteEndpointsRejectMissingBool(t *testing.T) {
	setupAccessV2ControllerDB(t)
	old := setAccessV2Engine(service.NewRiskV2Engine())
	t.Cleanup(func() { setAccessV2Engine(old) })

	cg, wg := newAccessV2Context(t, http.MethodPut, "/api/account-access/gate", `{"note":"only a note"}`, 1)
	SetAccessV2Gate(cg)
	require.Equal(t, http.StatusBadRequest, wg.Code)
	require.False(t, accessV2Engine().MasterGate(), "漏字段不得改总闸")

	ca, wa := newAccessV2Context(t, http.MethodPost, "/api/account-access/accounts", `{"id":3}`, 1)
	SetAccessV2Account(ca)
	require.Equal(t, http.StatusBadRequest, wa.Code)

	cr, wr := newAccessV2Context(t, http.MethodPut,
		"/api/account-access/rules/v2.rapid_register", `{"note":"no mode"}`, 1)
	cr.Params = gin.Params{{Key: "id", Value: "v2.rapid_register"}}
	SetRiskV2RuleMode(cr)
	require.Equal(t, http.StatusBadRequest, wr.Code, "缺 mode 必须 400")
}

func TestAccessV2AccountRefusesAdminRootAndSelf(t *testing.T) {
	db := setupAccessV2ControllerDB(t)
	require.NoError(t, db.Create(&model.User{Id: 1, Username: "root", AffCode: "aff-root", Status: common.UserStatusEnabled, Role: common.RoleRootUser}).Error)
	require.NoError(t, db.Create(&model.User{Id: 2, Username: "admin", AffCode: "aff-admin", Status: common.UserStatusEnabled, Role: common.RoleAdminUser}).Error)
	require.NoError(t, db.Create(&model.User{Id: 3, Username: "user", AffCode: "aff-user", Status: common.UserStatusEnabled, Role: common.RoleCommonUser}).Error)

	for _, tc := range []struct {
		name   string
		body   string
		status int
	}{
		{"self", `{"id":1,"enable":false,"reason":"x"}`, http.StatusForbidden},
		{"root", `{"id":1,"enable":false,"reason":"x"}`, http.StatusForbidden},
		{"admin", `{"id":2,"enable":false,"reason":"x"}`, http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, w := newAccessV2Context(t, http.MethodPost, "/api/account-access/accounts", tc.body, 1)
			SetAccessV2Account(c)
			require.Equal(t, tc.status, w.Code)
		})
	}

	// 普通用户允许停用，并落操作者审计
	c, w := newAccessV2Context(t, http.MethodPost, "/api/account-access/accounts",
		`{"id":3,"enable":false,"reason":"batch review"}`, 1)
	SetAccessV2Account(c)
	require.Equal(t, http.StatusOK, w.Code)
	var audit model.AccountAccessAudit
	require.NoError(t, db.Where("user_id=?", 3).First(&audit).Error)
	require.Equal(t, 1, audit.ActorID)
	require.Equal(t, "disable", audit.Action)

	// 停用后仍可解封（对称恢复）
	c2, w2 := newAccessV2Context(t, http.MethodPost, "/api/account-access/accounts",
		`{"id":3,"enable":true,"reason":""}`, 1)
	SetAccessV2Account(c2)
	require.Equal(t, http.StatusOK, w2.Code)
	var u model.User
	require.NoError(t, db.First(&u, 3).Error)
	require.Equal(t, common.UserStatusEnabled, u.Status)
}
