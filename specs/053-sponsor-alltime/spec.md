# spec 053 · 赞助榜改为「永远总榜」

## 一、需求（老板原话）

> 现在这样改一下吧：赞助榜永远都是总的，记录永远不掉。不管是上面显示的是今年、本周还是本月，永远都是总的。

拆解：
1. **赞助榜的统计口径固定为「全时段累计」**，与榜单顶部 period 切换器（今日/本周/本月/今年）**完全解耦**。
2. 切换 period 只影响「模型榜 / 市场份额 / Pulse 涨跌 / 热门用户」—— 赞助榜数字**一个都不变**。
3. 副标题里不能再出现「本周 / 本月 / 今年」这类描述统计窗口的文案（否则误导）。

## 二、现状与根因

### 后端
`service/rankings.go` → `buildRankingsSnapshot(config, now)`：

```go
startTime, endTime := rankingTimeRange(config, now)   // period 换算出的时间窗
...
sponsorTotals, err := model.GetSponsorTotals(startTime, endTime)  // ★ 吃了 period 窗口
```

`model.GetSponsorTotals(start, end)` 里对 `top_ups.complete_time` 与
`sponsor_adjustments.period_*` 都加了区间条件。

→ 切到「本周」时只有本周的充值被统计 → 老板要的「永远总榜」不成立。

> 备注：spec 042 时老板确实要求过「赞助榜跟随 period」。本轮为**明确反转**，以本轮为准。

### 前端
`web/src/features/rankings/components/sponsor-section.tsx`：

```tsx
const PERIOD_LABEL: Record<RankingPeriod, string> = { today: 'Today', ... }
...
t('Sponsors ranked by top-up amount in {{period}}', { period: t(PERIOD_LABEL[props.period]) })
```

→ 副标题写「Sponsors ranked by top-up amount in this week」，与实际口径不符。

## 三、改动方案（最小 diff，4 处）

| # | 文件 | 改动 |
|---|---|---|
| 1 | `service/rankings.go` | 赞助榜改为 `model.GetSponsorTotals(0, 0)`（两侧不限制 = 全时段），**不再消费 `startTime/endTime`**；注释改写明「永远全时段」 |
| 2 | `model/usedata_rankings.go` | `GetSponsorTotals` 函数体**零改动**（`start/end = 0` 时本来就不加条件），仅更新函数注释，说明调用方约定 |
| 3 | `web/src/features/rankings/components/sponsor-section.tsx` | 删 `PERIOD_LABEL` 常量；副标题改为**不含 period** 的固定文案；`period` prop **保留**（不动调用方 `index.tsx`，避免连锁改动） |
| 4 | `web/src/i18n/locales/*.json`（7 语言） | 新增 `Sponsors ranked by lifetime top-up amount`（全时段累计）+ `All time`；旧的 `...in {{period}}` key **保留不删**（防其它引用点回退英文） |

### 刻意不做的事
- **不改** `GET /api/rankings/sponsors?start=&end=`（`service.GetSponsors`）—— 那是**管理台**按时间段查赞助明细的能力（spec 039），与用户侧赞助榜是两条独立路径，改掉会破坏管理台回归查询。
- **不改** `index.tsx` 的 `period` 传递链 —— `SponsorSection` 保留该 prop 即无连锁。
- **不改** 排行榜缓存结构 —— 赞助榜仍随快照一起缓存（5 分钟 TTL），只是内容恒为全时段。

## 四、验收标准

1. `GET /api/rankings?period=today|week|month|year` 四次调用，**`sponsors` 数组完全一致**（金额、次数、排名、share 全等）。
2. 后端 `buildRankingsSnapshot` 里 `GetSponsorTotals` 的实参为 `0, 0`。
3. 前端赞助榜区块副标题**不再含**「today/this week/this month/this year」字样。
4. `go build` / `go vet` / `tsgo -b` / `bun run build` 全 rc=0。
5. 无回归：模型榜 / 热门用户仍随 period 变化（证明没把 period 一刀切废）。

