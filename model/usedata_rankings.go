package model

import (
	"fmt"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

type RankingQuotaTotal struct {
	ModelName   string `json:"model_name"`
	TotalTokens int64  `json:"total_tokens"`
}

type RankingQuotaBucket struct {
	ModelName string `json:"model_name"`
	Bucket    int64  `json:"bucket"`
	Tokens    int64  `json:"tokens"`
}

// RankingQuotaUser is one row of the per-user token aggregation used by the
// "Hot Users" leaderboard. Username is the latest known display name for the
// user (MAX over the period) so a renamed account still collapses to one row.
type RankingQuotaUser struct {
	UserID      int    `json:"user_id"`
	Username    string `json:"username"`
	TotalTokens int64  `json:"total_tokens"`
	// RequestCount 请求数（spec 059）。来源是 quota_data.count 列
	// （New API 在这张表里既记 token_used 也记请求次数）。
	// 热门用户榜支持在「Token 用量 / 请求数量 / 额度消耗」之间切换，三个数都要带出来。
	RequestCount int64 `json:"request_count"`
	// TotalQuota 额度消耗（spec 190）：quota_data.quota 之和。
	TotalQuota int64 `json:"total_quota"`
	// Avatar / GitHubId 供排行榜展示用户头像（spec 036）：优先自定义 avatar，
	// 缺省时用 github_id 拼 GitHub 头像。
	// 注意：必须显式写 gorm column —— gorm 默认命名策略会把 GitHubId 转成 git_hub_id，
	// 与 SQL 别名 github_id 不匹配会导致取不到值。
	Avatar   string `json:"avatar" gorm:"column:avatar"`
	GitHubId string `json:"github_id" gorm:"column:github_id"`
}

// SponsorTotal is one row of the all-time top-up aggregation that backs the
// "Sponsors" (赞助榜) leaderboard. Only successful top-ups are counted.
type SponsorTotal struct {
	UserID     int     `json:"user_id"`
	Username   string  `json:"username"`
	TotalMoney float64 `json:"total_money"`
	Times      int64   `json:"times"`
	// Avatar / GitHubId 供排行榜展示用户头像（spec 036）；gorm column 必须显式写（同 RankingQuotaUser）。
	Avatar   string `json:"avatar" gorm:"column:avatar"`
	GitHubId string `json:"github_id" gorm:"column:github_id"`
}

// SponsorOverviewRow 赞助管理「全量总览」的一行（spec 045）。
//
// 与 SponsorTotal（排行榜用）的区别：这里把「真实充值」与「手动调账」**拆开列**，
// 并分别给出笔数，让管理员一眼看出某个用户的赞助构成——
// 排行榜只需要一个合计数，而管理台需要明细以便对账与调整。
type SponsorOverviewRow struct {
	UserID   int    `json:"user_id"`
	Username string `json:"username"`
	// RealMoney / RealTimes —— 真实充值（top_ups 成功单）金额与笔数
	RealMoney float64 `json:"real_money"`
	RealTimes int64   `json:"real_times"`
	// AdjustMoney / AdjustTimes —— 手动调账金额（可负）与笔数
	AdjustMoney float64 `json:"adjust_money"`
	AdjustTimes int64   `json:"adjust_times"`
	// TotalMoney / TotalTimes —— 合计（排行榜口径）金额与总笔数
	TotalMoney float64 `json:"total_money"`
	TotalTimes int64   `json:"total_times"`
	// Avatar / GitHubId 供管理台显示头像（spec 036）；gorm column 必须显式写。
	Avatar   string `json:"avatar" gorm:"column:avatar"`
	GitHubId string `json:"github_id" gorm:"column:github_id"`
}

// GetAllSponsorOverview 全量赞助总览（spec 045，仅 root 调用）。
//
// 老板需求：赞助管理页要把**所有**赞助都列出来——线下手动加的、数据库里真实充值的
// ——能看到谁赞助了几次，并且能就地调整。
//
// 与 GetSponsorTotals 的差异：
//  1. **不做时间段筛选**（管理视图看全量），因此 SQL 里没有时间参数；
//  2. **不做 HAVING total > 0 过滤** —— 排行榜只要「赞助为正」的榜上用户，
//     但管理台必须能看到「被扣减成负数」或「只有调账记录」的用户，
//     否则调错了就再也找不回来；
//  3. 用两次条件聚合把充值/调账分别 SUM+COUNT，而不是 UNION ALL 后 COUNT(*)。
//     UNION ALL 只能得到合计，无法拆出「充值几次、调账几次」，
//     而老板明确要看「赞助了几次」的构成。
//
// SQL 形态（Postgres / MySQL 通用）：
//
//	SELECT t.user_id,
//	       COALESCE(SUM(CASE WHEN t.src = 'topup'  THEN t.amount ELSE 0 END), 0) AS real_money,
//	       SUM(CASE WHEN t.src = 'topup'  THEN 1 ELSE 0 END)                     AS real_times,
//	       COALESCE(SUM(CASE WHEN t.src = 'adjust' THEN t.amount ELSE 0 END), 0) AS adjust_money,
//	       SUM(CASE WHEN t.src = 'adjust' THEN 1 ELSE 0 END)                     AS adjust_times,
//	       COALESCE(SUM(t.amount), 0)                                            AS total_money,
//	       COUNT(*)                                                             AS total_times
//	FROM ( ...UNION ALL... ) AS t
//	LEFT JOIN users u ON u.id = t.user_id
//	GROUP BY t.user_id
//	ORDER BY total_money DESC
//
// 成功判定沿用 GetSponsorTotals 的口径（status='success' 或 complete_time>0
// 且 status 不属于 pending/failed/expired），保证两个视图数字一致。
// sponsorOverviewCacheTTL 是赞助总览聚合结果的缓存时长。
//
// GetAllSponsorOverview 会对 top_ups 与 sponsor_adjustments 两张表做
// 无时间条件的 UNION ALL + LEFT JOIN users + GROUP BY + ORDER BY，
// 数据量上来后就是一次稳定的全表聚合。赞助管理页不需要秒级新鲜，
// 缓存 1 分钟足以把「反复刷新页面」这类压力从数据库上摘掉。
const sponsorOverviewCacheTTL = 60 * time.Second

var sponsorOverviewCache struct {
	mu      sync.Mutex
	rows    []SponsorOverviewRow
	expires time.Time
}

// GetAllSponsorOverview 返回全部赞助人的聚合总览（不分时间段）。
// 结果按 sponsorOverviewCacheTTL 缓存；返回的切片是只读的（调用方只做序列化）。
func GetAllSponsorOverview() ([]SponsorOverviewRow, error) {
	sponsorOverviewCache.mu.Lock()
	if cached := sponsorOverviewCache.rows; cached != nil && time.Now().Before(sponsorOverviewCache.expires) {
		sponsorOverviewCache.mu.Unlock()
		return cached, nil
	}
	sponsorOverviewCache.mu.Unlock()

	var rows []SponsorOverviewRow

	sql := "SELECT t.user_id AS user_id, MAX(u.username) AS username," +
		" COALESCE(SUM(CASE WHEN t.src = 'topup' THEN t.amount ELSE 0 END), 0) AS real_money," +
		" SUM(CASE WHEN t.src = 'topup' THEN 1 ELSE 0 END) AS real_times," +
		" COALESCE(SUM(CASE WHEN t.src = 'adjust' THEN t.amount ELSE 0 END), 0) AS adjust_money," +
		" SUM(CASE WHEN t.src = 'adjust' THEN 1 ELSE 0 END) AS adjust_times," +
		" COALESCE(SUM(t.amount), 0) AS total_money," +
		" COUNT(*) AS total_times," +
		" MAX(u.avatar) AS avatar, MAX(u.github_id) AS github_id" +
		" FROM (" +
		" SELECT t.user_id AS user_id, t.money AS amount, 'topup' AS src FROM top_ups AS t" +
		" WHERE (t.status = ? OR (t.complete_time > 0 AND t.status NOT IN (?, ?, ?)))" +
		" UNION ALL" +
		" SELECT a.user_id AS user_id, a.amount AS amount, 'adjust' AS src FROM sponsor_adjustments AS a" +
		" ) AS t" +
		" LEFT JOIN users AS u ON u.id = t.user_id" +
		" GROUP BY t.user_id" +
		" ORDER BY total_money DESC"

	err := DB.Raw(sql,
		common.TopUpStatusSuccess,
		common.TopUpStatusPending,
		common.TopUpStatusFailed,
		common.TopUpStatusExpired,
	).Scan(&rows).Error
	if err != nil {
		return rows, err
	}

	sponsorOverviewCache.mu.Lock()
	sponsorOverviewCache.rows = rows
	sponsorOverviewCache.expires = time.Now().Add(sponsorOverviewCacheTTL)
	sponsorOverviewCache.mu.Unlock()

	return rows, nil
}

func GetRankingQuotaTotals(startTime int64, endTime int64) ([]RankingQuotaTotal, error) {
	var rows []RankingQuotaTotal
	query := DB.Table("quota_data").
		Select("model_name, sum(token_used) as total_tokens").
		Where("model_name <> ''").
		Group("model_name").
		Having("sum(token_used) > 0").
		Order("total_tokens DESC")
	query = applyRankingQuotaTimeRange(query, startTime, endTime)
	err := query.Find(&rows).Error
	return rows, err
}

// GetRankingQuotaTotalsByUser aggregates token usage per user over the period,
// ordered by highest usage. Backs the "Hot Users" leaderboard section.
func GetRankingQuotaTotalsByUser(startTime int64, endTime int64, metric string) ([]RankingQuotaUser, error) {
	var rows []RankingQuotaUser
	// 左连 users 带出头像信息（spec 036）。因 quota_data 与 users 两表都有 created_at，
	// 时间条件这里显式加 q. 前缀，不能复用 applyRankingQuotaTimeRange（它不带表前缀）。
	//
	// spec 059：`count` 与 `token_used` 都取出来 —— 榜单按 metric 排序，
	// 但前端同时展示两个数（切过去不用再请求一次）。
	query := DB.Table("quota_data AS q").
		Select("q.user_id AS user_id, MAX(q.username) AS username, " +
			"SUM(q.token_used) AS total_tokens, SUM(q.count) AS request_count, " +
			"SUM(q.quota) AS total_quota, " +
			"MAX(u.avatar) AS avatar, MAX(u.github_id) AS github_id").
		Joins("LEFT JOIN users AS u ON u.id = q.user_id").
		Where("q.username <> ''").
		Group("q.user_id")

	// spec 059：按指标排序 + 对应的「非零」过滤。
	//   token   —— 按累计 token 排序（默认）
	//   request —— 按请求次数排序
	// 过滤条件跟着指标走：否则会出现「按请求排序但 token 为 0」的行排在前面。
	switch metric {
	case RankingMetricRequest:
		query = query.Having("SUM(q.count) > 0").Order("request_count DESC")
	case RankingMetricQuota:
		// spec 190：按额度消耗排序（quota_data.quota 之和）。
		query = query.Having("SUM(q.quota) > 0").Order("total_quota DESC")
	default: // RankingMetricToken
		query = query.Having("SUM(q.token_used) > 0").Order("total_tokens DESC")
	}

	if startTime > 0 {
		query = query.Where("q.created_at >= ?", startTime)
	}
	if endTime > 0 {
		query = query.Where("q.created_at <= ?", endTime)
	}
	err := query.Find(&rows).Error
	return rows, err
}

type ModelUsageTotal struct {
	ModelName string `json:"model_name"`
	Requests  int64  `json:"requests"`
	Tokens    int64  `json:"tokens"`
}

// GetModelUsageTotals sums requests and tokens per model, including models
// that used no tokens.
func GetModelUsageTotals(startTime int64, endTime int64) ([]ModelUsageTotal, error) {
	var rows []ModelUsageTotal
	query := DB.Table("quota_data").
		Select("model_name, sum(count) as requests, sum(token_used) as tokens").
		Where("model_name <> ''").
		Group("model_name")
	query = applyRankingQuotaTimeRange(query, startTime, endTime)
	err := query.Find(&rows).Error
	return rows, err
}

// 热门用户榜可选的排序指标（spec 059）。
const (
	// RankingMetricToken 按累计 token 用量排序（默认）。
	RankingMetricToken = "token"
	// RankingMetricRequest 按请求次数排序。
	RankingMetricRequest = "request"
	// RankingMetricQuota 按额度消耗排序（spec 190）。
	RankingMetricQuota = "quota"
)

// NormalizeRankingMetric 归一指标参数，非法值回退默认（token）。
//
// 用白名单而不是「直接用传进来的字符串」：这个值会进缓存 key，
// 不归一的话 `?metric=x` 与 `?metric=y` 会各占一份缓存，浪费内存。
func NormalizeRankingMetric(metric string) string {
	switch metric {
	case RankingMetricRequest:
		return RankingMetricRequest
	case RankingMetricQuota:
		return RankingMetricQuota
	default:
		return RankingMetricToken
	}
}

// GetSponsorTotals aggregates the sponsor leaderboard total per user.
//
// 统计口径（spec 039，老板要求「统计标准」统一）：
//
//	赞助榜总额 = 真实充值（top_ups 成功单） + 手动调账（sponsor_adjustments）
//
// 不直接改写 top_ups，保证支付流水可审计、可回溯。
//
// 时间段筛选（startTime/endTime 任一为 0 表示该侧不限制）：
//   - 充值单：按 complete_time 命中区间；
//   - 手动调账：按其归属区间 [period_start, period_end] 与筛选区间**是否有交集**判定
//     （period_end >= start AND period_start <= end）——这样一笔跨区间的赞助在
//     任意与它重叠的筛选窗口里都能被统计到，符合「按时间段统计赞助」的直觉。
//
// ★ 调用方约定（spec 053）：
//
//	用户侧赞助榜（service.buildRankingsSnapshot）**固定传 0, 0** → 永远全时段总榜，
//	与榜单顶部 period 切换器完全解耦（老板要求「永远都是总的，记录永远不掉」）。
//	区间能力保留，仅供**管理台** GET /api/rankings/sponsors?start=&end= 做回归查询，
//	以及 GET /api/rankings/sponsor/overview 之外的按段统计使用。
//
// Uses users.username for display so it matches the "Hot Users" leaderboard.
func GetSponsorTotals(startTime int64, endTime int64) ([]SponsorTotal, error) {
	var rows []SponsorTotal

	// 成功判定（老板要求：只统计「支付回调成功」，pending 一律不算）：
	//   1) status = 'success' —— 正常路径，支付回调成功后写入；
	//   2) complete_time > 0 且 status 不是任何未完成/失败态 —— 兼容历史脏数据
	//      （库里存在少量 status 被写成 '1' 这类非法值的旧记录，但 complete_time
	//      已写入，说明回调确实成功过）。这些记录若按 status 严格过滤会被漏掉。
	// pending 的 complete_time 恒为 0，因此不会误入。
	//
	// 注意参数顺序必须与 SQL 中 ? 的出现顺序严格一致：
	// 先 top_ups 的 4 个 status 参数，再 top_ups 时间条件，最后 sponsor_adjustments 时间条件。
	args := []any{
		common.TopUpStatusSuccess,
		common.TopUpStatusPending,
		common.TopUpStatusFailed,
		common.TopUpStatusExpired,
	}
	// spec 075：`mode='set'`（覆盖）是**裁定值**，不再和别的行叠加。
	//
	// 老板的问题：「一开始私下交易、他自己也在网上交易，我把额度补给他，
	// 后面网站回调成功 → 显示成两倍；我想减掉，但次数只会增加」。
	// 根因是当年把 set 实现成「差额记录」：real + Σadjust 会随真实回调继续漂移。
	//
	// 现在的口径（三条分支 UNION）：
	//   ① 真实支付：**排除**「有覆盖记录」的用户；
	//   ② 普通调账 add/subtract（含历史空 mode）：同样排除有覆盖的用户；
	//   ③ 覆盖记录：每个用户只取**最后一条** set，其 (amount, count) 直接就是最终值。
	// 于是「你填多少、榜上就显示多少」，之后再有真实回调也不会翻倍。
	//
	// ★ 参数顺序必须与 SQL 里 ? 的出现顺序严格一致 —— 所以三个 filter 只拼串、
	//   不在这里 append，最后统一按 SQL 顺序补 args（历史版本就是在这里踩过）。

	timeParams := make([]any, 0, 2)
	if startTime > 0 {
		timeParams = append(timeParams, startTime)
	}
	if endTime > 0 {
		timeParams = append(timeParams, endTime)
	}

	topUpFilter := ""
	adjFilter := ""
	ovFilter := ""
	if startTime > 0 {
		topUpFilter += " AND t.complete_time >= ?"
		adjFilter += " AND a.period_end >= ?"
		ovFilter += " AND ov.period_end >= ?"
	}
	if endTime > 0 {
		topUpFilter += " AND t.complete_time <= ?"
		adjFilter += " AND a.period_start <= ?"
		ovFilter += " AND ov.period_start <= ?"
	}

	// SQL 里 ? 的顺序：top_ups 4 个 status → topUpFilter（上面已 append）→
	//                 ovFilter(①) → adjFilter(②) → ovFilter(②的 NOT IN) → ovFilter(③)
	// 所以这里只需再补 **4 组** 时间参数（topUpFilter 那组已经在上面加过了）。
	for i := 0; i < 4; i++ {
		args = append(args, timeParams...)
	}

	notInOverride := " AND t.user_id NOT IN (SELECT ov.user_id FROM sponsor_adjustments AS ov WHERE ov.mode = 'set'" + ovFilter + ")"
	notInOverrideAdj := " AND a.user_id NOT IN (SELECT ov.user_id FROM sponsor_adjustments AS ov WHERE ov.mode = 'set'" + ovFilter + ")"

	sql := "SELECT s.user_id AS user_id, MAX(u.username) AS username, SUM(s.amount) AS total_money, " +
		"SUM(s.times) AS times, MAX(u.avatar) AS avatar, MAX(u.github_id) AS github_id" +
		" FROM (" +
		" SELECT t.user_id AS user_id, t.money AS amount, 1 AS times FROM top_ups AS t" +
		" WHERE (t.status = ? OR (t.complete_time > 0 AND t.status NOT IN (?, ?, ?)))" + topUpFilter +
		notInOverride +
		" UNION ALL" +
		" SELECT a.user_id AS user_id, a.amount AS amount, 1 AS times FROM sponsor_adjustments AS a" +
		" WHERE (a.mode IS NULL OR a.mode <> 'set')" + adjFilter +
		notInOverrideAdj +
		" UNION ALL" +
		" SELECT ov.user_id AS user_id, ov.amount AS amount, ov.count AS times FROM sponsor_adjustments AS ov" +
		" WHERE ov.mode = 'set'" + ovFilter +
		" AND ov.id = (SELECT MAX(ov2.id) FROM sponsor_adjustments AS ov2 WHERE ov2.user_id = ov.user_id AND ov2.mode = 'set')" +
		" ) AS s" +
		" LEFT JOIN users AS u ON u.id = s.user_id" +
		" GROUP BY s.user_id" +
		" HAVING SUM(s.amount) > 0" +
		" ORDER BY total_money DESC"

	err := DB.Raw(sql, args...).Scan(&rows).Error
	return rows, err
}

func GetRankingQuotaBuckets(startTime int64, endTime int64, bucketSize int64) ([]RankingQuotaBucket, error) {
	if bucketSize <= 0 {
		bucketSize = 3600
	}
	bucketExpr := rankingBucketExpr(bucketSize)
	var rows []RankingQuotaBucket
	query := DB.Table("quota_data").
		Select(fmt.Sprintf("model_name, %s as bucket, sum(token_used) as tokens", bucketExpr)).
		Where("model_name <> ''").
		Group(fmt.Sprintf("model_name, %s", bucketExpr)).
		Having("sum(token_used) > 0").
		Order("bucket ASC")
	query = applyRankingQuotaTimeRange(query, startTime, endTime)
	err := query.Find(&rows).Error
	return rows, err
}

func rankingBucketExpr(bucketSize int64) string {
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		return fmt.Sprintf("FLOOR(created_at / %d) * %d", bucketSize, bucketSize)
	}
	return fmt.Sprintf("(created_at / %d) * %d", bucketSize, bucketSize)
}

func applyRankingQuotaTimeRange(query *gorm.DB, startTime int64, endTime int64) *gorm.DB {
	if startTime > 0 {
		query = query.Where("created_at >= ?", startTime)
	}
	if endTime > 0 {
		query = query.Where("created_at <= ?", endTime)
	}
	return query
}
