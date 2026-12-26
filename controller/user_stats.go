// ============================================================================
// spec 065 · 用户统计（重构：时间段 × 粒度）
// ============================================================================
//
// ## 老板需求（本轮）
//
// 「时间段需要能够选择一天、一周、一个月、一年；
//
//	粒度可以选按小时、按天、按周、按月」
//
// 「新增用户统计不太准确，为什么我这显示一天增加 200 多个用户？」
//
// ## 原实现的根因（实证）
//
// 旧版**只有「粒度」，窗口长度是硬编码的**：day=30 桶=30 天、
// hour=24、week=12、month=12、year=5。
// 而 `overview.new_users` 是「整个窗口内新增总数」。
// 站上 231 个用户**全部**在 2026-10-07 之后注册，于是
// `granularity=day`（实际 30 天窗口）显示 231 —— 老板看到的就是
// 「一天增加 200 多个用户」。
//
// **不是数据错，是口径错：缺「时间段」维度，day 被当成了「一天」。**
// 本版把 **时间段（range）** 与 **粒度（granularity）** 彻底拆开。
//
// ## 设计
//
//   - `range`：1d / 1w / 1m / 1y → 决定窗口长度（`new_users` 的口径跟着它走）
//   - `granularity`：hour / day / week / month → 决定分桶大小
//   - **自由组合 + 桶数兜底**：桶数不在 [2, 200] 时自动沿
//     「小时→天→周→月」移动一格，保证曲线始终可读（例如
//     `1d × month` 只有 1 个点 → 自动降到 hour = 24 个点；
//     `1y × hour` 有 8760 个点 → 自动升到 week = 52 个点）。
//   - **零新增存储**：不加表、不加列、不做预计算缓存，全部按需实时聚合。
//     （users 231 行 / logs 8 万行，聚合是毫秒级。）
//
// ## 时区（本轮修的真实缺陷）
//
// 旧注释写「按进程本地时区（容器 TZ=Asia/Shanghai）」，但实测
// **生产容器 new-official 根本没有 TZ 环境变量**（只有 test 有）→ 走 UTC，
// 「天/周/月」边界整体偏 8 小时。
//
// 现在**不依赖容器环境**：显式解析（`TZ` 优先，兜底固定 +8）。
// 中国没有夏令时，固定 +8 偏移完全正确。
//
// ## 为什么不在 SQL 里 GROUP BY 时间
//
// Postgres 的 `to_timestamp` 走 UTC，会让「今天」偏到昨天 08:00（spec 044 踩过）。
// 取原始行到 Go 侧按**显式时区**分桶，边界完全可控。
package controller

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// ----------------------------------------------------------------------------
// 时区
// ----------------------------------------------------------------------------

// userStatsLocation 分桶用的时区。
//
// 优先读环境变量 TZ；拿不到或非法时**兜底固定 +8**（中国无夏令时）。
// 这样即使容器忘了配 TZ（生产就漏了），分桶边界依然正确 —— spec 065。
func userStatsLocation() *time.Location {
	if tz := strings.TrimSpace(os.Getenv("TZ")); tz != "" {
		if loc, err := time.LoadLocation(tz); err == nil {
			return loc
		}
	}
	return time.FixedZone("CST", 8*60*60)
}

// ----------------------------------------------------------------------------
// 粒度
// ----------------------------------------------------------------------------

// userStatsGranularity 一种时间粒度。
type userStatsGranularity struct {
	// Id 对外标识（前端切换器用）
	Id string
	// BucketStart 返回某个时刻所属桶的起点（沿用传入时刻的时区）
	BucketStart func(t time.Time) time.Time
	// Next 返回下一个桶的起点
	Next func(t time.Time) time.Time
	// Label 桶的展示标签
	Label func(t time.Time) string
}

// userStatsGranularityOrder 从细到粗 —— 桶数兜底时按这个顺序移动。
var userStatsGranularityOrder = []string{"hour", "day", "week", "month"}

var userStatsGranularities = map[string]userStatsGranularity{
	"hour": {
		Id: "hour",
		BucketStart: func(t time.Time) time.Time {
			return t.Truncate(time.Hour)
		},
		Next:  func(t time.Time) time.Time { return t.Add(time.Hour) },
		Label: func(t time.Time) string { return t.Format("01-02 15:04") },
	},
	"day": {
		Id: "day",
		BucketStart: func(t time.Time) time.Time {
			y, m, d := t.Date()
			return time.Date(y, m, d, 0, 0, 0, 0, t.Location())
		},
		Next:  func(t time.Time) time.Time { return t.AddDate(0, 0, 1) },
		Label: func(t time.Time) string { return t.Format("01-02") },
	},
	"week": {
		Id: "week",
		BucketStart: func(t time.Time) time.Time {
			// 以周一为一周起点（中国习惯）。Go 的 Weekday 里 Sunday=0，
			// 所以周日要算作上一周的末尾。
			wd := int(t.Weekday())
			if wd == 0 {
				wd = 7
			}
			y, m, d := t.Date()
			base := time.Date(y, m, d, 0, 0, 0, 0, t.Location())
			return base.AddDate(0, 0, -(wd - 1))
		},
		Next:  func(t time.Time) time.Time { return t.AddDate(0, 0, 7) },
		Label: func(t time.Time) string { return t.Format("01-02") },
	},
	"month": {
		Id: "month",
		BucketStart: func(t time.Time) time.Time {
			y, m, _ := t.Date()
			return time.Date(y, m, 1, 0, 0, 0, 0, t.Location())
		},
		Next:  func(t time.Time) time.Time { return t.AddDate(0, 1, 0) },
		Label: func(t time.Time) string { return t.Format("2006-01") },
	},
}