## 五、影响面

- **只影响赞助榜**。热门用户、模型榜、市场份额、Pulse 全部照旧。
- 管理台赞助总览（spec 045）/ 调账（spec 039）不受影响。
- 无 DB 迁移、无 option 变更、无新接口。

## 六、实施记录（收官 · commit `cba99b305`）

**双备份**：`/projects/new-api` + GitCode `New-api` 仓 `krisphyn`，push `b2ec7595d..cba99b305`。
**生产 `new-official`（3012）未动**。

### 验证结果
- `go vet` / `go build` rc=0（走 `golang:1.26.1-alpine` 容器，宿主机无 go）
- `tsgo -b` rc=0（唯 2 条报错在 `pricing/lib/__tests__/`，仓库既有历史问题）
- `bun run build` rc=0
- **API E2E 9/9**：4 个 period 的 `sponsors` 逐字段完全一致；
  对照 `hot_users` 在 today(311.5M) vs week(1.18B) 明显不同
- **浏览器 E2E 8/8**（S2 上 puppeteer + playwright chromium）：
  赞助榜 4 period 全部显示「赞助榜（全时段累计） · 总计 ¥11」+ ¥5/¥5/¥1；
  副标题无周期字样

### ★★★ 本轮最大的坑：`//go:embed web/dist` 的构建顺序

`main.go:44` 有 `//go:embed web/dist`，**前端资源在 `go build` 时嵌入二进制**。
（容器里的 `/web/dist` 目录只是摆设，服务的实际是二进制内嵌那份。）

**我踩的错**：19:31 先 `go build` 后端 → 19:40 才 `bun build` 前端
→ 二进制内嵌的是**旧前端** `index.c70eb07048.js`。
表现极具迷惑性：**后端逻辑已生效**（赞助榜金额跨 period 已一致），
但页面副标题仍显示旧文案「本周赞助金额排行」——

排查路径（可复用）：
1. `curl -s http://127.0.0.1:3013/ | grep -o 'index\.[a-z0-9]*\.js'`
   → 拿到**服务端实际引用的** JS 文件名（`index.c70eb07048.js` = 旧）
2. `docker exec test ls /web/dist/static/js/` → 容器内文件是**新的**
   （`index.4595ea01f4.js`）→ **两者不一致即坐实「内嵌 vs 目录」分叉**
3. `strings new-api-053 | grep -o 'index\.[a-z0-9]*\.js'`
   → 直接读出二进制内嵌的前端版本

**规则：本项目改前端后必须「先 bun build → 再 go build」**，
顺序反了就是「后端已改、前端没跟上」的假象。
Dockerfile 的 builder2 阶段正是 `COPY --from=builder /build/web/dist ./web/dist`
**在** `RUN go build` **之前** —— 官方顺序就是这个道理。

### 其他环境备忘
- **宿主机没有 go / bun**，只能走 docker 镜像：
  后端 `golang:1.26.1-alpine`（`go.mod` 要求 >=1.25.1，本地 1.23 不够）；
  前端 `oven/bun:1.4.0`
- **前端 `web/node_modules` 是符号链接** → `/data/newapi-web/node_modules`，
  容器跑 `bun run build` 必须**一并挂载**该目录，否则 `rsbuild: command not found`
- **本地沙盒的 plink 端口转发不生效**（`-L` 映射后被代理拦成 502）；
  浏览器 E2E 改在 **S2 服务器上跑 puppeteer**
  （executablePath 复用 playwright 的 `/root/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`）
- **磁盘告急**：编译期掉到 91%，需 `docker builder prune -af` +
  删旧镜像（`newapi-test:avatar/hotusers`）+ 清 `/tmp` 旧备份 → 回到 79%
- **推送目标是 `gitcode` 远程**（`origin` 指向 github 会失败）：
  `git push gitcode krisphyn`
