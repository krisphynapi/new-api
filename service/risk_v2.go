// Package service —— risk_v2.go
//
// 风控重构 P2：信号 / 规则 / 决策层（**只产结论，不写任何账号状态**）。
//
// 结合的设计：
//   - CrowdSec：scenario(规则) → alert(finding) → decision(决策) 三段式，检测与处置解耦。
//   - Sigma：声明式规则（YAML 可热加载），规则与代码分离、带 id/version/mode。
//   - Shadow mode（Veto/MeshQu）：逐规则 shadow|enforce；shadow 只记录 would-have，
//     默认全 shadow，永不自动封；需要假阳性数据才 promote。
//   - Niubi Guard：minimumSignals 多信号门槛、allowlist 优先、默认 dry-run、
//     每条检测带 label/证据/置信度/计划动作。
//   - 阿里云 AgentLoop：低置信 finding 广覆盖 → 关联提升为高置信 alert，
//     单点命中绝不直接升级为处置。
//   - Okta：可疑优先 challenge（二次验证/限流），账号「永不因规则被静默锁死」。
//
// 硬规则（针对我们这次实证的误封源）：
//   - Cloudflare 边缘段 / 内网 / CGNAT / 通用 UA 绝不进标识漏斗。
//   - 保护信号（白名单∪成功充值∪有邮箱∪真实消耗∪邀请人∪管理员）前置，全豁免 disable。
//   - 至少 3 个**独立**强信号才允许产出 disable 建议；不够一律 challenge 或 shadow。
//   - 总闸（MasterGate）关闭时所有规则强制 shadow，即便某条被 promote 也不生效。
//
// 本文件不 import model 的写入口，只通过 AccessDecision 交给 model.ApplyAccessDecision。
package service

import (
	"crypto/sha256"
	"encoding/hex"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/model"
)

// ── 信号 ──

// Signal 是采集层产出的原子信号。只放元数据，绝不含正文/凭证。
type Signal struct {
	Kind     string // register_burst / same_ip / same_device / invite_zero_spend / disposable_email ...
	Subject  string // uid / ip / device hash
	UserID   int
	Value    string // 归一化后的值（IP/UA hash/邮箱域名）
	Weight   int    // 该信号强度（1~3）
	At       int64
	Evidence map[string]string
}

// Finding 是规则命中后的低置信结果（CrowdSec 的 alert 前一级）。
type Finding struct {
	RuleID    string
	Label     string
	UserID    int
	Score     int
	Signals   []string
	Evidence  map[string]string
	CreatedAt int64
}

// RiskV2Decision 是决策层输出（交给 model.ApplyAccessDecision 执行）。
type RiskV2Decision struct {
	Decision   model.AccessDecision
	Shadow     bool   // true = 只记录 would-have，不执行
	WouldHave  string // shadow 时记录本来的动作
	Reason     string
	FindingIDs []string
}

// ── 声明式规则（Sigma 风格，运行期可热替换）──

type RuleMode string

const (
	RuleShadow  RuleMode = "shadow"  // 默认：只观察，零副作用
	RuleEnforce RuleMode = "enforce" // 显式开启才可能产出真实处置
)

type RiskV2Rule struct {
	ID              string             `json:"id" yaml:"id"`
	Version         string             `json:"version" yaml:"version"`
	Label           string             `json:"label" yaml:"label"`
	Mode            RuleMode           `json:"mode" yaml:"mode"`
	RequiredSignal  []string           `json:"required_signals" yaml:"required_signals"`
	AcceptedSignals []string           `json:"accepted_signals" yaml:"accepted_signals"` // 只有这些 kind 计入门槛与分数
	MinSignals      int                `json:"min_signals" yaml:"min_signals"`           // Niubi Guard 式门槛
	MinScore        int                `json:"min_score" yaml:"min_score"`
	MaxAction       model.AccessAction `json:"max_action" yaml:"max_action"` // 天花板，默认 challenge
	Enabled         bool               `json:"enabled" yaml:"enabled"`
}