// ----------------------------------------------------------------------------
// 时间段
// ----------------------------------------------------------------------------

// userStatsRange 一段时间段。
//
// ★ 用「自然日天数」而不是「滚动小时数」（spec 065 修正）：
// 端到端实测发现，若按 `now - 24h` 取窗口，1d 会把「昨天 17:00 到今天 17:00」
// 全算进来（84 人），而老板的心智是「**今天**增加了多少」（47 人）。
// 所以窗口起点一律**对齐到本地自然日 00:00**：
//
//	1d → 今天 00:00
//	1w → 今天 00:00 往前推 6 天
//	1m → 往前推 29 天
//	1y → 往前推 364 天
type userStatsRange struct {
	Id string
	// Days 覆盖的自然日天数（含今天）
	Days int
}

var userStatsRanges = map[string]userStatsRange{
	"1d": {Id: "1d", Days: 1},
	"1w": {Id: "1w", Days: 7},
	"1m": {Id: "1m", Days: 30},
	"1y": {Id: "1y", Days: 365},
}

// userStatsDefaultRange 默认时间段：一个月（覆盖绝大多数查看场景）。
const userStatsDefaultRange = "1m"

// 桶数兜底区间。太少（1 个点）画不出趋势；太多（>200）前端挤成一团。
const (
	userStatsMinBuckets = 2
	userStatsMaxBuckets = 200
)

func normalizeUserStatsRange(raw string) userStatsRange {
	if r, ok := userStatsRanges[strings.ToLower(strings.TrimSpace(raw))]; ok {
		return r
	}
	return userStatsRanges[userStatsDefaultRange]
}

// normalizeUserStatsGranularity 归一粒度参数（白名单，非法回退 day）。
func normalizeUserStatsGranularity(raw string) userStatsGranularity {
	if g, ok := userStatsGranularities[strings.ToLower(strings.TrimSpace(raw))]; ok {
		return g
	}
	return userStatsGranularities["day"]
}

// userStatsBucketStartAt 返回 `from` 之前的一个桶起点（用于回溯计数）。
func userStatsBucketStartAt(g userStatsGranularity, from time.Time) time.Time {
	return g.BucketStart(from.Add(-time.Second))
}

// countUserStatsBuckets 统计 [windowStart, from] 区间内该粒度的桶数。
//
// 上限 userStatsMaxBuckets*4 只是防御性护栏（避免粒度/时长组合异常时死循环），
// 正常永远走不到。
func countUserStatsBuckets(g userStatsGranularity, from time.Time, windowStart time.Time) int {
	n := 0
	cursor := g.BucketStart(from)
	for i := 0; i < userStatsMaxBuckets*4; i++ {
		if cursor.Before(windowStart) {
			break
		}
		n++
		cursor = userStatsBucketStartAt(g, cursor)
	}
	return n
}

// resolveUserStatsGranularity 在「用户选的粒度」基础上做桶数兜底。
//
// 老板要的是「时间段 × 粒度自由组合」，但有些组合没有意义：
//
//	1d × month → 只有 1 个桶（画不出趋势）→ 自动降到 hour（24 个点）
//	1y × hour  → 8760 个桶（前端糊成一片）→ 自动升到 week（52 个点）
//
// 所以：桶数 > 上限就往粗走、< 下限就往细走，直到落进 [2,200]；
// 已经在两端仍不满足时就用当前这个（保证一定有结果）。
func resolveUserStatsGranularity(
	desired userStatsGranularity,
	windowStart time.Time,
	now time.Time,
) userStatsGranularity {
	idx := 0
	for i, id := range userStatsGranularityOrder {
		if id == desired.Id {
			idx = i
			break
		}
	}
	for {
		g := userStatsGranularities[userStatsGranularityOrder[idx]]
		n := countUserStatsBuckets(g, now, windowStart)
		switch {
		case n > userStatsMaxBuckets && idx < len(userStatsGranularityOrder)-1:
			idx++ // 太细 → 更粗
		case n < userStatsMinBuckets && idx > 0:
			idx-- // 太粗 → 更细
		default:
			return g
		}
	}
}

// ----------------------------------------------------------------------------
// 原始行短时缓存
// ----------------------------------------------------------------------------

// userStatsLogRow 活跃日志行（type=consume）。
type userStatsLogRow struct {
	CreatedAt int64 `gorm:"column:created_at"`
	UserId    int   `gorm:"column:user_id"`
}

type userStatsRowsCacheEntry struct {
	At        time.Time
	NewUsers  []int64
	Logs      []userStatsLogRow
	Checkins  []int64
	LoadedCkn bool
}

var userStatsRowsCache = struct {
	sync.Mutex
	entries map[int64]*userStatsRowsCacheEntry
}{entries: make(map[int64]*userStatsRowsCacheEntry)}

