package controller

// account_access_v2.go —— 风控重构后的只读状态端点 + 采集/决策接线。
//
// 只暴露：账号当前访问状态（唯一事实源）、v2 规则表（含 shadow/enforce）、
// shadow 观察报告（这条规则本来会拦谁）、令牌名模板簇。
// 写操作在 access_v2_api.go，全部经 model.ApplyAccessDecision 唯一入口。
//
// 接线：注册 → Signal → Evaluate → applyRiskV2Decision（显式开闸+promote 时
// 落 challenge 审计，不改账号状态）。令牌名簇是跨账号聚合检测，固定只产
// Finding 供面板观察，不落任何账号决策。

import (
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

var (
	// 后台重算 goroutine 会读引擎；测试会替换它。用 atomic.Pointer 消除
	// 「goroutine 读 / 测试写」的 data race。
	riskV2Engine      atomic.Pointer[service.RiskV2Engine]
	tokenNameObserver atomic.Pointer[service.TokenNameObserver]
	// 令牌名簇重算节流：高并发建令牌时不让 O(n) 的 Report/Evaluate 占满 CPU。
	// 每次 Observe 只做 O(1) 记录，重算由后台 goroutine 按间隔合并执行。
	tokenNameRecalcCh = make(chan struct{}, 1)
)

// accessV2Engine 返回当前 v2 引擎（并发安全）。
func accessV2Engine() *service.RiskV2Engine {
	return riskV2Engine.Load()
}

// setAccessV2Engine 替换引擎（测试隔离用），返回旧值便于 t.Cleanup 恢复。
func setAccessV2Engine(e *service.RiskV2Engine) *service.RiskV2Engine {
	return riskV2Engine.Swap(e)
}

// accessV2Observer 返回当前令牌名观察器（并发安全）。
func accessV2Observer() *service.TokenNameObserver {
	return tokenNameObserver.Load()
}

func setAccessV2Observer(o *service.TokenNameObserver) *service.TokenNameObserver {
	return tokenNameObserver.Swap(o)
}

func init() {
	riskV2Engine.Store(service.NewRiskV2Engine())
	tokenNameObserver.Store(service.NewTokenNameObserver())
	go func() {
		for range tokenNameRecalcCh {
			recalcTokenNameClusters()
		}
	}()
}

// recalcTokenNameClusters 在后台重算一次簇，**只产 Finding 不落 decision**。
//
// 理由（避免之前修过又引入的问题）：
//   - 簇是跨账号聚合信号，用全簇 signals 给某个 uid 评估会把别的簇的
//     pattern 串进它的证据；按簇分开又会对每个 SampleID 重复写审计；
//   - SampleIDs 是记录样本（可能重复 uid），且每次新建令牌都会触发重算，
//     enforce 下审计会无限放大、无法幂等；
//   - 保护用户对 challenge 不生效（只有 disable 会被降级），仍会误落审计。
//
// 用户的实际需求是「检测刷号信号 + 面板可观察」，challenge 本身不改账号
// 状态、没有处置价值。因此簇检测固定为观察：每簇用自己的 signal 产一条
// Finding（带 pattern/count/users），供 shadow_report 与令牌名报表展示。
func recalcTokenNameClusters() {
	clusters := accessV2Observer().Report()
	for _, c := range clusters {
		signals := service.TokenClustersToSignals([]service.TokenNameTemplate{c})
		_, _ = accessV2Engine().Evaluate(0, signals, service.ProtectionProfile{})
	}
}

func scheduleTokenNameRecalc() {
	select {
	case tokenNameRecalcCh <- struct{}{}:
	default: // 已有一次重算在排队，合并掉
	}
}

var ruleIDPattern = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

// maxNoteRunes 是 note / reason 的 rune 上限，防止超长文本撑爆审计与 users.remark。
const maxNoteRunes = 200

func cleanNote(s string) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) > maxNoteRunes {
		r = r[:maxNoteRunes]
	}
	// 去掉控制字符（含换行），避免日志/界面注入。
	var b strings.Builder
	for _, c := range r {
		if c < 32 || c == 127 {
			continue
		}
		b.WriteRune(c)
	}
	return b.String()
}