// DefaultRules 是初始规则集：**全部 shadow、天花板 challenge**。
// 想启用任何一条必须显式改 mode=enforce 且打开总闸，绝不默认封人。
func DefaultRules() []RiskV2Rule {
	// Label 用英文 i18n key，前端统一 t() 渲染（见 access-v2-panel.tsx）。
	return []RiskV2Rule{
		{ID: "v2.rapid_register", Version: "1", Label: "Rapid batch registration", Mode: RuleShadow,
			RequiredSignal:  []string{"register_burst"},
			AcceptedSignals: []string{"register_burst", "same_ip", "device", "disposable_email"},
			MinSignals:      2, MinScore: 60,
			MaxAction: model.AccessChallenge, Enabled: true},
		{ID: "v2.shared_identity", Version: "1", Label: "Reusing a banned identity", Mode: RuleShadow,
			RequiredSignal:  []string{"banned_identity_reuse"},
			AcceptedSignals: []string{"banned_identity_reuse", "same_ip", "device"},
			MinSignals:      2, MinScore: 60,
			MaxAction: model.AccessChallenge, Enabled: true},
		{ID: "v2.invite_farming", Version: "1", Label: "Invite chain with zero spend", Mode: RuleShadow,
			RequiredSignal:  []string{"invite_zero_spend"},
			AcceptedSignals: []string{"invite_zero_spend", "same_ip", "device"},
			MinSignals:      2, MinScore: 60,
			MaxAction: model.AccessChallenge, Enabled: true},
		{ID: "v2.pattern_cluster", Version: "1", Label: "Template batch naming", Mode: RuleShadow,
			RequiredSignal:  []string{"name_template"},
			AcceptedSignals: []string{"name_template", "same_ip", "device"},
			MinSignals:      2, MinScore: 60,
			MaxAction: model.AccessChallenge, Enabled: true},
		// 老板 2026-11-10 痛点：t_* / Germany* / 纯数字等模板。
		// 簇大小 + 跨账号 + 时间聚集 + 保护占比已在 DetectTokenNameClusters 独立把守，
		// 规则层 MinSignals=1 / MinScore=20 即可（单簇信号 Weight 最小 1 → score=20）。
		{ID: "v2.token_name_cluster", Version: "1", Label: "Token name template farming", Mode: RuleShadow,
			RequiredSignal:  []string{"token_name_template"},
			AcceptedSignals: []string{"token_name_template"},
			MinSignals:      1, MinScore: 20,
			MaxAction: model.AccessChallenge, Enabled: true},
	}
}

// ── 共享标识硬剔除（本次误封的核心修复）──

