// spec 065：用户统计「时间段 × 粒度」的单测。
//
// 全部是**纯逻辑**测试（不碰 DB），覆盖：
//  1. range / granularity 白名单归一
//  2. ★ 桶数兜底：任意 4×4 组合下桶数都必须落在 [2, 200]
//  3. ★ 时区兜底：容器没配 TZ 时必须是 +8（生产就漏了 TZ）
//  4. 分桶边界（本地时区的"天"从 00:00 开始，而不是 UTC 的 08:00）
package controller

import (
	"testing"
	"time"
)

// ---- 1. 白名单归一 ----

func TestSpec065RangeAndGranularityNormalization(t *testing.T) {
	for _, ok := range []string{"1d", "1w", "1m", "1y", "1D", " 1y "} {
		if got := normalizeUserStatsRange(ok); got.Id == "" {
			t.Fatalf("range %q should normalize to a known value", ok)
		}
	}
	if got := normalizeUserStatsRange("nonsense"); got.Id != userStatsDefaultRange {
		t.Fatalf("unknown range should fall back to %q, got %q", userStatsDefaultRange, got.Id)
	}
	if got := normalizeUserStatsGranularity("nonsense"); got.Id != "day" {
		t.Fatalf("unknown granularity should fall back to day, got %q", got.Id)
	}
	// year 已从粒度里移除（老板只要 小时/天/周/月）
	if _, exists := userStatsGranularities["year"]; exists {
		t.Fatal("granularity 'year' should no longer exist (spec 065 keeps hour/day/week/month)")
	}
	for _, want := range []string{"hour", "day", "week", "month"} {
		if _, exists := userStatsGranularities[want]; !exists {
			t.Fatalf("granularity %q must exist", want)
		}
	}
}

// ---- 2. ★ 桶数兜底：4×4 组合全覆盖 ----

func TestSpec065BucketFallbackKeepsEveryComboReadable(t *testing.T) {
	loc := time.FixedZone("CST", 8*60*60)
	now := time.Date(2026, 10, 13, 17, 30, 0, 0, loc)

	for rangeId, r := range userStatsRanges {
		for _, gid := range userStatsGranularityOrder {
			desired := userStatsGranularities[gid]
			windowStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc).AddDate(0, 0, -(r.Days - 1))

			got := resolveUserStatsGranularity(desired, windowStart, now)
			n := countUserStatsBuckets(got, now, windowStart)

			if n < userStatsMinBuckets || n > userStatsMaxBuckets {
				t.Fatalf("range=%s requested=%s -> resolved=%s buckets=%d, 超出 [%d,%d]",
					rangeId, gid, got.Id, n, userStatsMinBuckets, userStatsMaxBuckets)
			}
		}
	}
}

func TestSpec065SpecificFallbacks(t *testing.T) {
	loc := time.FixedZone("CST", 8*60*60)
	now := time.Date(2026, 10, 13, 17, 30, 0, 0, loc)

	// 1d × month：自然只有 1 个桶 → 必须自动降到更细的粒度
	got := resolveUserStatsGranularity(userStatsGranularities["month"], now.Add(-24*time.Hour), now)
	if got.Id != "hour" {
		t.Fatalf("1d × month should fall back to hour, got %s", got.Id)
	}

	// 1y × hour：8760 个桶 → 必须自动升到更粗的粒度
	got = resolveUserStatsGranularity(userStatsGranularities["hour"], now.Add(-365*24*time.Hour), now)
	if got.Id == "hour" {
		t.Fatalf("1y × hour is unreadable (8760 buckets), should have been coarsened")
	}
	n := countUserStatsBuckets(got, now, now.Add(-365*24*time.Hour))
	if n > userStatsMaxBuckets {
		t.Fatalf("1y × hour -> %s still has %d buckets", got.Id, n)
	}

	// 1m × day：30 个桶，正好在区间内 → 不该被改
	got = resolveUserStatsGranularity(userStatsGranularities["day"], now.Add(-30*24*time.Hour), now)
	if got.Id != "day" {
		t.Fatalf("1m × day should stay day, got %s", got.Id)
	}

	// 1w × day：7 个桶 → 保持
	got = resolveUserStatsGranularity(userStatsGranularities["day"], now.Add(-7*24*time.Hour), now)
	if got.Id != "day" {
		t.Fatalf("1w × day should stay day, got %s", got.Id)
	}
}

// ---- 3. ★ 时区兜底（生产容器没配 TZ）----

func TestSpec065LocationFallsBackToPlus8(t *testing.T) {
	t.Setenv("TZ", "")
	loc := userStatsLocation()
	if _, off := time.Now().In(loc).Zone(); off != 8*60*60 {
		t.Fatalf("no TZ should fall back to +8 (China, no DST), got offset %d", off)
	}

	t.Setenv("TZ", "UTC")
	loc = userStatsLocation()
	if _, off := time.Now().In(loc).Zone(); off != 0 {
		t.Fatalf("TZ=UTC should be honoured, got offset %d", off)
	}

	t.Setenv("TZ", "Not/AZone")
	loc = userStatsLocation()
	if _, off := time.Now().In(loc).Zone(); off != 8*60*60 {
		t.Fatalf("invalid TZ should fall back to +8, got offset %d", off)
	}
}

// ---- 4. 分桶边界（本地 00:00 起算，而不是 UTC 08:00）----

func TestSpec065DayBucketStartsAtLocalMidnight(t *testing.T) {
	loc := time.FixedZone("CST", 8*60*60)
	g := userStatsGranularities["day"]

	// 本地 2026-10-13 00:00:00 == UTC 2026-10-12 16:00:00
	utcTs := time.Date(2026, 10, 12, 16, 0, 0, 0, time.UTC).Unix()
	start := g.BucketStart(time.Unix(utcTs, 0).In(loc))
	want := time.Date(2026, 10, 13, 0, 0, 0, 0, loc)
	if !start.Equal(want) {
		t.Fatalf("day bucket should start at local midnight %v, got %v", want, start)
	}

	// 本地 2026-10-12 23:59:59 仍属于 10-12 这一天
	utcTs2 := time.Date(2026, 10, 12, 15, 59, 59, 0, time.UTC).Unix()
	start2 := g.BucketStart(time.Unix(utcTs2, 0).In(loc))
	if start2.Day() != 12 {
		t.Fatalf("local 23:59:59 should still bucket into the 12th, got %v", start2)
	}
}

func TestSpec065WeekStartsOnMonday(t *testing.T) {
	loc := time.FixedZone("CST", 8*60*60)
	g := userStatsGranularities["week"]
	// 2026-10-13 是周二 → 本周起点应为 2026-10-12（周一）
	sun := time.Date(2026, 10, 13, 10, 0, 0, 0, loc)
	start := g.BucketStart(sun)
	if start.Weekday() != time.Monday || start.Day() != 12 {
		t.Fatalf("week should start on Monday 10-12, got %v (%v)", start, start.Weekday())
	}
	// 周日应归到上一个周一（10-12），而不是自己
	sun2 := time.Date(2026, 10, 18, 10, 0, 0, 0, loc) // 周日
	start2 := g.BucketStart(sun2)
	if start2.Weekday() != time.Monday || start2.Day() != 12 {
		t.Fatalf("Sunday should belong to the Monday 10-12 week, got %v", start2)
	}
}