// userStatsRowsCacheTTL 只用于「一次页面加载内」复用：all=1 会按 4 个时间窗
// 各调用一次，同一窗口内的 4 个粒度共享同一次日志扫描。
const userStatsRowsCacheTTL = 5 * time.Second

// loadUserStatsRows 读取某时间窗内的新增用户、消费日志与签到时间（带 5 秒缓存）。
func loadUserStatsRows(since int64) ([]int64, []userStatsLogRow, []int64, error) {
	userStatsRowsCache.Lock()
	entry, ok := userStatsRowsCache.entries[since]
	if ok && time.Since(entry.At) > userStatsRowsCacheTTL {
		ok = false
	}
	userStatsRowsCache.Unlock()
	if ok {
		return entry.NewUsers, entry.Logs, entry.Checkins, nil
	}

	var newUsers []int64
	if err := model.DB.Raw(
		`SELECT created_at FROM users WHERE deleted_at IS NULL AND created_at >= ?`,
		since,
	).Scan(&newUsers).Error; err != nil {
		return nil, nil, nil, err
	}
	var logs []userStatsLogRow
	if err := model.DB.Raw(
		`SELECT created_at, user_id FROM logs WHERE type = ? AND created_at >= ?`,
		model.LogTypeConsume, since,
	).Scan(&logs).Error; err != nil {
		return nil, nil, nil, err
	}
	var checkins []int64
	if err := model.DB.Raw(
		`SELECT created_at FROM checkins WHERE created_at >= ?`,
		since,
	).Scan(&checkins).Error; err != nil {
		common.SysError("user stats: checkin series failed: " + err.Error())
		checkins = []int64{}
	}

	fresh := &userStatsRowsCacheEntry{
		At: time.Now(), NewUsers: newUsers, Logs: logs, Checkins: checkins, LoadedCkn: true,
	}
	userStatsRowsCache.Lock()
	userStatsRowsCache.entries[since] = fresh
	userStatsRowsCache.Unlock()
	return newUsers, logs, checkins, nil
}

// hourlyCache 30 天按小时活跃统计的短时缓存（all=1 时 16 个组合共用一次）。
var hourlyCache = struct {
	sync.Mutex
	at    time.Time
	since int64
	data  []int
}{}

func hourlyActiveCountsCached(since int64) ([]int, error) {
	hourlyCache.Lock()
	if hourlyCache.data != nil && hourlyCache.since == since &&
		time.Since(hourlyCache.at) <= userStatsRowsCacheTTL {
		data := hourlyCache.data
		hourlyCache.Unlock()
		return data, nil
	}
	hourlyCache.Unlock()

	data, err := hourlyActiveCounts(since)
	if err != nil {
		return nil, err
	}
	hourlyCache.Lock()
	hourlyCache.at, hourlyCache.since, hourlyCache.data = time.Now(), since, data
	hourlyCache.Unlock()
	return data, nil
}

// ----------------------------------------------------------------------------
// 返回结构
// ----------------------------------------------------------------------------

// userStatsOverview 总览指标（只保留「用户 / 活跃」维度）。
type userStatsOverview struct {
	TotalUsers  int64   `json:"total_users"`
	Enabled     int64   `json:"enabled"`
	Disabled    int64   `json:"disabled"`
	NeverLogin  int64   `json:"never_login"`
	NewUsers    int64   `json:"new_users"`    // ★ 所选「时间段」内新增
	ActiveUsers int64   `json:"active_users"` // 所选「时间段」内活跃（去重）
	ActiveRate  float64 `json:"active_rate"`  // 活跃用户 / 总用户
	// AvgHourlyActive 30 天内「平均每小时活跃人数」（按 720 个小时算，空档算 0）
	AvgHourlyActive float64 `json:"avg_hourly_active"`
	// AvgDailyActive 30 天内「平均每天活跃人数」
	AvgDailyActive float64 `json:"avg_daily_active"`
	// ActiveRate30d 30 天活跃率 = 平均每小时活跃人数 / 总用户数
	//
	// 老板原话：「活跃率，你这 30 天……按你每一个小时的，然后最后去取平均值」。
	// 口径固定按小时（不受 range/granularity 影响）—— spec 059 定下，本轮保留。
	ActiveRate30d float64 `json:"active_rate_30d"`
	// WindowHours 30 天口径实际覆盖的小时数
	WindowHours int `json:"window_hours"`
	// PreDeleted 预删除标记账号数（并入用户统计）
	PreDeleted int64 `json:"pre_deleted"`
	// Banned 封禁（禁用）账号数
	Banned int64 `json:"banned"`
}

// userStatsSeriesPoint 序列的一个点（含新增、活跃、签到三个指标）。
type userStatsSeriesPoint struct {
	Label       string `json:"label"`
	Ts          int64  `json:"ts"`
	NewUsers    int64  `json:"new_users"`
	ActiveUsers int64  `json:"active_users"`
	// Checkins 该桶内的签到次数（spec 072）
	Checkins int64 `json:"checkins"`
}

