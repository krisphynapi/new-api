# spec 045 —— 广告位瘦身/多广告轮播 + 4 页面广告位 + 管理员下架 + 赞助管理全量视图

> 状态：待开工（老板已批准 4 项决策）
> 基线：`/projects/new-api` @ branch `krisphyn`，HEAD `e18621cf3`
> 验证环境：S2 `test` 容器（3013），生产 `new-official` **不动**

## 一、老板原始需求

1. 游乐场广告位「放小一点点」或想办法更充分利用（后续广告会不止一个）。
2. 以下页面也要有广告位：
   - 概况页面
   - 数据看板
   - API 密钥
   - 钱包页面
3. 已批准的广告，管理员也能**临时下架**。
4. 系统设置 →「赞助管理」要把**所有赞助**列出来（手动的、数据里的、系统自带的），
   能看到谁赞助了几次，并能直接在那里调整。

## 二、老板已拍板（4 项）

| # | 决策 |
|---|---|
| 1 | 游乐场形态 = **紧凑横幅**（单行 ~40px，无大图；多条时轮播） |
| 2 | 下架**可逆**，支持「重新上架」 |
| 3 | 轮播条数 = **每个广告位可配**（root 在「广告位配置」卡里调，热生效） |
| 4 | 赞助管理要做**全量汇总视图**（充值 + 调账 + 系统内置），能看次数、能直接调 |

## 三、实现设计

### M1 后端：广告位多条取数

| 项 | 内容 |
|---|---|
| 新增 | `model.GetActiveAdsByPlacement(placement string, limit int) ([]Advertisement, error)` |
| 保留 | `GetActiveAdByPlacement` 原样不动（旧接口兼容） |
| 查询 | 同现有 SQL，`Limit(limit)`，`Order("id DESC")` |
| 新增接口 | `GET /api/ad/slots?placement=x&limit=n` → `data: []Advertisement` |
| 旧接口 | `GET /api/ad/slot` 保持返回单条，不删 |

### M2 后端：广告位配置加 `maxCount`

`AdPlacement` 结构加 `MaxCount int`（每个位置最多同时轮播几条，默认 1；
游乐场默认 3）。`GetAdPlacements` 里做范围钳制（0 → 1，上限 10）。
`ad_setting.placements` JSON 兜底里补 `maxCount`。

### M3 后端：管理员下架 / 重新上架

| 项 | 内容 |
|---|---|
| 新状态 | `model.AdStatusOffline = 3`（管理员下架，**不退款**） |
| 新接口 | `POST /api/ad/admin/offline` body `{id}`；`POST /api/ad/admin/online` body `{id}` |
| 校验 | offline 要求当前 status == 1；online 要求当前 status == 3 |
| 展示 | 取数 SQL 的 `status = AdStatusApproved` 天然过滤 → **无需改查询** |
| 缓存 | 两个接口末尾都 `InvalidateAdSlotCache()` |
| 审计 | 新增 action `ad.offline` / `ad.online` |

### M4 后端：赞助管理全量视图

| 项 | 内容 |
|---|---|
| 新增 | `model.GetAllSponsorOverview() ([]SponsorOverviewRow, error)` |
| 口径 | `UNION ALL(top_ups 成功单 / sponsor_adjustments)` → GROUP BY user_id |
| 字段 | user_id / username / avatar / github_id / real_money(充值) / adjust_money(调账) / total_money / topup_times(充值笔数) / adjust_times(调账笔数) / total_times |
| 排序 | total_money DESC |
| 新接口 | `GET /api/rankings/sponsor/overview`（root） |
| 保留 | 现有 `adjust` / `list` / `delete` 接口全不动 |

### M5 前端：AdSlot 轮播 + compact 形态

| 项 | 内容 |
|---|---|
| 新 variant | `'card' | 'banner' | 'compact'` |
| compact 样式 | 单行 ~40px：左 12px 小图标（无图时省略）+ 标题（truncate）+ 正文摘要（line-clamp-1）+ AD 徽标 |
| 多条 | `AdSlot` 拉 `/api/ad/slots`，>1 条时 8s 自动轮换 + 底部小圆点（可点） |
| 单条 | 行为与现在完全一致（不显示圆点） |
| 上报 | 每次切到的那条上报一次（沿用 IntersectionObserver 首次可见 + 切换时上报） |
| 兼容 | 拉不到 slots 时回退单条 `/api/ad/slot` |

### M6 前端：4 个页面挂载点

| key | 页面 | 挂载点 | 形态 |
|---|---|---|---|
| `playground` | 游乐场 | 快捷提示词上方（已有） | **改 compact** |
| `overview` | 概况页面 | `SummaryCards` 下方（已有） | card（保持） |
| `dashboard` | 数据看板 | 各 section 顶部（已有） | banner（保持） |
| `keys` | API 密钥 | `ApiKeysTable` 上方 | banner |
| `wallet` | 钱包 | `WalletStatsCard` 下方 | card |

新增广告位默认权重：`keys` 0.8、`wallet` 0.9（钱包是高频页）。

### M7 前端：审核页下架 / 上架按钮 + 赞助总览表

| 项 | 内容 |
|---|---|
| 审核页 | status==1 → 显示「下架」；status==3 → 显示「重新上架」；其余不变 |
| 广告位配置卡 | 每行加「最多展示条数」数字输入 |
| 赞助管理 | 新版页面顶部加「全量赞助总览」表（用户 / 头像 / 充值 / 调账 / 合计 / 次数），选中行即可调账 |

## 四、影响面 / 风险

- **无 DDL**：`status` 复用 int 加值 3；`maxCount` 走 JSON 配置。
- **无生产影响**：全部在 3013 test 容器验证。
- **兼容**：旧接口/旧函数保留；前端 slots 失败回退单条。
- **i18n**：新增 key 补 7 语言。
- **提交**：完成后 commit + push GitCode `New-api` ken `krisphyn` 分支（双备份）。

## 五、验证计划

1. `go build` / `go vet` rc=0
2. 单测：`GetActiveAdsByPlacement` 限流与排序；`GetAllSponsorOverview` 口径（充值+调账合并、笔数正确）
3. `tsgo -b`（先删 tsbuildinfo）/ `bun run build` rc=0
4. API E2E：slots 多条、offline/online 状态流转、overview 汇总口径
5. 无头浏览器：4 页面广告位可见、游乐场 compact 单行、多条轮播切换、审核页下架按钮、赞助总览表渲染
6. 会话 E2E 复跑（`na-e2e-session.py`）