// InitAccessV2Observer 在启动期只读灌入最近令牌名（不写库、不写 option）。
// DB 未就绪或查询失败时静默降级：观察器从空开始，新建令牌仍会逐步填充。
func InitAccessV2Observer() {
	if model.DB == nil {
		return
	}
	records, err := service.LoadRecentTokenNames(2000)
	if err != nil {
		common.SysError("access_v2: load recent token names failed: " + err.Error())
		return
	}
	accessV2Observer().Seed(records)
}

// applyRiskV2Decision 是检测层到执行层的唯一桥梁。
// Shadow 决策不执行；非 shadow 决策统一交给 model.ApplyAccessDecision。
// 规则天花板是 challenge，因此 enforce 下也只记审计、不改账号状态。
func applyRiskV2Decision(d service.RiskV2Decision) {
	if d.Shadow {
		return
	}
	if _, err := model.ApplyAccessDecision(d.Decision); err != nil {
		common.SysError("access_v2: apply risk decision failed: " + err.Error())
	}
}

// observeRiskV2OnRegister 把注册请求转成信号集交给 v2 引擎。
// 默认全 shadow：只产出内存 finding，零副作用、不拒绝请求。
func observeRiskV2OnRegister(c *gin.Context, userId int, email, userAgent string) {
	signals := make([]service.Signal, 0, 3)
	if ip := c.ClientIP(); ip != "" {
		signals = append(signals, service.Signal{Kind: "same_ip", Value: ip, UserID: userId, Weight: 2})
		// 注册是 v2.rapid_register 的触发信号：同 IP 的批量注册由引擎按
		// 时间窗聚合（这里单条即带 register_burst kind，权重按簇规模在采集层给）。
		signals = append(signals, service.Signal{Kind: "register_burst", Value: ip, UserID: userId, Weight: 2})
	}
	if ua := strings.TrimSpace(userAgent); ua != "" {
		if r := []rune(ua); len(r) > 500 {
			ua = string(r[:500])
		}
		signals = append(signals, service.Signal{Kind: "device", Value: ua, UserID: userId, Weight: 1})
	}
	// 保护信号按实际绑定的邮箱判定（注册 body 是 JSON，不能用 PostForm）。
	profile := service.ProtectionProfile{HasEmail: strings.Contains(email, "@")}
	d, _ := accessV2Engine().Evaluate(userId, signals, profile)
	applyRiskV2Decision(d)
}

// observeTokenNameV2 在新建令牌后做一次**轻量**观察。
//
// 只做 O(1) 的记录 + 一次受缓存保护的保护信号查询；O(n) 的簇重算由后台
// goroutine 合并执行（scheduleTokenNameRecalc），不阻塞建令牌响应。
// 簇检测固定只产 Finding，不落账号决策（见 recalcTokenNameClusters）。
func observeTokenNameV2(r service.TokenNameRecord) {
	r.Protected = tokenNameUserProtectedCached(r.UserID)
	accessV2Observer().Observe(r)
	scheduleTokenNameRecalc()
}

// tokenNameUserProtectedCached 对保护信号做短 TTL 缓存，避免每次建令牌
// 都查 users + top_ups 两张表。保护状态变化很慢，60s 足够。
var tokenNameProtectedCache struct {
	sync.RWMutex
	entries map[int]protectedCacheEntry
}

type protectedCacheEntry struct {
	value     bool
	expiresAt time.Time
}

func tokenNameUserProtectedCached(userId int) bool {
	now := time.Now()
	tokenNameProtectedCache.RLock()
	entry, ok := tokenNameProtectedCache.entries[userId]
	tokenNameProtectedCache.RUnlock()
	if ok && now.Before(entry.expiresAt) {
		return entry.value
	}
	value := service.TokenNameUserProtectedFor(userId)
	tokenNameProtectedCache.Lock()
	if tokenNameProtectedCache.entries == nil {
		tokenNameProtectedCache.entries = map[int]protectedCacheEntry{}
	}
	// 顺带清理过期条目，避免 map 随「建过令牌的用户数」单调增长。
	for id, e := range tokenNameProtectedCache.entries {
		if !now.Before(e.expiresAt) {
			delete(tokenNameProtectedCache.entries, id)
		}
	}
	// 硬上限兜底：极端场景下仍不让缓存无界。
	const maxProtectedCache = 4096
	if len(tokenNameProtectedCache.entries) >= maxProtectedCache {
		tokenNameProtectedCache.entries = map[int]protectedCacheEntry{}
	}
	tokenNameProtectedCache.entries[userId] = protectedCacheEntry{value: value, expiresAt: now.Add(60 * time.Second)}
	tokenNameProtectedCache.Unlock()
	return value
}