// isSharedExit 判断一个 IP 是否「共享出口/不可判责」。
// Cloudflare 边缘段、内网、CGNAT、回环一律剔除，绝不进标识漏斗。
func isSharedExit(ip string) bool {
	if ip == "" {
		return true
	}
	n := net.ParseIP(ip)
	if n == nil {
		return true // 解析不了就不判责
	}
	if n.IsLoopback() || n.IsPrivate() || n.IsLinkLocalUnicast() || n.IsUnspecified() {
		return true
	}
	// RFC 6598 CGNAT 100.64.0.0/10：net.IP.IsPrivate() 不覆盖它，必须显式判。
	if n.To4() != nil {
		if _, cgnat, _ := net.ParseCIDR("100.64.0.0/10"); cgnat != nil && cgnat.Contains(n) {
			return true
		}
	}
	s := n.String()
	// Cloudflare 常用边缘段（实测 id=16 会话里大量这类 IP）
	cfPrefixes := []string{"104.16.", "104.17.", "104.18.", "104.19.", "104.20.", "104.21.",
		"104.22.", "104.23.", "104.24.", "104.25.", "104.26.", "104.27.",
		"172.64.", "172.65.", "172.66.", "172.67.", "172.68.", "172.69.", "172.70.", "172.71.",
		"141.101.", "162.158.", "162.159.", "23.156.153."}
	for _, p := range cfPrefixes {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}

// NormalizeSignal 在信号入漏斗前做归一：共享出口直接丢弃；
// UA 只保留哈希前 40 位（与历史口径一致）；其余去除空白。
func NormalizeSignal(s Signal) (Signal, bool) {
	s.Value = strings.TrimSpace(s.Value)
	switch s.Kind {
	case "register_burst", "same_ip", "banned_identity_reuse":
		if isSharedExit(s.Value) {
			return s, false
		}
	case "same_device", "device":
		if s.Value == "" {
			return s, false
		}
		h := sha256.Sum256([]byte(s.Value))
		s.Value = "ua_" + hex.EncodeToString(h[:])[:40]
	case "disposable_email":
		s.Value = strings.ToLower(s.Value)
	}
	if s.Weight < 1 {
		s.Weight = 1
	}
	if s.Weight > 3 {
		s.Weight = 3
	}
	if s.At == 0 {
		s.At = time.Now().Unix()
	}
	return s, true
}

// ── 保护信号（前置豁免，Okta/我们自己的教训）──

type ProtectionProfile struct {
	IsVerified bool // 手动白名单
	HasTopUp   bool // 成功充值
	HasEmail   bool
	RealSpend  bool // 真实消耗/请求数
	IsInviter  bool // 推广者
	IsAdmin    bool
	IsPaidPlan bool
}

// IsProtected 任一保护信号成立即禁止产出 disable。
// 与 CrowdSec allowlist 前置 + 我们 11-07 的教训一致。
func (p ProtectionProfile) IsProtected() bool {
	return p.IsVerified || p.HasTopUp || p.HasEmail || p.RealSpend ||
		p.IsInviter || p.IsAdmin || p.IsPaidPlan
}

// ── 评估器 ──

type RiskV2Engine struct {
	mu         sync.RWMutex
	rules      []RiskV2Rule
	findings   []Finding // 进程内 ring，供面板看 shadow 结果（不落库）
	cap        int
	masterGate bool // 总闸唯一事实源：false=所有规则强制 shadow（默认）
}

func NewRiskV2Engine() *RiskV2Engine {
	// masterGate 零值 false：总闸默认关闭，零副作用。
	return &RiskV2Engine{rules: DefaultRules(), cap: 500}
}

// MasterGate 返回总闸状态。关闭时所有规则强制 shadow，
// 即便某条规则被 promote 到 enforce 也不会产生真实处置。
func (e *RiskV2Engine) MasterGate() bool {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.masterGate
}

// SetMasterGate 设置总闸（进程内，不写 options/DB，避免动到生产配置）。
func (e *RiskV2Engine) SetMasterGate(on bool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.masterGate = on
}

func (e *RiskV2Engine) Rules() []RiskV2Rule {
	e.mu.RLock()
	defer e.mu.RUnlock()
	out := make([]RiskV2Rule, len(e.rules))
	copy(out, e.rules)
	return out
}

// SetRuleMode 逐规则 promote/demote（Shadow → Enforce 必须显式调用）。
// 是否真正生效还要过总闸：Evaluate 里 masterGate=false 时一律 shadow。
func (e *RiskV2Engine) SetRuleMode(id string, mode RuleMode) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	for i := range e.rules {
		if e.rules[i].ID == id {
			e.rules[i].Mode = mode
			return true
		}
	}
	return false
}