// userStatsCheckin 签到统计（spec 072）。
//
// ★ 口径：`checkins` 表有唯一索引 (user_id, checkin_date) → **一人一天最多一条**，
// 所以「今日签到人数」与「今日签到次数」在**同一天内**必然相等；
// 但跨天累计的**次数**会大于**人数**（同一人天天签会被计多次）。
// 因此两个口径都给出，别让老板以为算错了。
type userStatsCheckin struct {
	// Enabled 签到功能总开关（关掉时前端不显示这组卡片）
	Enabled bool `json:"enabled"`
	// TodayUsers 今日签到人数（去重）
	TodayUsers int64 `json:"today_users"`
	// TodayCount 今日签到次数
	TodayCount int64 `json:"today_count"`
	// MonthUsers 本月（自然月，1 号到今天）签到人数
	MonthUsers int64 `json:"month_users"`
	// MonthCount 本月签到次数
	MonthCount int64 `json:"month_count"`
	// TotalCount 建站以来累计签到次数
	TotalCount int64 `json:"total_count"`
}

// userStatsGroupRow 分组分布。
type userStatsGroupRow struct {
	Group string `json:"group"`
	Count int64  `json:"count"`
}

// userStatsRoleRow 角色分布。
type userStatsRoleRow struct {
	Role  int   `json:"role"`
	Count int64 `json:"count"`
}

// userStatsResponse 完整响应体。
// userStatsFlaggedUser 预删除 / 封禁账号及其邀请者，用于统计页关系图。
type userStatsFlaggedUser struct {
	Id              int    `json:"id"`
	Username        string `json:"username"`
	InviterId       int    `json:"inviter_id"`
	InviterUsername string `json:"inviter_username"`
	Status          int    `json:"status"`
	PreDeleted      int    `json:"pre_deleted"`
	Clawback        int    `json:"invitee_quota_at_signup"`
	PreDeleteAt     int64  `json:"pre_delete_at"`
}

// userStatsInviteNode 邀请关系图节点（含多层邀请链）。
type userStatsInviteNode struct {
	Id          int    `json:"id"`
	Username    string `json:"username"`
	InviterId   int    `json:"inviter_id"`
	Status      int    `json:"status"`
	PreDeleted  int    `json:"pre_deleted"`
	CreatedAt   int64  `json:"created_at"`
	LastLoginAt int64  `json:"last_login_at"`
}

type userStatsResponse struct {
	Overview userStatsOverview `json:"overview"`
	// Checkin 签到统计（spec 072）
	Checkin userStatsCheckin `json:"checkin"`
	// Range 实际生效的时间段（spec 065）
	Range string `json:"range"`
	// Granularity 实际生效的粒度（可能因桶数兜底与请求值不同）
	Granularity string `json:"granularity"`
	// RequestedGranularity 前端请求的粒度（用于前端提示「已自动调整」）
	RequestedGranularity string                 `json:"requested_granularity"`
	Buckets              int                    `json:"buckets"`
	Series               []userStatsSeriesPoint `json:"series"`
	ByGroup              []userStatsGroupRow    `json:"by_group"`
	ByRole               []userStatsRoleRow     `json:"by_role"`
	PreDeletedUsers      []userStatsFlaggedUser `json:"pre_deleted_users"`
	RiskAccounts         []userStatsFlaggedUser `json:"risk_accounts"`
	InviteGraph          []userStatsInviteNode  `json:"invite_graph"`
	GeneratedAt          int64                  `json:"generated_at"`
}

// userStatsActiveWindow 30 天活跃率口径的窗口（小时）。
const userStatsActiveWindowHours = 30 * 24

// ----------------------------------------------------------------------------
// Handler
// ----------------------------------------------------------------------------

