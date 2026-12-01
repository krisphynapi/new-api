# spec 054 · 用户统计独立页 + 审核信息五要素补全

## 一、需求（老板原话）

> 1. 用户统计数据：不同用户的统计信息，我需要 root 权限能够看到。但一定要注意空间利用，
>    不能占用太大，比如可以单独搞一个新页面来展示。
> 2. 审核信息展示：在审核时，我期望能够看到以下信息，并且需要全部展现出来：
>    (a) 放置位置 (b) 提交频率（多久提交一次）(c) 提交人 (d) 提交时间 (e) 标签等信息

## 二、现状盘点

### 需求 1（用户统计）
- 现有 `/users` 页只有基础表格列：username / status / quota / group / role /
  invite_info / created_at / actions。**没有任何统计维度**。
- `users` 表有 `used_quota` / `request_count` / `last_login_at` / `aff_*` 等可用列。
- 数据规模实测（S2 生产库）：
  | 表 | 行数 | 体积 |
  |---|---|---|
  | users | 123 | 424 kB |
  | logs | 39,699 | 56 MB |
  | quota_data | 1,719 | 648 kB |
  | tokens | 182 | — |
  | top_ups | 16 | — |
  → **数据量很小，实时聚合毫秒级，无需任何预计算/缓存表**。

### 需求 2（审核信息）
审核卡片（`web/src/features/ads/admin/index.tsx` ~L431 起）当前已渲染：

| 要素 | 现状 |
|---|---|
| (a) 放置位置 | ❌ **缺**。`ad.placements` 字段存在但前端从未渲染 |
| (b) 提交频率 | ❌ **缺**。无任何「该用户多久提交一次」的数据 |
| (c) 提交人 | ✅ `Submitted by: {username} (ID {user_id})` |
| (d) 提交时间 | ✅ `formatAdTime(ad.created_at)` |
| (e) 标签 | ✅ tags Badge 列表 |

## 三、方案

### A. 用户统计独立页（`/users/stats`）

**★ 省空间设计（老板硬要求）**：
- **零新增存储**：不加表、不加列、不加定时任务、不做预计算
- **全部按需实时聚合**：单次请求内跑几条 `GROUP BY` / `COUNT`，
  数据量 123 用户 / 39.7k 日志 → 实测毫秒级
- **只读接口**：`GET /api/user/admin/stats`（RootAuth）
- **一条 SQL 出总览**（子查询聚合，避免 N 次往返）

**接口返回结构**：
```jsonc
{
  "overview": {
    "total_users": 123, "enabled": 120, "disabled": 3,
    "active_7d": 20, "active_30d": 45, "never_login": 10,
    "total_requests": 123456, "total_used_quota": 123456789,
    "total_topup_money": 11.0, "total_quota": 999999
  },
  "by_group": [{"group":"default","count":100,"used_quota":1.2e8}],
  "by_role":  [{"role":1,"count":122},{"role":100,"count":1}],
  "top_consumers": [{"user_id","username","avatar","used_quota","request_count"}],
  "top_requesters":[{"user_id","username","avatar","request_count","used_quota"}],
  "top_sponsors":  [{"user_id","username","avatar","money","times"}],
  "new_users_series": [{"day":"2026-10-01","count":3}],   // 近 30 天
  "active_users_series": [{"day":"...","count":12}]      // 近 30 天，按日志
}
```

**前端**：新路由 `/users/stats`，侧边栏 admin/user 组下（`Users` 之后）。
页面结构：总览卡片组 → 两组时间序列图 → 三张 TOP 榜 → 分组/角色分布表。
（复用项目已有图表组件与 `UserAvatar`；不引新依赖）

### B. 审核信息五要素补全

**(a) 放置位置**：审核列表接口返回 `placement_names`（后端用 `PlacementNameMap()`
把 key 翻成中文名后下发），前端渲染成 Badge。空数组 = 未选任何位置。

**(b) 提交频率**：后端在 `ListAdsForAdmin` 里**批量**算出每个提交人的频率
（一条 `GROUP BY user_id` 的聚合查询，不用 N+1）：

```jsonc
"submit_stats": {
  "count_30d": 3,          // 近 30 天该用户提交广告数
  "avg_interval_days": 3.5,// 平均提交间隔（天）；<2 条时为 null
  "first_at": 1700000000,  // 首次提交时间
  "last_at": 1700000000    // 本次之前的最近一次提交时间
}
```
前端渲染为：「提交频率：30 天内 3 次 · 平均 3.5 天一次」

**(c)(d)(e)**：已存在，本轮**统一排版**成一个「审核信息网格」
（label: value 两列布局，手机端单列），确保五项**全部可见不折叠**。

## 四、验收标准

1. `GET /api/user/admin/stats` 需 root（非 root 403 / 401）
2. 返回结构完整（12 个总览字段 + 3 张 TOP 榜 + 2 组序列 + 2 组分布）
3. 统计数字与直接查库一致（抽验 total_users / total_requests / top_consumers 榜首）
4. 审核列表返回 `placement_names` 与 `submit_stats`
5. 审核卡片上 (a)~(e) **五项全部渲染**，手机端 375px 不横向溢出
6. 无新增表 / 无新增列 / 无定时任务（省空间红线）
7. `go build` / `go vet` / `tsgo -b` / `bun run build` 全 rc=0
8. ★ **前端改完必须先 `bun build` 再 `go build`**（`//go:embed web/dist`，spec 053 教训）

## 五、影响面

- 新增 1 个只读接口 + 1 个前端页面 + 1 条侧边栏项
- 审核接口返回值**增加字段**（不改旧字段，向后兼容）
- 无 DB 迁移、无 option 变更
- 生产 `new-official` 不动，验证在 test（3013）
