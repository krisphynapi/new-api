package model

import (
	"time"
)

// WildMonkeyOpsOverview 野生猴子运营总览。
//
// 面向 root / 管理员：这个业务线整体跑了多少、谁在用、钱从哪来、
// 上游有多少在报错。
type WildMonkeyOpsOverview struct {
	// Channels 渠道总数
	Channels int64 `json:"channels"`
	// EnabledChannels 启用中的渠道数
	EnabledChannels int64 `json:"enabled_channels"`
	// Spaces 空间数（= 用过这个业务线的用户数）
	Spaces int64 `json:"spaces"`
	// ActiveUsers 窗口内有调用过的用户数
	ActiveUsers int64 `json:"active_users"`
	// Requests 窗口内请求数
	Requests int64 `json:"requests"`
	// FailedRequests 窗口内失败请求数
	FailedRequests int64 `json:"failed_requests"`
	// BytesIn / BytesOut 窗口内上下行字节
	BytesIn  int64 `json:"bytes_in"`
	BytesOut int64 `json:"bytes_out"`
	// Quota 窗口内计费额度
	Quota int64 `json:"quota"`
	// TotalQuota 历史累计计费额度
	TotalQuota int64 `json:"total_quota"`
	// TotalBytes 历史累计上下行字节
	TotalBytes int64 `json:"total_bytes"`
}

// WildMonkeyOpsUser 单个用户的野生猴子用量。
type WildMonkeyOpsUser struct {
	UserId     int64  `json:"user_id"`
	Username   string `json:"username"`
	Channels   int64  `json:"channels"`
	Requests   int64  `json:"requests"`
	BytesIn    int64  `json:"bytes_in"`
	BytesOut   int64  `json:"bytes_out"`
	Quota      int64  `json:"quota"`
	FailedReqs int64  `json:"failed_requests"`
	LastUsedAt int64  `json:"last_used_at"`
}

// WildMonkeyOpsChannel 单个渠道的运营视图。
type WildMonkeyOpsChannel struct {
	Id           int64  `json:"id"`
	UserId       int64  `json:"user_id"`
	Username     string `json:"username"`
	Name         string `json:"name"`
	Upstream     string `json:"upstream"`
	StripMode    string `json:"strip_mode"`
	Enabled      bool   `json:"enabled"`
	Requests     int64  `json:"requests"`
	BytesIn      int64  `json:"bytes_in"`
	BytesOut     int64  `json:"bytes_out"`
	Quota        int64  `json:"quota"`
	LastUsedAt   int64  `json:"last_used_at"`
	CreatedAt    int64  `json:"created_at"`
	FailedWindow int64  `json:"failed_requests"`
	TotalWindow  int64  `json:"total_requests"`
}

// WildMonkeyOpsQuery 运营看板的查询参数。
type WildMonkeyOpsQuery struct {
	// WindowHours 统计窗口（小时）。0 表示只看累计值。
	WindowHours int
	// Limit 排行条数上限
	Limit int
}

