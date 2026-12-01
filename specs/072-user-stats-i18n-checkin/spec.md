# spec 072 · 用户统计页：中文 i18n + 去分组 + 签到统计

> 状态：**已实施** · 2026-10-14 · 老板 2026-10-14 00:0x 需求

## 一、老板需求（原文）
> 「这个页面的话还没有适配语言，现在很多英文」
> 「暂时不需要你按分组来分」
> 「这个页面还要能统计关于**签到**：今天目前有多少人签到、一共签了多少次，然后这个月……」

## 二、查清的现状（不是"没做 i18n"，是"中文没填"）

- 页面 `web/src/features/users/stats/index.tsx` **已经用了 41 处 `t()`，页面里 0 个中文字面量**
  → 显示英文是因为 **`zh.json` 缺这些 key**，i18next 回退成英文原键。
- 实测缺 **7 个**：`Counting`、`Granularity`、`User Statistics`、`points`、`1 Week`、`1 Year`、
  `Granularity auto-adjusted from {{from}} for readability`
  （`1 Day / 1 Month / Hourly / Daily / Weekly / Monthly` 等早就有了）。
- 「按分组」= 页面里的 `DistributionCard title={t('By group')}`。

## 三、改动

### 1. i18n（en + zh 各 +12 键）
- 补齐上面 7 个缺失键
- 新增签到相关 5 键：`Check-in statistics` / `Check-in users today` / `Check-ins today` /
  `Check-in users this month` / `Check-ins this month`（`Total check-ins` 复用已有的「累计签到」）
- 复用已有的 `Today`（今天）、`All time`（全时段）作为卡片副标题

### 2. 摘掉「按分组」卡片
按老板「暂时不需要按分组」→ 只保留「按角色」。
**后端 `by_group` 字段保留不动**（随时能加回来）。

### 3. 签到统计（后端 + 前端）

**口径**（写在代码注释里，避免以后被当成 bug）：
`checkins` 表有唯一索引 `(user_id, checkin_date)` → **一人一天最多一条**，
所以**今日签到人数 == 今日签到次数**；但**跨天累计的次数 > 人数**（同一人天天签计多次）。

后端 `controller/user_stats.go` 新增 `checkin` 字段：

| 字段 | 含义 |
|---|---|
| `enabled` | 签到功能总开关（关掉时前端不渲染这组卡片，避免"永远为 0"的假数据） |
| `today_users` | 今日签到人数（COUNT(DISTINCT user_id)） |
| `today_count` | 今日签到次数（COUNT(*)） |
| `month_users` | 本月（自然月 1 号→今天）签到人数 |
| `month_count` | 本月签到次数 |
| `total_count` | 建站以来累计签到次数 |

- 另给 `series[]` 每个点补 `checkins`（按同一个桶、用 `created_at` 分桶）。
- **时区**：`checkin_date` 是**本地时区**的 `YYYY-MM-DD`，与统计页的窗口用同一套 `loc`
  （`TZ` 优先、兜底 +8），不会出现跨时区错位。
- **容错**：任何签到查询失败只 `SysError` 记日志并降级为 0，**不让签到把整页拖垮**。

前端：
- `api.ts` 新增 `UserStatsCheckin` 类型 + `series[].checkins`。
- 新增 4 张 `StatCard`：今日签到人数 / 今日签到次数 / 本月签到次数（副标题带本月人数）/ 累计签到。

## 四、验证
- 新增 DB 路径单测 `controller/user_stats_checkin_test.go`（sqlite 内存库）：
  造 4 条签到（今天 2 人、昨天 1 条、上月 1 条）→ 断言
  **今日 2 人/2 次**、**本月 3 次（当天非 1 号时）/2 次**、**累计 4 次**，
  本月人数恒为 2（昨天那条属于同一用户）。
- 前端 `tsgo`：本次改动新增 **0** 个类型错误（既有 2 个在 `billing-expression.test.ts`，clean tree 同样失败）。
- 线上：服务端引用的 JS 内含「签到统计 / 今日签到人数 / 今日签到次数」等中文串。
