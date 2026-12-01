# spec 075 · 广告广场恢复 + 广告标注 + 赞助榜改为「直接覆盖」

> 状态：**已实施** · 2026-10-14 07:30
> 老板：「`/ads` 这个就是原本的投递广告页，在这个页面我们可以有两个模块：广告广场、广告投递」
> ＋「赞助榜我希望以后不用增加或减少，我们直接覆盖，可以直接填写他赞助了多少次、总金额是多少」

## A. 广告广场（`/ads`）恢复

**根因不是"被谁删了"，而是 spec 041 有意移除了**：`web/src/features/ads/index.tsx` 的注释写着
「spec 041 起**移除广告广场**：本页只展示『我自己投递的广告』」。

**修法**：从 git 历史 `5ab6c3ea1^`（spec 041 之前）恢复整页，恢复成 **Tabs 两模块**：

| Tab | 内容 |
|---|---|
| **广告广场**（`Ad square`） | `listApprovedAds()` 分页拉取已通过审核的广告，`AdCard` 网格 + 「加载更多」 |
| **我的投递**（`My submissions`） | `MyAds`：自己提交的投递与审核状态 |

**适配**（历史代码不能直接用）：现行 `SubmitDialog` 在 spec 040/044 加了必填 props
（`pricing` / `durations` / `placements` / `maxPlacements`），
所以恢复时补回 `getAdPricing()` / `getAdPlacements()` 的拉取与传参 —— 否则 TS 直接报 TS2739。

## B. 广告卡片加「广告」标注

`ad-card.tsx` 标题上方加一行**红色小字「广告」**（`text-[10px] text-red-500`）。
只加一处覆盖广场卡片与广告位 card 形态，不在每个位置重复标注（老板要求）。

## C. 赞助榜：加/减/覆盖 → **只留覆盖，且能填次数**

### 老板遇到的问题（复现根因）
> 「一开始那个人他是私下跟我交易，但他自己也在网上交易了。我把额度补给他，
> 后面网站回调成功，那就显示他有两倍。我想减掉，但次数只会增加。」

**根因**：当年的 `set`（覆盖）被实现成**差额记录**：
`总额 = top_ups(成功) + Σsponsor_adjustments`，
所以真实回调再来一笔，榜单就会跟着漂移；而 `times` 恒等于行数，只增不减。

### 现在的语义
- 表加两列（**AutoMigrate 自动建出**）：`mode varchar(16) index`（`add`/`subtract`/`set`，历史行为空串按 add 兼容）、`count bigint`（仅 set 有意义）。
- **覆盖 = 裁定值**：`AdjustSponsor` 收到 `mode=set` 时直接落一条 `Amount=目标总额, Count=目标次数, Mode='set'`，
  **不再算差额**；管理台同时新增「赞助次数」输入。
- 榜单聚合 `GetSponsorTotals` 改成三条分支 UNION：
  1. 真实支付：**排除**有覆盖记录的用户；
  2. 普通调账（add/subtract + 历史空 mode）：同样排除有覆盖的用户；
  3. 覆盖记录：**每个用户只取最后一条** set，`(amount, count)` 直接就是最终值 → `times` 也随之正确。
- 于是「**填多少、榜上就显示多少，之后再有真实回调也不会翻倍**」，而且**次数也可以被覆盖**（填 0 即清零）。
- ★ SQL 的 `?` 参数顺序按出现位置统一补（top_ups 4 个 status → topUpFilter → ovFilter①→ adjFilter②→ ovFilter②的 NOT IN → ovFilter③）。

## 验证
- `go build`=0；`gofmt`（我改的文件全干净；`model/{ad_click,ad_placement_brief,ad_submit_stats,advertisement,user}.go` 是**既有**未格式化文件，未动）。
- 前端 `tsgo` 新增 0 错误（只剩既有 2 个 pricing 测试）。
- 线上 `newapi-test:spec075`（test 3013 + 生产 3012）：
  - `\d sponsor_adjustments` 确认 **`mode` / `count` 两列已自动建出**（含索引）；
  - `GET /api/rankings/sponsors` = **200**（新 UNION SQL 在真实 Postgres 上跑通）；
  - 服务端 JS 含「广告广场 / 我的投递 / 赞助次数 / 总金额」；
  - 回归 068/069/071/072/074 全绿。