// GetWildMonkeyOpsOverview 取运营总览。
func GetWildMonkeyOpsOverview(query WildMonkeyOpsQuery) (*WildMonkeyOpsOverview, error) {
	overview := &WildMonkeyOpsOverview{}

	// 渠道维度：总数 / 启用数 / 累计用量
	type channelAgg struct {
		Channels    int64
		Enabled     int64
		Requests    int64
		BytesIn     int64
		BytesOut    int64
		Quota       int64
		MaxLastUsed int64
	}
	var agg channelAgg
	err := DB.Model(&WildMonkeyChannel{}).
		Select(`COUNT(*) AS channels,
			COALESCE(SUM(CASE WHEN enabled THEN 1 ELSE 0 END),0) AS enabled,
			COALESCE(SUM(requests),0) AS requests,
			COALESCE(SUM(traffic_in),0) AS bytes_in,
			COALESCE(SUM(traffic_out),0) AS bytes_out,
			COALESCE(SUM(quota_consumed),0) AS quota,
			COALESCE(MAX(last_used_at),0) AS max_last_used`).
		Scan(&agg).Error
	if err != nil {
		return nil, err
	}
	overview.Channels = agg.Channels
	overview.EnabledChannels = agg.Enabled
	overview.TotalQuota = agg.Quota
	overview.TotalBytes = agg.BytesIn + agg.BytesOut

	// 空间数 = 用过这个业务线的用户数
	if err := DB.Model(&WildMonkeySpace{}).Count(&overview.Spaces).Error; err != nil {
		return nil, err
	}

	// 窗口内的请求与失败
	usageQuery := DB.Model(&WildMonkeyUsage{})
	if query.WindowHours > 0 {
		since := time.Now().Add(-time.Duration(query.WindowHours) * time.Hour).Unix()
		usageQuery = usageQuery.Where("created_at >= ?", since)
	}
	var usageAgg struct {
		Requests int64
		Failed   int64
		BytesIn  int64
		BytesOut int64
		Quota    int64
		Users    int64
	}
	if err := usageQuery.
		Select(`COUNT(*) AS requests,
			COALESCE(SUM(CASE WHEN status <> 'success' THEN 1 ELSE 0 END),0) AS failed,
			COALESCE(SUM(bytes_in),0) AS bytes_in,
			COALESCE(SUM(bytes_out),0) AS bytes_out,
			COALESCE(SUM(quota),0) AS quota,
			COUNT(DISTINCT user_id) AS users`).
		Scan(&usageAgg).Error; err != nil {
		return nil, err
	}
	overview.Requests = usageAgg.Requests
	overview.FailedRequests = usageAgg.Failed
	overview.BytesIn = usageAgg.BytesIn
	overview.BytesOut = usageAgg.BytesOut
	overview.Quota = usageAgg.Quota
	overview.ActiveUsers = usageAgg.Users

	return overview, nil
}

// ListWildMonkeyOpsUsers 按用户维度排行（用量/计费最高在前）。
func ListWildMonkeyOpsUsers(query WildMonkeyOpsQuery) ([]WildMonkeyOpsUser, error) {
	limit := query.Limit
	if limit <= 0 || limit > 200 {
		limit = 20
	}

	type row struct {
		UserId     int64
		Username   string
		Channels   int64
		Requests   int64
		BytesIn    int64
		BytesOut   int64
		Quota      int64
		FailedReqs int64
		LastUsedAt int64
	}

	// 窗口内的失败数单独算（按 user_id 聚合）。
	failedByUser := map[int64]int64{}
	if query.WindowHours > 0 {
		since := time.Now().Add(-time.Duration(query.WindowHours) * time.Hour).Unix()
		type failedRow struct {
			UserId int64
			Count  int64
		}
		var failedRows []failedRow
		if err := DB.Model(&WildMonkeyUsage{}).
			Select("user_id, COUNT(*) as count").
			Where("created_at >= ? AND status <> 'success'", since).
			Group("user_id").Scan(&failedRows).Error; err != nil {
			return nil, err
		}
		for _, fr := range failedRows {
			failedByUser[fr.UserId] = fr.Count
		}
	}

	var rows []row
	err := DB.Table("wild_monkey_channels AS ch").
		Select(`ch.user_id AS user_id,
			COALESCE(u.username,'') AS username,
			COUNT(*) AS channels,
			COALESCE(SUM(ch.requests),0) AS requests,
			COALESCE(SUM(ch.traffic_in),0) AS bytes_in,
			COALESCE(SUM(ch.traffic_out),0) AS bytes_out,
			COALESCE(SUM(ch.quota_consumed),0) AS quota,
			COALESCE(MAX(ch.last_used_at),0) AS last_used_at`).
		Joins("LEFT JOIN users AS u ON u.id = ch.user_id").
		Group("ch.user_id, u.username").
		Order("quota desc").
		Limit(limit).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	result := make([]WildMonkeyOpsUser, 0, len(rows))
	for _, r := range rows {
		result = append(result, WildMonkeyOpsUser{
			UserId:     r.UserId,
			Username:   r.Username,
			Channels:   r.Channels,
			Requests:   r.Requests,
			BytesIn:    r.BytesIn,
			BytesOut:   r.BytesOut,
			Quota:      r.Quota,
			FailedReqs: failedByUser[r.UserId],
			LastUsedAt: r.LastUsedAt,
		})
	}
	return result, nil
}