// Evaluate 是唯一的决策入口：信号 → finding → 规则门槛 → decision。
// 总闸关闭 或 规则为 shadow 时，返回 Shadow=true 的决策，**调用方不得执行 Apply**。
func (e *RiskV2Engine) Evaluate(userId int, signals []Signal, p ProtectionProfile) (RiskV2Decision, []Finding) {
	out := RiskV2Decision{Shadow: true, WouldHave: "allow", Reason: "no enforceable rule"}
	// 一次加锁同时取总闸与规则快照，避免「旧 gate + 新规则」的组合竞态。
	e.mu.RLock()
	masterOn := e.masterGate
	rules := append([]RiskV2Rule(nil), e.rules...)
	e.mu.RUnlock()

	// ① 归一化 + 共享出口剔除
	clean := make([]Signal, 0, len(signals))
	for _, s := range signals {
		if n, ok := NormalizeSignal(s); ok {
			clean = append(clean, n)
		}
	}
	// ② 去重：同 kind+value 只算一次（防止一个信号被重复计分）
	seen := map[string]bool{}
	uniq := make([]Signal, 0, len(clean))
	for _, s := range clean {
		k := s.Kind + "|" + s.Value
		if seen[k] {
			continue
		}
		seen[k] = true
		uniq = append(uniq, s)
	}
	// ③ 逐规则生成 findings，收集全部命中（假阳性评估不能只看第一条）。
	var findings []Finding
	decided := false
	for _, r := range rules {
		if !r.Enabled {
			continue
		}
		accepted := map[string]bool{}
		for _, k := range r.AcceptedSignals {
			accepted[k] = true
		}
		// 只有规则白名单内的 kind 才计入门槛与分数，避免无关噪声凑数。
		score := 0
		kindsHit := map[string]bool{}
		requiredHit := false
		for _, s := range uniq {
			if !accepted[s.Kind] {
				continue
			}
			kindsHit[s.Kind] = true
			score += s.Weight * 20
			for _, need := range r.RequiredSignal {
				if s.Kind == need {
					requiredHit = true
				}
			}
		}
		if !requiredHit || len(kindsHit) < r.MinSignals || score < r.MinScore {
			continue
		}
		matched := make([]string, 0, len(kindsHit))
		for k := range kindsHit {
			matched = append(matched, k)
		}
		evidence := map[string]string{"signal_count": v2Itoa(len(matched)), "score": v2Itoa(score)}
		// 把信号的元数据（如令牌名模板的 pattern/count/users）带进 Finding，
		// 否则 shadow_report 只剩一个匿名分数，管理员看不到「谁在刷号」。
		for _, s := range uniq {
			if !accepted[s.Kind] {
				continue
			}
			for k, v := range s.Evidence {
				if _, exists := evidence[k]; !exists {
					evidence[k] = v
				}
			}
		}
		f := Finding{
			RuleID: r.ID, Label: r.Label, UserID: userId, Score: score,
			Signals: matched, CreatedAt: time.Now().Unix(), Evidence: evidence,
		}
		findings = append(findings, f)
		e.remember(f)
		if decided {
			continue // 决策只取第一条（最高优先级），但 findings 全收集
		}
		// ④ 决策：保护信号前置 → 最高只能 challenge
		action := r.MaxAction
		if action == "" {
			action = model.AccessChallenge
		}
		if p.IsProtected() && action == model.AccessDisable {
			action = model.AccessChallenge
		}
		if action == model.AccessDisable && len(matched) < 3 {
			action = model.AccessChallenge // 少于 3 个独立信号绝不 disable
		}
		would := string(action)
		dec := model.AccessDecision{
			UserID: userId, Action: action, Reason: r.Label,
			Source: "risk_v2", RuleID: r.ID,
			Evidence: f.Evidence,
		}
		if r.Mode == RuleShadow || !masterOn {
			dec.Action = model.AccessShadow
			out = RiskV2Decision{Decision: dec, Shadow: true, WouldHave: would,
				Reason: r.Label + " (shadow)", FindingIDs: []string{r.ID}}
		} else {
			out = RiskV2Decision{Decision: dec, Shadow: false, WouldHave: would,
				Reason: r.Label, FindingIDs: []string{r.ID}}
		}
		decided = true
	}
	return out, findings
}

// ShadowReport 供面板看「这条规则本来会拦谁」，用于假阳性评估。
func (e *RiskV2Engine) ShadowReport() []Finding {
	e.mu.RLock()
	defer e.mu.RUnlock()
	out := make([]Finding, len(e.findings))
	copy(out, e.findings)
	return out
}

func (e *RiskV2Engine) remember(f Finding) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if len(e.findings) >= e.cap {
		e.findings = e.findings[1:]
	}
	e.findings = append(e.findings, f)
}

func v2Itoa(n int) string {
	return strconv.Itoa(n)
}