// GetUserStats 用户统计（**仅 root**，路由层 middleware.RootAuth() 已拦截）。
//
// 查询参数：
//
//	range=1d|1w|1m|1y        时间段（默认 1m）
//	summary=1 只返回用户增长与活跃趋势，不计算完整报表
//	granularity=hour|day|week|month  粒度（默认 day）
//
// 只读、无副作用。同一 (range, granularity) 的响应缓存 60 秒，
// 避免 Users 页每次进入都扫一遍 30 天日志（实测 1.5~5 秒）。
func GetUserStats(c *gin.Context) {
	// all=1：一次性返回全部「时间段 × 粒度」组合，前端切换时零请求、零闪烁。
	if c.Query("all") == "1" {
		serveAllUserStats(c)
		return
	}
	r := normalizeUserStatsRange(c.DefaultQuery("range", userStatsDefaultRange))
	requested := normalizeUserStatsGranularity(c.DefaultQuery("granularity", "day"))
	cacheKey := r.Id + "|" + requested.Id
	summary := c.Query("summary") == "1"
	if summary {
		cacheKey += "|summary"
	}
	if cached, ok := getUserStatsCached(cacheKey); ok {
		c.Data(http.StatusOK, "application/json; charset=utf-8", cached)
		return
	}

	// ★ 分桶时区：显式解析，不依赖容器 TZ（spec 065）
	loc := userStatsLocation()
	now := time.Now().In(loc)
	// ★ 窗口起点对齐到本地自然日 00:00（见 userStatsRange 注释）
	todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
	windowStart := todayStart.AddDate(0, 0, -(r.Days - 1))

	g := resolveUserStatsGranularity(requested, windowStart, now)

	resp := userStatsResponse{
		Range:                r.Id,
		Granularity:          g.Id,
		RequestedGranularity: requested.Id,
		GeneratedAt:          common.GetTimestamp(),
	}

	// ---- 建骨架（从 windowStart 起，含空桶，点数恒定）----
	// 注意：第一个桶可能早于 windowStart 时长边界（桶是对齐的），
	// 这样首桶与其余桶等宽，曲线不会被截断成「半格」。
	firstBucket := g.BucketStart(windowStart)
	series := make([]userStatsSeriesPoint, 0, userStatsMaxBuckets)
	indexOf := make(map[int64]int, userStatsMaxBuckets)
	cursor := firstBucket
	for range userStatsMaxBuckets * 4 {
		if cursor.After(now) {
			break
		}
		series = append(series, userStatsSeriesPoint{
			Label: g.Label(cursor),
			Ts:    cursor.Unix(),
		})
		indexOf[cursor.Unix()] = len(series) - 1
		cursor = g.Next(cursor)
	}
	resp.Buckets = len(series)

	if summary {
		resp.Series = series
		if err := loadUserGrowth(c, &resp, windowStart.Unix(), cursor.Unix()); err != nil {
			common.ApiError(c, err)
			return
		}
		writeUserStats(c, cacheKey, gin.H{
			"overview": gin.H{
				"total_users":  resp.Overview.TotalUsers,
				"new_users":    resp.Overview.NewUsers,
				"active_users": resp.Overview.ActiveUsers,
				"active_rate":  resp.Overview.ActiveRate,
			},
			"series":      series,
			"granularity": g.Id,
		})
		return
	}

	// ---- 1) 总览：一条 SQL 聚合 ----
	tsNow := common.GetTimestamp()
	// 对齐到整小时：all=1 的 16 次调用共享同一份 30 天日志扫描。
	since30d := (tsNow - int64(userStatsActiveWindowHours)*3600) / 3600 * 3600

	overviewSQL := `
SELECT
  COUNT(*)                                                                      AS total_users,
  COALESCE(SUM(CASE WHEN status = ? THEN 1 ELSE 0 END), 0)                      AS enabled,
  COALESCE(SUM(CASE WHEN status <> ? THEN 1 ELSE 0 END), 0)                     AS disabled,
  COALESCE(SUM(CASE WHEN COALESCE(last_login_at, 0) = 0 THEN 1 ELSE 0 END), 0)  AS never_login
FROM users
WHERE deleted_at IS NULL`
	if err := model.DB.Raw(overviewSQL,
		common.UserStatusEnabled, common.UserStatusEnabled,
	).Scan(&resp.Overview).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	resp.Overview.Banned = resp.Overview.Disabled
	// 预删除账号并入统计（独立计数，不重复计入 enabled/disabled 之外的口径）。
	_ = model.DB.Raw(`SELECT COUNT(*) FROM users WHERE deleted_at IS NULL AND pre_deleted = 1`).
		Scan(&resp.Overview.PreDeleted)

	windowStartUnix := windowStart.Unix()

	// ---- 2) 取原始行（新增用户 + 活跃日志），Go 侧分桶 ----
	newUserTimes, logRows, checkinTimes, err := loadUserStatsRows(windowStartUnix)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	// 桶内活跃用户去重集合
	activeSets := make([]map[int]struct{}, len(series))

	bucketIdx := func(ts int64) (int, bool) {
		start := g.BucketStart(time.Unix(ts, 0).In(loc)).Unix()
		i, ok := indexOf[start]
		return i, ok
	}

	for _, ts := range newUserTimes {
		if i, ok := bucketIdx(ts); ok {
			series[i].NewUsers++
		}
	}
	for _, row := range logRows {
		i, ok := bucketIdx(row.CreatedAt)
		if !ok {
			continue
		}
		if activeSets[i] == nil {
			activeSets[i] = make(map[int]struct{})
		}
		activeSets[i][row.UserId] = struct{}{}
	}
	for i, set := range activeSets {
		series[i].ActiveUsers = int64(len(set))
	}

	// ---- 4) 窗口内汇总 ----
	//
	// ★ 新用户可以直接把各桶相加（一个用户只在一个桶里「新建」）。
	//
	// ★★ 活跃用户**不能**把各桶相加 —— 同一用户在 N 个桶里活跃会被计 N 次，
	//    窗口跨度越大越离谱（实测 30 天窗口下活跃数 > 总用户数）。
	//    正确口径是「窗口内**去重**的活跃人数」。
	var winNew int64
	for i := range series {
		winNew += series[i].NewUsers
	}
	windowActive := make(map[int]struct{}, len(logRows))
	for _, row := range logRows {
		if _, ok := bucketIdx(row.CreatedAt); ok {
			windowActive[row.UserId] = struct{}{}
		}
	}
	// ---- 4.5) 每个桶内的签到次数（spec 072）----
	// 失败只记日志、不打断整页（例如签到表还没建）。
	for _, ts := range checkinTimes {
		if i, ok := bucketIdx(ts); ok {
			series[i].Checkins++
		}
	}

	resp.Overview.NewUsers = winNew
	resp.Overview.ActiveUsers = int64(len(windowActive))
	resp.Series = series

	// ---- 5) 活跃率 ----
	if resp.Overview.TotalUsers > 0 {
		resp.Overview.ActiveRate = round4(
			float64(resp.Overview.ActiveUsers) / float64(resp.Overview.TotalUsers))
	}

	// 30 天口径：按小时分桶（720 桶），空档算 0，取平均。
	hourlyActive, err := hourlyActiveCountsCached(since30d)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	totalHourly := 0
	for _, cnt := range hourlyActive {
		totalHourly += cnt
	}
	resp.Overview.WindowHours = userStatsActiveWindowHours
	if userStatsActiveWindowHours > 0 {
		resp.Overview.AvgHourlyActive = round4(
			float64(totalHourly) / float64(userStatsActiveWindowHours))
	}
	resp.Overview.AvgDailyActive = round4(resp.Overview.AvgHourlyActive * 24)
	if resp.Overview.TotalUsers > 0 {
		resp.Overview.ActiveRate30d = round4(
			resp.Overview.AvgHourlyActive / float64(resp.Overview.TotalUsers))
	}

	// ---- 6) 分组 / 角色分布 ----
	// `group` 是 PostgreSQL 保留字：必须用表别名限定 + 双引号（spec 054 的坑）。
	groupSQL := `
SELECT COALESCE(NULLIF(u."group", ''), 'default') AS "group", COUNT(*) AS count
FROM users AS u
WHERE u.deleted_at IS NULL
GROUP BY COALESCE(NULLIF(u."group", ''), 'default')
ORDER BY count DESC`
	if err := model.DB.Raw(groupSQL).Scan(&resp.ByGroup).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	if resp.ByGroup == nil {
		resp.ByGroup = []userStatsGroupRow{}
	}

	roleSQL := `SELECT role, COUNT(*) AS count FROM users WHERE deleted_at IS NULL GROUP BY role ORDER BY count DESC`
	if err := model.DB.Raw(roleSQL).Scan(&resp.ByRole).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	if resp.ByRole == nil {
		resp.ByRole = []userStatsRoleRow{}
	}

	// ---- 7) 签到统计（spec 072）----
	//
	// checkin_date 是**本地时区**的 YYYY-MM-DD（model/checkin.go），
	// 所以「今天」「本月」都用同一套 loc 算出来的字符串比较。
	// 任何查询失败都降级为 0（不让签到表的问题把整页拖垮）。
	resp.Checkin.Enabled = operation_setting.GetCheckinSetting().Enabled
	todayStr := todayStart.Format("2006-01-02")
	monthStartStr := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, loc).Format("2006-01-02")

	type checkinAgg struct {
		Users int64 `gorm:"column:users"`
		Cnt   int64 `gorm:"column:cnt"`
	}
	var todayAgg, monthAgg, totalAgg checkinAgg
	checkinQueries := []struct {
		sql  string
		args []any
		dst  *checkinAgg
	}{
		{
			`SELECT COUNT(DISTINCT user_id) AS users, COUNT(*) AS cnt FROM checkins WHERE checkin_date = ?`,
			[]any{todayStr}, &todayAgg,
		},
		{
			`SELECT COUNT(DISTINCT user_id) AS users, COUNT(*) AS cnt FROM checkins WHERE checkin_date >= ? AND checkin_date <= ?`,
			[]any{monthStartStr, todayStr}, &monthAgg,
		},
		{`SELECT COUNT(*) AS cnt FROM checkins`, nil, &totalAgg},
	}
	checkinOK := true
	for _, q := range checkinQueries {
		if err := model.DB.Raw(q.sql, q.args...).Scan(q.dst).Error; err != nil {
			common.SysError("user stats: checkin aggregation failed: " + err.Error())
			checkinOK = false
			break
		}
	}
	if checkinOK {
		resp.Checkin.TodayUsers = todayAgg.Users
		resp.Checkin.TodayCount = todayAgg.Cnt
		resp.Checkin.MonthUsers = monthAgg.Users
		resp.Checkin.MonthCount = monthAgg.Cnt
		resp.Checkin.TotalCount = totalAgg.Cnt
	}

	// ---- 8) 预删除 / 封禁账号 + 邀请者（关系图数据）----
	flaggedSQL := `
SELECT u.id, u.username, u.inviter_id,
       COALESCE(i.username, '') AS inviter_username,
       u.status, u.pre_deleted, u.invitee_quota_at_signup, u.pre_delete_at
FROM users AS u
LEFT JOIN users AS i ON i.id = u.inviter_id
WHERE u.deleted_at IS NULL
  AND (u.pre_deleted = 1 OR (u.status <> ? AND u.inviter_id > 0))
ORDER BY u.pre_deleted DESC, u.id DESC
LIMIT 500`
	if err := model.DB.Raw(flaggedSQL, common.UserStatusEnabled).
		Scan(&resp.RiskAccounts).Error; err != nil {
		common.SysError("user stats: flagged accounts failed: " + err.Error())
	}
	if resp.RiskAccounts == nil {
		resp.RiskAccounts = []userStatsFlaggedUser{}
	}
	preDeleted := make([]userStatsFlaggedUser, 0, len(resp.RiskAccounts))
	for _, u := range resp.RiskAccounts {
		if u.PreDeleted == 1 {
			preDeleted = append(preDeleted, u)
		}
	}
	resp.PreDeletedUsers = preDeleted

	// ---- 9) 完整邀请森林（支持 A→B→C 多层链路，前端据此绘制关系图）----
	inviteGraphSQL := `
SELECT u.id, u.username, u.inviter_id, u.status, u.pre_deleted, u.created_at, COALESCE(u.last_login_at, 0) AS last_login_at
FROM users AS u
WHERE u.deleted_at IS NULL
  AND (u.inviter_id > 0 OR u.id IN (SELECT DISTINCT inviter_id FROM users WHERE inviter_id > 0 AND deleted_at IS NULL))
ORDER BY u.id
LIMIT 2000`
	if err := model.DB.Raw(inviteGraphSQL).Scan(&resp.InviteGraph).Error; err != nil {
		common.SysError("user stats: invite graph failed: " + err.Error())
	}
	if resp.InviteGraph == nil {
		resp.InviteGraph = []userStatsInviteNode{}
	}

	writeUserStats(c, cacheKey, resp)
}