// ListWildMonkeyOpsChannels 渠道维度的运营明细。
func ListWildMonkeyOpsChannels(query WildMonkeyOpsQuery) ([]WildMonkeyOpsChannel, error) {
	limit := query.Limit
	if limit <= 0 || limit > 500 {
		limit = 100
	}

	type row struct {
		Id         int64
		UserId     int64
		Username   string
		Name       string
		Upstream   string
		StripMode  string
		Enabled    bool
		Requests   int64
		BytesIn    int64
		BytesOut   int64
		Quota      int64
		LastUsedAt int64
		CreatedAt  int64
	}

	var rows []row
	err := DB.Table("wild_monkey_channels AS ch").
		Select(`ch.id AS id,
			ch.user_id AS user_id,
			COALESCE(u.username,'') AS username,
			ch.name AS name,
			ch.upstream AS upstream,
			ch.strip_mode AS strip_mode,
			ch.enabled AS enabled,
			COALESCE(ch.requests,0) AS requests,
			COALESCE(ch.traffic_in,0) AS bytes_in,
			COALESCE(ch.traffic_out,0) AS bytes_out,
			COALESCE(ch.quota_consumed,0) AS quota,
			COALESCE(ch.last_used_at,0) AS last_used_at,
			COALESCE(ch.created_at,0) AS created_at`).
		Joins("LEFT JOIN users AS u ON u.id = ch.user_id").
		Order("ch.quota_consumed desc, ch.id desc").
		Limit(limit).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	// 窗口内的失败/总数按渠道统计。
	failedByChannel := map[int64]int64{}
	totalByChannel := map[int64]int64{}
	if query.WindowHours > 0 {
		since := time.Now().Add(-time.Duration(query.WindowHours) * time.Hour).Unix()
		type channelStat struct {
			ChannelId int64
			Total     int64
			Failed    int64
		}
		var stats []channelStat
		if err := DB.Model(&WildMonkeyUsage{}).
			Select(`channel_id,
				COUNT(*) AS total,
				COALESCE(SUM(CASE WHEN status <> 'success' THEN 1 ELSE 0 END),0) AS failed`).
			Where("created_at >= ?", since).
			Group("channel_id").Scan(&stats).Error; err != nil {
			return nil, err
		}
		for _, s := range stats {
			totalByChannel[s.ChannelId] = s.Total
			failedByChannel[s.ChannelId] = s.Failed
		}
	}

	result := make([]WildMonkeyOpsChannel, 0, len(rows))
	for _, r := range rows {
		result = append(result, WildMonkeyOpsChannel{
			Id:           r.Id,
			UserId:       r.UserId,
			Username:     r.Username,
			Name:         r.Name,
			Upstream:     r.Upstream,
			StripMode:    r.StripMode,
			Enabled:      r.Enabled,
			Requests:     r.Requests,
			BytesIn:      r.BytesIn,
			BytesOut:     r.BytesOut,
			Quota:        r.Quota,
			LastUsedAt:   r.LastUsedAt,
			CreatedAt:    r.CreatedAt,
			FailedWindow: failedByChannel[r.Id],
			TotalWindow:  totalByChannel[r.Id],
		})
	}
	return result, nil
}

// WildMonkeyOpsFailure 一类失败原因的聚合。
type WildMonkeyOpsFailure struct {
	// Error 失败原因（截断后的文本）
	Error string `json:"error"`
	// Status 状态分类（success / upstream_error / failed …）
	Status string `json:"status"`
	// Count 出现次数
	Count int64 `json:"count"`
}