// GetAccessStateV2 GET /api/account-access/state?id=xx（管理员）
func GetAccessStateV2(c *gin.Context) {
	id, err := strconv.Atoi(c.Query("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid id"})
		return
	}
	st, err := model.GetAccessState(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "user not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": st})
}

// GetRiskV2Rules GET /api/account-access/rules（管理员）
func GetRiskV2Rules(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"default_mode":  "shadow",
			"persisted":     false, // 进程内状态，重启/多实例不共享；面板必须如实告知
			"master_gate":   accessV2Engine().MasterGate(),
			"note":          "Rules are in-memory and reset on restart; master gate off forces shadow.",
			"rules":         accessV2Engine().Rules(),
			"shadow_report": accessV2Engine().ShadowReport(),
		},
	})
}

// SetRiskV2RuleMode PUT /api/account-access/rules/:id  body: {"mode":"shadow"|"enforce","note":string}
// 逐规则 promote/demote。是否真正生效仍取决于总闸（默认关闭）。
func SetRiskV2RuleMode(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	var req struct {
		ID   string `json:"id"`
		Mode string `json:"mode"`
		Note string `json:"note"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid body"})
		return
	}
	if !ruleIDPattern.MatchString(id) {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid rule id"})
		return
	}
	if req.ID != "" && req.ID != id {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "rule id mismatch"})
		return
	}
	mode := service.RuleMode(req.Mode)
	if mode != service.RuleShadow && mode != service.RuleEnforce {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "mode must be shadow or enforce"})
		return
	}
	// 先记审计再改内存：审计失败则不改规则，避免出现「改了没留痕」。
	actor := c.GetInt("id")
	oldMode := service.RuleShadow
	for _, r := range accessV2Engine().Rules() {
		if r.ID == id {
			oldMode = r.Mode
			break
		}
	}
	if !accessV2Engine().SetRuleMode(id, mode) {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "rule not found"})
		return
	}
	if _, err := model.ApplyAccessDecision(model.AccessDecision{
		UserID: 0, ActorID: actor, Action: model.AccessAllow,
		Reason: "rule " + id + " set to " + string(mode) + ": " + cleanNote(req.Note),
		Source: "access_v2_rule", RuleID: id,
		Evidence: map[string]string{"mode": string(mode), "actor_id": strconv.Itoa(actor)},
	}); err != nil {
		accessV2Engine().SetRuleMode(id, oldMode) // 回滚内存状态
		common.SysError("access_v2: rule change audit failed: " + err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "audit failed"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"id": id, "mode": mode}})
}

// GetTokenNameClusters GET /api/account-access/token-patterns（管理员，只读）
func GetTokenNameClusters(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"mode":     "shadow",
			"clusters": accessV2Observer().Report(),
			"config":   service.DefaultTokenPatternConfig(),
			"note":     "Observe only; patterns are inferred automatically and protected clusters are discarded.",
		},
	})
}

// EnableRiskEnforceOnBoot 启动时开启风控总闸并把所有规则 promote 为 enforce。
// 总闸与规则 mode 都是进程内状态（不落库），重启后由本函数恢复，避免
// 每次重启都退回全 shadow 导致刷号无人拦截。天花板仍是各规则的 MaxAction
// （默认 challenge），不会静默封禁账号。
func EnableRiskEnforceOnBoot() {
	e := accessV2Engine()
	if e == nil {
		return
	}
	e.SetMasterGate(true)
	for _, r := range e.Rules() {
		e.SetRuleMode(r.ID, service.RuleEnforce)
	}
}
