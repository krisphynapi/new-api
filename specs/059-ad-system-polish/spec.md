# spec 059 · 广告系统完善 + 用户统计页重构 + 令牌权限补全

> 老板原话（一次性下达，期间下线，要求自主决策、不提问、不暂停）：
> 「把整一个我们自己加进来的广告系统完善一下……记得只是在测试环境下生产容器我们不动。
> 以上这些活就需要做精一点。中途如果你觉得自己有什么可以优化的，那你就去优化。」

## 需求拆解

| # | 需求 | 落点 |
|---|---|---|
| A | 令牌（访问令牌）也要能管理广告 | `accessTokenStaticResources` 补 `ad` 资源 |
| B | 点击率/统计计算不正确，要修 | 曝光冗余列同步 + 点击口径扩展 |
| C | HTML 支持所有 HTML，但不影响服务器 | 复核 CSP 白名单 |
| D | 用户统计页：删鸡蛋/请求/消耗/充值；留总用户/活跃用户/活跃率；活跃率按小时均值；图表单位可切；风格对齐；**修手机端无法滚动** | `features/users/stats/` |
| E | rankings 热门用户支持「Token 用量 / 请求数量」切换 | 后端 + 前端 |
| F | 令牌能访问的信息里补广告系统 + 用户统计的资料与安全措施 | `accessTokenStaticResources` 的 description |
| G | 赞助榜留在 rankings，不在用户统计页 | 删统计页的赞助榜 |

## 一、诊断结论（实测，非推测）

### B1. `impression_count` 列是**死字段**

```
ad 83: impression_count(列)=0  |  ad_impressions 表=134 条
ad 93: impression_count(列)=0  |  ad_impressions 表=12 条
```

`model.Advertisement.ImpressionCount` **只有结构体定义，没有任何写入点**
（全仓库 grep 确认）。spec 044 设计时标注为「可选缓存」，但实际从未同步。
→ 任何读这个列的地方都会得到 0。**修法：在 `CreateAdImpression` 里同步 +1。**

### B2. 点击率恒为 0 的真正原因：**点击口径太窄**

- 现在只有「点击**外链**」才计一次点击（spec 056 的 `AdLinkButton`）
- 但 `ad 83` **根本没有外链** → 永远不可能有点击
- 而用户点开广告卡片看详情（`AdDetailDialog`）**完全不计**

→ 结果：**所有广告的 CTR 都是 0%**，这个指标形同虚设。
**修法：点击口径扩展为「点击广告任意部位」= 打开详情 + 点击外链。**
这是广告行业 CTR 的通常语义（用户对广告产生交互即算点击）。

## 二、改造方案

### A/F. 令牌权限补全

`service/access_token.go` 的 `accessTokenStaticResources` 补两组：

```go
{Resource: "ad", LabelKey: "Advertising", group: AccessTokenGroupPersonal,
 minRole: RoleCommonUser, Actions: [view（我的投递/数据）, edit（提交/删除）]}

{Resource: "ad_admin", LabelKey: "Ad review", group: AccessTokenGroupAdmin,
 minRole: RoleAdminUser, Actions: [view（全部广告/统计）, edit（审核/上下架/删除）]}

{Resource: "user_stats", LabelKey: "User statistics", group: AccessTokenGroupAdmin,
 minRole: RoleSuperAdmin, Actions: [view（只读统计）]}
```

**description 里写明安全措施**（老板要求「相关安全措施也需要进去」）：
- 广告 HTML 走 iframe 沙箱（`allow-scripts` 但**不给** `allow-same-origin`）
- iframe 内 CSP 收紧（`connect-src 'none'` 等）
- 统计接口只读、不落库、无预计算表

### B. 统计口径修复

1. `CreateAdImpression` 同步 `impression_count`（+1）
2. 前端：打开广告详情时上报一次点击（`reportAdClick`）
3. CTR 计算保持「点击/曝光」，曝光 0 → -1（前端显示「—」）

### C. HTML 支持复核

spec 058 已放开内联脚本 + 图片/样式/字体/媒体外链。本轮**复核**：
- 确认 `<style>` / 内联 style / SVG / `@keyframes` / `<video>` / `<audio>` /
  `<picture>` / `<source>` / `data:` URL 都可用
- 保留的禁止项（**必须**，否则逃逸沙箱）：`<iframe>` / `<object>` / `<embed>` /
  `<base>` / `<link>` / 外链 `<script src>`（CSP 拦）/ 事件属性 / `javascript:`

### D. 用户统计页重构

**删除**（老板明确不要）：总请求数、总消耗、余额、充值总额、赞助榜、消耗/请求/赞助 TOP 榜

**保留 + 新增**：
- 总用户数（含启用/禁用拆分）
- 活跃用户数
- **活跃率** = 活跃人数 / 总人数
- **30 天活跃率** = 按**每小时**统计活跃数，再取**平均值**
- 图表：新用户 / 活跃用户，**单位可切**（小时 / 天 / 周 / 月 / 年）
- **修手机端无法滚动**：`Main` 是 `overflow-hidden`，页面必须自带滚动容器

**风格对齐**：改用项目统一的 `SectionPageLayout` 或等价的容器/间距/卡片规范。

### E. rankings 热门用户支持指标切换

- 后端 `GetRankingQuotaTotalsByUser` 支持 `metric=token|request`
- `GET /api/rankings?period=&metric=`
- 前端 `HotUsersSection` 加切换器，默认 token

## 三、验收标准

1. `impression_count` 与实际曝光数一致（新建曝光后立即同步）
2. 点击详情 → 产生点击记录；CTR 不再恒为 0
3. 令牌创建页能看到「Advertising / Ad review / User statistics」三组新资源
4. 统计页无「鸡蛋/请求/消耗/充值」字样；有总用户数、活跃用户、活跃率
5. 活跃率数字 = 活跃/总数；30 天活跃率 = 小时均值
6. 图表单位可切 5 档（时/天/周/月/年），切换后数据正确
7. **375px 手机端能上下滚动**（scrollHeight > clientHeight 且可滚）
8. rankings 热门用户可切 Token/请求，切换后排序变化
9. `go vet` / `tsgo` / `bun build` rc=0
10. ★ 先 `bun build` 再 `go build`；打镜像 `--no-cache`
11. ★ **生产 `new-official` 不动**

## 四、影响面

- 后端：`access_token.go`（资源清单）、`ad_impression.go`（同步计数）、
  `usedata_rankings.go` + `service/rankings.go` + `controller/rankings.go`（metric）、
  `controller/user_stats.go`（改指标 + 粒度）
- 前端：`users/stats/`（重写）、`rankings/`（切换器）、`ads/`（点击上报）
- 无 DB 迁移（`impression_count` 列已存在）
- **生产不动**
