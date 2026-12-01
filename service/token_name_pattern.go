// Package service —— token_name_pattern.go
//
// 刷号检测（老板 2026-11-10 提出的最大痛点）：
// 「很多人来刷账号，他们的 API Key 名称很多是有规律的，
//
//	比如 t 开头、Germany 开头、或者别的模板」。
//
// 设计原则（沿用 access_v2）：
//   - **只产信号，绝不处置**：本文件输出 Signal 供 RiskV2Engine 评估，
//     默认全 shadow，不写库、不改账号状态、不拒绝请求。
//   - **自动归纳，不硬编码前缀**：不写死 t_/Germany，而是从实际名字里
//     归纳「分隔符前缀 / 字母前缀+数字尾 / 纯随机串 / 纯数字」四类模板，
//     这样换任何前缀都能抓到。
//   - **多信号门槛**：单个模板命中不算刷号，必须「簇大小 + 跨账号数 + 时间聚集」
//     同时成立才升级为 finding。
//   - **保护信号前置**：名字像模板但有充值/邮箱/真实消耗的账号不算（正常用户
//     也会把 token 命名成 1111 / test / Germany-trip 之类）。
//   - 只记元数据（模板、簇大小、uid 前缀），绝不记 token 明文/凭据。
package service

import (
	"crypto/sha256"
	"encoding/hex"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// ── 模板归纳 ──

type TokenNamePatternKind string

const (
	PatternSeparatedPrefix TokenNamePatternKind = "separated_prefix" // t_123 / ks-api-01 / Germany_01
	PatternAlphaNumeric    TokenNamePatternKind = "alpha_numeric"    // t123456 / Germany2026 / abc8848
	PatternPureNumeric     TokenNamePatternKind = "pure_numeric"     // 2323 / 1111 / 242424
	PatternRandomBucket    TokenNamePatternKind = "random_bucket"    // 按长度+首字符分桶的随机串
	PatternSingleChar      TokenNamePatternKind = "single_char"      // "1" / "t" / "free"
)

// TokenNameRecord 是采集层喂给检测器的最小记录（不含 key 值）。
type TokenNameRecord struct {
	UserID    int
	TokenID   int
	Name      string
	CreatedAt int64
	// 保护信号（由调用方填，检测器据此排除正常用户）
	Protected bool
}

// TokenNameTemplate 是归纳出的一个模板及其簇。
type TokenNameTemplate struct {
	Kind      TokenNamePatternKind `json:"kind"`
	Pattern   string               `json:"pattern"` // 归纳出的模板（如 "t_*"）
	Count     int                  `json:"count"`   // 命中名字数
	Users     int                  `json:"users"`   // 跨账号数
	FirstAt   int64                `json:"first_at"`
	LastAt    int64                `json:"last_at"`
	SampleIDs []int                `json:"sample_user_ids,omitempty"`
}

// 正则编译一次放包级，避免每个名字都重新编译。
var (
	reSep            = regexp.MustCompile(`^[A-Za-z0-9]+[_\-.][A-Za-z0-9_\-.]+$`)
	reSepSplit       = regexp.MustCompile(`[_\-.]`)
	reAlpha          = regexp.MustCompile(`^[A-Za-z]{1,24}[0-9]{2,}$`)
	reNum            = regexp.MustCompile(`^[0-9]{1,12}$`)
	reAlnum          = regexp.MustCompile(`^[A-Za-z0-9]+$`)
	normalTokenNames = map[string]bool{
		"default": true, "test": true, "demo": true, "free": true,
		"api key": true, "my key": true, "1111": true, "1": true,
	}
)

func isASCIILetter(b byte) bool {
	return (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z')
}

// NormalizeTokenName 把任意名字归一成一个「模板键」。
// 返回空串表示这个名字不构成可聚类模板（正常命名直接放过）。
func NormalizeTokenName(raw string) (TokenNamePatternKind, string) {
	n := strings.TrimSpace(raw)
	// 用 rune 长度而不是字节，避免中文名字被 64 字节截断后误归类。
	if n == "" || len([]rune(n)) > 64 {
		return "", ""
	}
	lower := strings.ToLower(n)
	if normalTokenNames[lower] {
		return "", ""
	}
	switch {
	case reSep.MatchString(n):
		// 取第一段作为前缀，保留分隔符形态：t_123 → t_*, ks-api-01 → ks-*
		parts := reSepSplit.Split(n, 2)
		fullPfx := parts[0]
		// 分隔符必须在截断前按「原始前缀长度」取，否则长前缀会取到前缀里的字符。
		sep := string(n[len(fullPfx)])
		pfx := fullPfx
		if len(pfx) > 12 {
			pfx = pfx[:12]
		}
		return PatternSeparatedPrefix, strings.ToLower(pfx) + sep + "*"
	case reAlpha.MatchString(n):
		// t123456 / Germany2026 → 字母前缀（最长 8）+ 数字尾
		i := 0
		for i < len(n) && isASCIILetter(n[i]) {
			i++
		}
		if i == 0 {
			return "", ""
		}
		pfx := n[:i]
		if len(pfx) > 8 {
			pfx = pfx[:8]
		}
		return PatternAlphaNumeric, strings.ToLower(pfx) + "<num>"
	case reNum.MatchString(n):
		return PatternPureNumeric, "pure_numeric:" + strconv.Itoa(len(n))
	case len(n) == 1:
		return PatternSingleChar, "single:" + lower
	default:
		// 纯随机串：按「长度桶 + 首字符」分桶，不把所有随机名一锅端
		if reAlnum.MatchString(n) && len(n) >= 6 {
			bucket := len(n) / 4 * 4
			return PatternRandomBucket, "rand:" + strconv.Itoa(bucket) + ":" + lower[:1]
		}
		return "", ""
	}
}

// ── 簇判定 ──

// TokenPatternConfig 是声明式门槛（Sigma 风格，可调但不写死在代码里）。
type TokenPatternConfig struct {
	MinClusterSize   int           `json:"min_cluster_size"`   // 同模板最少名字数
	MinDistinctUsers int           `json:"min_distinct_users"` // 至少跨几个账号
	Window           time.Duration `json:"window"`             // 时间聚集窗口
	MaxProtectedRate float64       `json:"max_protected_rate"` // 保护用户占比上限，超过即放弃
}

func DefaultTokenPatternConfig() TokenPatternConfig {
	return TokenPatternConfig{
		MinClusterSize: 5, MinDistinctUsers: 3,
		Window: 48 * time.Hour, MaxProtectedRate: 0.34,
	}
}

// DetectTokenNameClusters 从一批记录里归纳可疑模板簇。
// 纯函数、无副作用、不查库、不发请求；返回模板列表供上层转成 Signal。
func DetectTokenNameClusters(records []TokenNameRecord, cfg TokenPatternConfig) []TokenNameTemplate {
	now := time.Now().Unix()
	windowSec := int64(cfg.Window.Seconds())
	if windowSec <= 0 {
		windowSec = int64((48 * time.Hour).Seconds())
	}
	type bucket struct {
		kind       TokenNamePatternKind
		users      map[int]bool
		protected  map[int]bool // 按账号去重，避免一个用户建 10 个令牌占 10 票
		count      int
		firstInWin int64
		lastInWin  int64
		ids        []int
	}
	buckets := map[string]*bucket{}
	for _, r := range records {
		// 滑动窗口：只统计最近 windowSec 内有新增的记录。历史长尾不会把
		// 整簇的 first 拉到很早，从而把新刷号簇误判为「跨太久」而丢弃。
		if r.CreatedAt > 0 && now-r.CreatedAt > windowSec {
			continue
		}
		kind, pattern := NormalizeTokenName(r.Name)
		if pattern == "" {
			continue
		}
		b := buckets[pattern]
		if b == nil {
			b = &bucket{kind: kind, users: map[int]bool{}, protected: map[int]bool{},
				firstInWin: r.CreatedAt, lastInWin: r.CreatedAt}
			buckets[pattern] = b
		}
		b.count++
		b.users[r.UserID] = true
		if r.CreatedAt > 0 && r.CreatedAt < b.firstInWin {
			b.firstInWin = r.CreatedAt
		}
		if r.CreatedAt > b.lastInWin {
			b.lastInWin = r.CreatedAt
		}
		if r.Protected {
			b.protected[r.UserID] = true
		}
		if len(b.ids) < 8 {
			b.ids = append(b.ids, r.UserID)
		}
	}
	out := make([]TokenNameTemplate, 0)
	for pattern, b := range buckets {
		if b.count < cfg.MinClusterSize || len(b.users) < cfg.MinDistinctUsers {
			continue
		}
		// 太久远的静态簇不重复报
		if b.lastInWin > 0 && now-b.lastInWin > windowSec {
			continue
		}
		// 保护用户占比按「账号数」计，与 MinDistinctUsers 口径一致
		if len(b.users) > 0 && float64(len(b.protected))/float64(len(b.users)) > cfg.MaxProtectedRate {
			continue
		}
		out = append(out, TokenNameTemplate{
			Kind: b.kind, Pattern: pattern, Count: b.count,
			Users: len(b.users), FirstAt: b.firstInWin, LastAt: b.lastInWin,
			SampleIDs: b.ids,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Pattern < out[j].Pattern // 同规模稳定排序
	})
	return out
}

// TokenClustersToSignals 把模板簇转成 v2 引擎可评估的信号（每簇一条）。
// Weight 随簇规模增长但有上限，避免单个巨大簇直接顶满分数。
func TokenClustersToSignals(clusters []TokenNameTemplate) []Signal {
	out := make([]Signal, 0, len(clusters))
	for _, c := range clusters {
		w := 1
		if c.Count >= 20 {
			w = 3
		} else if c.Count >= 10 {
			w = 2
		}
		h := sha256.Sum256([]byte(c.Pattern))
		// SampleIDs 按账号去重后带进信号，让 shadow_report / 面板能看到
		// 「哪些账号参与了这一波刷号」（只存 uid，不存 key/名字）。
		seen := map[int]bool{}
		samples := make([]string, 0, len(c.SampleIDs))
		for _, uid := range c.SampleIDs {
			if uid > 0 && !seen[uid] {
				seen[uid] = true
				samples = append(samples, v2Itoa(uid))
			}
		}
		out = append(out, Signal{
			Kind: "token_name_template", Value: c.Pattern, Weight: w,
			Subject: "token_name", At: time.Now().Unix(),
			Evidence: map[string]string{
				"pattern": c.Pattern, "kind": string(c.Kind),
				"count": v2Itoa(c.Count), "users": v2Itoa(c.Users),
				"sample_user_ids": strings.Join(samples, ","),
				"evidence_id":     hex.EncodeToString(h[:])[:12],
			},
		})
	}
	return out
}

// ── 只读采集（供 shadow 报表；不写库）──

// TokenNameObserver 在进程内维护最近看到的令牌名（有界 ring），
// 用于「新建令牌时即时观察」；绝不落库、绝不存 key 值。
type TokenNameObserver struct {
	mu      sync.Mutex
	records []TokenNameRecord
	cap     int
	cfg     TokenPatternConfig
}

func NewTokenNameObserver() *TokenNameObserver {
	return &TokenNameObserver{cap: 2000, cfg: DefaultTokenPatternConfig()}
}

// Observe 记录一条（只存名字与元数据）。Protected 由调用方按
// model.User / top_ups / logs 判定后传入。
func (o *TokenNameObserver) Observe(r TokenNameRecord) {
	if r.Name == "" {
		return
	}
	if r.CreatedAt == 0 {
		r.CreatedAt = time.Now().Unix()
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.records) >= o.cap {
		// 强制分配新数组，释放被淘汰 Name 字符串的引用，避免底层数组长期滞留。
		keep := o.records[len(o.records)/4:] // records 按 CreatedAt 升序，淘汰最老 1/4
		o.records = append([]TokenNameRecord(nil), keep...)
	}
	// 保持 CreatedAt 升序插入（正常路径是时间递增；乱序时做一次插入位置修正）。
	if n := len(o.records); n > 0 && r.CreatedAt < o.records[n-1].CreatedAt {
		i := n
		for i > 0 && o.records[i-1].CreatedAt > r.CreatedAt {
			i--
		}
		o.records = append(o.records, TokenNameRecord{})
		copy(o.records[i+1:], o.records[i:])
		o.records[i] = r
		return
	}
	o.records = append(o.records, r)
}

// Seed 在启动期灌入最近历史名字（只读 DB，不写），避免冷启动时观察器为空。
// LoadRecentTokenNames 返回的是 id DESC（新→旧），这里必须按 CreatedAt 升序
// 重排并只保留时间窗口内的记录：否则逆序会让 Observe 淘汰掉最新数据，
// 且跨数周的历史会把同模板的新刷号簇撑出时间窗口而整簇丢弃。
func (o *TokenNameObserver) Seed(records []TokenNameRecord) {
	cp := append([]TokenNameRecord(nil), records...)
	sort.SliceStable(cp, func(i, j int) bool { return cp[i].CreatedAt < cp[j].CreatedAt })
	windowSec := int64(o.cfg.Window.Seconds())
	now := time.Now().Unix()
	kept := make([]TokenNameRecord, 0, len(cp))
	for _, r := range cp {
		if r.CreatedAt > 0 && now-r.CreatedAt > windowSec {
			continue
		}
		kept = append(kept, r)
	}
	if len(kept) > o.cap {
		kept = kept[len(kept)-o.cap:]
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	o.records = kept
}

// Report 返回当前可疑模板簇（只读，默认只用于 shadow 展示）。
func (o *TokenNameObserver) Report() []TokenNameTemplate {
	o.mu.Lock()
	cp := append([]TokenNameRecord(nil), o.records...)
	cfg := o.cfg // 一并复制到锁内
	o.mu.Unlock()
	return DetectTokenNameClusters(cp, cfg)
}

// ── 保护信号批量预取（避免 N+1）──

// TokenNameProtectedSet 一次查完一批用户的保护信号。
// 两次查询（users + top_ups）替代逐用户 2 次查询；查询失败按「不保护」保守处理
// （只影响 shadow 报表的簇筛选，不产生任何处置）。
func TokenNameProtectedSet(userIDs []int) map[int]bool {
	out := make(map[int]bool, len(userIDs))
	uniq := make([]int, 0, len(userIDs))
	seen := map[int]bool{}
	for _, id := range userIDs {
		if id > 0 && !seen[id] {
			seen[id] = true
			uniq = append(uniq, id)
		}
	}
	if len(uniq) == 0 || model.DB == nil {
		return out
	}
	var users []struct {
		Id           int    `gorm:"column:id"`
		Email        string `gorm:"column:email"`
		RequestCount int    `gorm:"column:request_count"`
		Role         int    `gorm:"column:role"`
	}
	if err := model.DB.Table("users").
		Select("id, email, request_count, role").
		Where("id IN ?", uniq).Scan(&users).Error; err == nil {
		for _, u := range users {
			// 只把「真实消耗成规模 / 高权限」视为保护，单有邮箱或发过 1 次请求
			// 不足以豁免 —— 刷号账号也能补齐邮箱、也能用赠送额度发一个请求。
			if u.RequestCount >= 50 || u.Role > common.RoleCommonUser {
				out[u.Id] = true
			}
		}
	}
	var paid []struct {
		UserId int `gorm:"column:user_id"`
	}
	if err := model.DB.Table("top_ups").
		Select("DISTINCT user_id").
		Where("user_id IN ? AND status = ?", uniq, common.TopUpStatusSuccess).
		Scan(&paid).Error; err == nil {
		for _, p := range paid {
			out[p.UserId] = true
		}
	}
	return out
}

// TokenNameUserProtectedFor 供 controller 在观察单条时判定保护信号（只读）。
func TokenNameUserProtectedFor(userId int) bool {
	return TokenNameProtectedSet([]int{userId})[userId]
}

// LoadRecentTokenNames 从 DB 只读拉取最近的令牌名（不写、不改）。
// 只取 user_id/name/created_time 三列，绝不读 key；保护信号批量预取。
func LoadRecentTokenNames(limit int) ([]TokenNameRecord, error) {
	if limit <= 0 || limit > 5000 {
		limit = 1000
	}
	var rows []struct {
		UserId      int    `gorm:"column:user_id"`
		Name        string `gorm:"column:name"`
		CreatedTime int64  `gorm:"column:created_time"`
	}
	err := model.DB.Table("tokens").
		Select("user_id, name, created_time").
		Where("deleted_at IS NULL AND name <> ''").
		Order("id DESC").Limit(limit).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	ids := make([]int, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.UserId)
	}
	protected := TokenNameProtectedSet(ids)
	out := make([]TokenNameRecord, 0, len(rows))
	for _, r := range rows {
		out = append(out, TokenNameRecord{
			UserID: r.UserId, Name: r.Name, CreatedAt: r.CreatedTime,
			Protected: protected[r.UserId],
		})
	}
	return out, nil
}