// 用户管理页只展示注册和活跃趋势。按 Go 计算的本地日历边界分桶，
// 每个用户每桶最多返回一行，跨桶再去重得到整个窗口的活跃人数。
func loadUserGrowth(c *gin.Context, resp *userStatsResponse, start, end int64) error {
	ctx := c.Request.Context()
	if err := model.DB.WithContext(ctx).Model(&model.User{}).Count(&resp.Overview.TotalUsers).Error; err != nil {
		return err
	}
	var registrations []int64
	if err := model.DB.WithContext(ctx).Model(&model.User{}).Where("created_at >= ? AND created_at < ?", start, end).Pluck("created_at", &registrations).Error; err != nil {
		return err
	}
	resp.Overview.NewUsers = int64(len(registrations))
	for _, ts := range registrations {
		i := sort.Search(len(resp.Series), func(i int) bool { return resp.Series[i].Ts > ts })
		resp.Series[i-1].NewUsers++
	}
	// 等长桶用整数时间差；月份和夏令时切换日使用真实边界。
	width := end - resp.Series[len(resp.Series)-1].Ts
	bucket := "(created_at - ?) / ?"
	// MySQL / 会在桶末尾把小数舍入进下一个桶。
	if common.UsingLogDatabase(common.DatabaseTypeMySQL) {
		bucket = "(created_at - ?) DIV ?"
	} else if common.UsingLogDatabase(common.DatabaseTypeClickHouse) {
		bucket = "intDiv(created_at - ?, ?)"
	}
	args := []any{resp.Series[0].Ts, width}
	for i, point := range resp.Series {
		if point.Ts == resp.Series[0].Ts+int64(i)*width {
			continue
		}
		var expr strings.Builder
		expr.WriteString("CASE ")
		args = nil
		for j, next := range resp.Series[1:] {
			fmt.Fprintf(&expr, "WHEN created_at < ? THEN %d ", j)
			args = append(args, next.Ts)
		}
		fmt.Fprintf(&expr, "ELSE %d END", len(resp.Series)-1)
		bucket = expr.String()
		break
	}
	rows, err := model.LOG_DB.WithContext(ctx).Model(&model.Log{}).
		Select("DISTINCT user_id, "+bucket+" AS bucket_idx", args...).
		Where("type = ? AND created_at >= ? AND created_at < ?", model.LogTypeConsume, start, end).Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	seen := make(map[int]struct{})
	for rows.Next() {
		var userID int
		var idx int
		if err := rows.Scan(&userID, &idx); err != nil {
			return err
		}
		if idx < 0 || idx >= len(resp.Series) {
			return fmt.Errorf("user stats: invalid bucket %d", idx)
		}
		resp.Series[idx].ActiveUsers++
		seen[userID] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	resp.Overview.ActiveUsers = int64(len(seen))
	if resp.Overview.TotalUsers > 0 {
		resp.Overview.ActiveRate = round4(float64(len(seen)) / float64(resp.Overview.TotalUsers))
	}
	return nil
}

func writeUserStats(c *gin.Context, cacheKey string, resp any) {
	raw, marshalErr := common.Marshal(gin.H{
		"success": true,
		"message": "",
		"data":    resp,
	})
	if marshalErr == nil {
		putUserStatsCache(cacheKey, raw)
		c.Data(http.StatusOK, "application/json; charset=utf-8", raw)
		return
	}
	common.ApiSuccess(c, resp)
}

// userStatsCache 缓存单组合 (range|granularity) 的完整响应体。
// Users 页每次进入都会请求统计；60 秒内重复打开/多人查看直接命中，
// 不再每次扫 30 天日志。口径按整小时对齐，60 秒缓存不会造成明显陈旧。
var userStatsCache = struct {
	mu      sync.Mutex
	entries map[string]struct {
		payload []byte
		expires time.Time
	}
}{entries: make(map[string]struct {
	payload []byte
	expires time.Time
})}

const userStatsCacheTTL = 60 * time.Second

func getUserStatsCached(key string) ([]byte, bool) {
	userStatsCache.mu.Lock()
	defer userStatsCache.mu.Unlock()
	entry, ok := userStatsCache.entries[key]
	if !ok || time.Now().After(entry.expires) || len(entry.payload) == 0 {
		return nil, false
	}
	return entry.payload, true
}

func putUserStatsCache(key string, payload []byte) {
	userStatsCache.mu.Lock()
	defer userStatsCache.mu.Unlock()
	userStatsCache.entries[key] = struct {
		payload []byte
		expires time.Time
	}{payload: payload, expires: time.Now().Add(userStatsCacheTTL)}
}

// serveAllUserStats 一次性构建全部 range × granularity 组合。
// 复用 GetUserStats 的完整聚合逻辑（通过内部 httptest 上下文），避免复制一份口径。
// userStatsAllCache 缓存「全部组合」的结果（spec 259）。
//
// 该端点会串行跑 16 次统计（4 个时间段 × 4 种粒度），每次都要扫日志表，
// 页面刷新一次就要几秒。统计口径按整小时对齐，所以同一小时内结果一致 ——
// 直接缓存 60 秒，重复打开/多人查看几乎瞬时返回。
var userStatsAllCache struct {
	mu      sync.Mutex
	key     int64
	payload []byte
	expires time.Time
}

const userStatsAllCacheTTL = 60 * time.Second

func serveAllUserStats(c *gin.Context) {
	// 缓存键按整小时对齐：与统计窗口口径一致，避免命中陈旧数据。
	cacheKey := common.GetTimestamp() / 3600 * 3600
	userStatsAllCache.mu.Lock()
	if userStatsAllCache.key == cacheKey &&
		time.Now().Before(userStatsAllCache.expires) &&
		len(userStatsAllCache.payload) > 0 {
		payload := userStatsAllCache.payload
		userStatsAllCache.mu.Unlock()
		c.Data(http.StatusOK, "application/json; charset=utf-8", payload)
		return
	}
	userStatsAllCache.mu.Unlock()

	type envelope struct {
		Success bool            `json:"success"`
		Data    json.RawMessage `json:"data"`
	}
	ranges := []string{"1d", "1w", "1m", "1y"}
	granularities := []string{"hour", "day", "week", "month"}

	// spec 259：16 个组合改为并行计算。
	// 原实现串行跑 16 次统计（每次都要扫日志表），页面首屏要等好几秒；
	// 各组合互不依赖，并行后耗时接近单个组合。
	type variantResult struct {
		key  string
		data json.RawMessage
		err  error
	}
	results := make([]variantResult, 0, len(ranges)*len(granularities))
	resultCh := make(chan variantResult, len(ranges)*len(granularities))
	var wg sync.WaitGroup
	for _, rg := range ranges {
		for _, gr := range granularities {
			wg.Add(1)
			go func(rangeID, granularityID string) {
				defer wg.Done()
				w := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(w)
				ctx.Request = httptest.NewRequest(http.MethodGet,
					"/api/user/stats?range="+rangeID+"&granularity="+granularityID, nil)
				GetUserStats(ctx)
				var parsed envelope
				if err := json.Unmarshal(w.Body.Bytes(), &parsed); err != nil || !parsed.Success || len(parsed.Data) == 0 {
					resultCh <- variantResult{key: rangeID + "|" + granularityID, err: err}
					return
				}
				resultCh <- variantResult{key: rangeID + "|" + granularityID, data: parsed.Data}
			}(rg, gr)
		}
	}
	wg.Wait()
	close(resultCh)

	variants := make(map[string]json.RawMessage, len(ranges)*len(granularities))
	for result := range resultCh {
		if result.err != nil || len(result.data) == 0 {
			common.ApiErrorMsg(c, "failed to build user stats variants")
			return
		}
		results = append(results, result)
		variants[result.key] = result.data
	}
	// 缓存原始响应体：结构包含 success/data，直接回写即可。
	raw, marshalErr := common.Marshal(gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"variants":     variants,
			"generated_at": common.GetTimestamp(),
		},
	})
	if marshalErr == nil {
		userStatsAllCache.mu.Lock()
		userStatsAllCache.key = cacheKey
		userStatsAllCache.payload = raw
		userStatsAllCache.expires = time.Now().Add(userStatsAllCacheTTL)
		userStatsAllCache.mu.Unlock()
		c.Data(http.StatusOK, "application/json; charset=utf-8", raw)
		return
	}
	common.ApiSuccess(c, gin.H{
		"variants":     variants,
		"generated_at": common.GetTimestamp(),
	})
}

// ----------------------------------------------------------------------------
// 工具
// ----------------------------------------------------------------------------

// hourlyActiveCounts 返回近 30 天「每个小时」的活跃人数。
//
// 口径固定按小时、与 range/granularity 无关 —— 只返回有数据的小时；
// 调用方按总小时数（720）求平均，没数据的小时视为 0 活跃，
// 这样「平均每小时活跃人数」才不会被「有数据的那些小时」虚高。
func hourlyActiveCounts(since int64) ([]int, error) {
	// 直接在 SQL 里按小时桶聚合去重活跃人数：只返回几百行，而不是把
	// 30 天全部消费日志（实测 37 万行）拉到 Go 内存分桶。
	var counts []int
	if err := model.DB.Raw(
		`SELECT COUNT(DISTINCT user_id) FROM logs WHERE type = ? AND created_at >= ? GROUP BY created_at / 3600 * 3600`,
		model.LogTypeConsume, since,
	).Scan(&counts).Error; err != nil {
		return nil, err
	}
	return counts, nil
}

// round4 保留 4 位小数（活跃率这类比例值足够，避免浮点尾巴）。
func round4(v float64) float64 {
	return float64(int64(v*10000+0.5)) / 10000
}