// ListWildMonkeyOpsFailures 窗口内最常见的失败原因。
//
// 排查时最有用的是「上游到底报了什么」—— 503/522/404/超时 各指向不同的
// 问题（上游挂了 / 上游过载 / 路径错了 / 网络不稳）。这里按次数排出来。
func ListWildMonkeyOpsFailures(query WildMonkeyOpsQuery) ([]WildMonkeyOpsFailure, error) {
	limit := query.Limit
	if limit <= 0 || limit > 50 {
		limit = 10
	}

	type row struct {
		Status string
		Error  string
		Count  int64
	}

	db := DB.Model(&WildMonkeyUsage{}).
		Select("status, error, COUNT(*) as count").
		Where("status <> 'success' AND error <> ''")
	if query.WindowHours > 0 {
		since := time.Now().Add(-time.Duration(query.WindowHours) * time.Hour).Unix()
		db = db.Where("created_at >= ?", since)
	}

	var rows []row
	if err := db.Group("status, error").Order("count desc").Limit(limit).Scan(&rows).Error; err != nil {
		return nil, err
	}

	result := make([]WildMonkeyOpsFailure, 0, len(rows))
	for _, r := range rows {
		result = append(result, WildMonkeyOpsFailure{
			Status: r.Status,
			Error:  r.Error,
			Count:  r.Count,
		})
	}
	return result, nil
}

// WildMonkeyOpsUpstream 一个上游的聚合视图。
type WildMonkeyOpsUpstream struct {
	Upstream     string `json:"upstream"`
	Channels     int64  `json:"channels"`
	Users        int64  `json:"users"`
	Requests     int64  `json:"requests"`
	Bytes        int64  `json:"bytes"`
	Quota        int64  `json:"quota"`
	FailedWindow int64  `json:"failed_requests"`
	TotalWindow  int64  `json:"total_requests"`
	LastUsedAt   int64  `json:"last_used_at"`
}

// ListWildMonkeyOpsUpstreams 按上游聚合。
//
// 同一个上游可能被多个用户配了多个渠道 —— 聚合后能一眼看出「哪个上游在
// 拖后腿」（失败率高、或者贡献了大部分流量却总报错）。
func ListWildMonkeyOpsUpstreams(query WildMonkeyOpsQuery) ([]WildMonkeyOpsUpstream, error) {
	limit := query.Limit
	if limit <= 0 || limit > 100 {
		limit = 20
	}

	type row struct {
		Upstream   string
		Channels   int64
		Users      int64
		Requests   int64
		Bytes      int64
		Quota      int64
		LastUsedAt int64
	}

	var rows []row
	err := DB.Table("wild_monkey_channels AS ch").
		Select(`ch.upstream AS upstream,
			COUNT(*) AS channels,
			COUNT(DISTINCT ch.user_id) AS users,
			COALESCE(SUM(ch.requests),0) AS requests,
			COALESCE(SUM(ch.traffic_in + ch.traffic_out),0) AS bytes,
			COALESCE(SUM(ch.quota_consumed),0) AS quota,
			COALESCE(MAX(ch.last_used_at),0) AS last_used_at`).
		Group("ch.upstream").
		Order("bytes desc").
		Limit(limit).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	// 窗口内的失败/总数按上游统计（usage 关联 channels 拿 upstream）。
	failedByUpstream := map[string]int64{}
	totalByUpstream := map[string]int64{}
	if query.WindowHours > 0 {
		since := time.Now().Add(-time.Duration(query.WindowHours) * time.Hour).Unix()
		type upstreamStat struct {
			Upstream string
			Total    int64
			Failed   int64
		}
		var stats []upstreamStat
		if err := DB.Table("wild_monkey_usages AS u").
			Select(`ch.upstream AS upstream,
				COUNT(*) AS total,
				COALESCE(SUM(CASE WHEN u.status <> 'success' THEN 1 ELSE 0 END),0) AS failed`).
			Joins("JOIN wild_monkey_channels AS ch ON ch.id = u.channel_id").
			Where("u.created_at >= ?", since).
			Group("ch.upstream").Scan(&stats).Error; err != nil {
			return nil, err
		}
		for _, s := range stats {
			totalByUpstream[s.Upstream] = s.Total
			failedByUpstream[s.Upstream] = s.Failed
		}
	}

	result := make([]WildMonkeyOpsUpstream, 0, len(rows))
	for _, r := range rows {
		result = append(result, WildMonkeyOpsUpstream{
			Upstream:     r.Upstream,
			Channels:     r.Channels,
			Users:        r.Users,
			Requests:     r.Requests,
			Bytes:        r.Bytes,
			Quota:        r.Quota,
			LastUsedAt:   r.LastUsedAt,
			FailedWindow: failedByUpstream[r.Upstream],
			TotalWindow:  totalByUpstream[r.Upstream],
		})
	}
	return result, nil
}
