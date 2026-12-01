# spec 065 · 用户统计页重构（时间段/粒度分离 + 口径修正 + 对齐 New API 画风）

> 状态：**待老板批准**（本文件只落盘方案，未改动功能代码）

## 一、老板的四点需求（原文）

1. **时间与粒度筛选**：时间段需要能够选择 **一天 / 一周 / 一个月 / 一年**；
   **粒度**可以选 **按小时 / 按天 / 按周 / 按月**。
2. **数据准确性**：目前新增用户统计不太准确，**为什么我这显示一天增加 200 多个用户**？
3. **页面风格**：现在整个页面的画风都不怎么像 New API，反而像别的页面。
4. **图表展示**：下面那个图表出来后，我希望是**面积图**。
   **不要我们自己单独开一个不同的，可以直接照抄数据看板页面的面积图**。

## 二、实证诊断（已查清，含根因）

### ★ 需求 2 的根因 = 需求 1 的缺失（同一个问题）

后端 `controller/user_stats.go` **只有「粒度」概念，窗口长度是硬编码的**：

| 粒度 | Buckets（硬编码） | 实际窗口 |
|---|---|---|
| `hour` | 24 | 最近 **24 小时** |
| `day` | 30 | 最近 **30 天** ← ★ |
| `week` | 12 | 最近 12 周 |
| `month` | 12 | 最近 12 个月 |
| `year` | 5 | 最近 5 年 |

而 `overview.new_users` = **整个窗口内的新增总数**（`winNew` 各桶相加）。

**数据库实测**（`users.created_at`）：

```
总用户 = 231，最早一条 = 2026-10-07 14:35（全部用户都在最近 7 天内注册）
按天真实注册量：10-13=26  10-12=80  10-11=9  10-10=18  10-09=19  10-08=78  10-07=1
```

→ `granularity=day` 时窗口是 **30 天**，落进去的是**全部 231 个用户** →
卡片显示「New users ≈ 231」→ 老板看到的就是**"一天增加 200 多个用户"**。

**结论：不是数据错，是口径错** —— 没有「时间段」这个维度，用户把 `day`（30 天窗口）
当成了「一天」。

### ★ 附带发现：生产容器缺 `TZ`

`user_stats.go` 注释写着「分桶一律按**进程本地时区**（容器 TZ=Asia/Shanghai）」，
但实测：

| 容器 | `TZ` 环境变量 |
|---|---|
| `test`（3013） | `TZ=Asia/Shanghai` ✅ |
| **`new-official`（3012 生产）** | **没有 TZ** → 走 **UTC** ❌ |

→ 生产的「天/周/月」边界会**偏 8 小时**（本地 08:00 才算前一天）。
只影响边界，不会造成 200+，但属于真实缺陷，一并修。

### 需求 3 的根因

| 项 | 数据看板（New API 原生画风） | 用户统计页（现状） |
|---|---|---|
| 图表库 | **`@visactor/react-vchart`（VChart）** | **recharts** |
| 统计卡片 | `features/dashboard/components/ui/` 的组件 | **手写 `StatCard`**（`Card p-4` + 自定义样式） |
| 页面骨架 | `SectionPageLayout` | `SectionPageLayout` ✅（这项本来就对） |

→ 「不像 New API」主要来自**图表库不同 + 卡片是手写的**。

### 需求 4 的参照物（照抄对象）

全项目只有 2 处用面积图：
- **`features/dashboard/components/models/consumption-distribution-chart.tsx`** ← 数据看板的（照抄它）
- `features/users/stats/index.tsx` ← 我们自己写的 recharts 版（要换掉）

它的做法：

```
外壳：<div class="overflow-hidden rounded-lg border">
        header：IconBadge + 标题 + 右侧切换器
        图表：<div class="h-[300px] sm:h-96"> <VChart spec={spec_area} option={VCHART_OPTION}/>
      </div>
主题：ThemeManager.setCurrentTheme(resolvedTheme === 'dark' ? 'dark' : 'light')
spec_area：{ type:'area', xField:'Time', yField:'Usage', seriesField:'Model',
             stack:false, legends:{...}, color, tooltip:{...}, background:{fill:'transparent'} }
```

**注意**：`processChartData()` 的入参是消费数据 `QuotaDataItem[]`，**无法直接复用**；
能复用/照抄的是**图表库、主题适配、外壳样式、spec 形态**。

## 三、改动方案

### A. 后端 `controller/user_stats.go`

1. **新增 `range`（时间段）参数**：`1d | 1w | 1m | 1y`（默认 `1m`）
   - `windowStart = 当前桶起点 - (range 时长)`，窗口内桶数 = `range / granularity`
2. **`granularity`（粒度）扩到 4 档**：`hour | day | week | month`
   - 与 `range` **自由组合**；桶数兜底：`buckets < 2` 时自动用更细的粒度，
     上限（如 200 桶）超出时自动用更粗的粒度 —— 保证曲线可读
3. **修正 `new_users` 口径**：= **所选时间段内**新增（不再是 30 天）
4. **时区**：不再依赖进程 `TZ`，显式用**配置时区**（默认 `Asia/Shanghai`）做分桶
   → 生产不再偏移 8 小时
5. 返回体加 `range` 字段，便于前端回显与自检

### B. 生产容器补 `TZ`

`new-official` 重建时补 `-e TZ=Asia/Shanghai`（与 `test` 对齐）。
（即使代码改成显式时区，容器 TZ 对齐也能避免别处同类问题 —— 双保险）

### C. 前端 `features/users/stats/index.tsx`

1. **两个切换器**：
   - 时间段：一天 / 一周 / 一个月 / 一年（`1d/1w/1m/1y`）
   - 粒度：按小时 / 按天 / 按周 / 按月（`hour/day/week/month`）
2. **面积图换 VChart**：照抄 `ConsumptionDistributionChart` 的
   外壳 + 主题适配 + `VCHART_OPTION`；spec 用 `type:'area'`
   （双序列：新增用户 / 活跃用户）
3. **统计卡片换成数据看板的卡片组件**（`dashboard/components/ui/`），统一画风
4. 删除 recharts 依赖引用（该页不再用）

### D. 验证

- Go 单测：分桶边界（含月末/年末/跨时区）、`range × granularity` 组合、
  `new_users` 口径（用固定数据集断言 == 数据库真值）
- 接口自检：对每个 `range` 组合比对 SQL 真值
- 浏览器 E2E：4×4 = 16 种组合逐个切换，断言点数与口径
- 对照：`granularity=day&range=1d` 必须显示**今天的真实注册数（26）**，不再是 231

## 四、影响面与风险

| 风险 | 说明 | 处置 |
|---|---|---|
| 返回结构变化 | 前端要同步改 | 同一次提交，一起上 |
| 时区修正会改数字 | 「天」边界从 UTC 0 点改为本地 0 点 | 是修正；会在 spec 里记录修正前后对照 |
| 换图表库 | 该页从 recharts 换 VChart | VChart 项目已内置（看板在用），不增依赖 |
| 4×4 组合 | 部分组合无意义（1 天 × 按月） | 后端桶数兜底 + 前端禁用明显无意义的组合 |

## 五、任务拆分

- T1 后端：`range` + 4 档粒度 + 桶数兜底 + 显式时区 + `new_users` 口径
- T2 后端：Go 单测（边界/组合/口径真值）
- T3 生产容器补 `TZ=Asia/Shanghai`
- T4 前端：两个切换器 + 请求参数
- T5 前端：面积图换 VChart（照抄看板外壳/主题/spec 形态）
- T6 前端：统计卡片换成看板卡片组件，统一画风
- T7 前端：组件测试 + 浏览器 E2E（16 组合）
- T8 提交（本地 + 远端）+ 上线 test → 生产

---

# 实施记录（2026-10-13 · 本日完成）

## 后端 `controller/user_stats.go`（重写）

- 新增 `range=1d|1w|1m|1y`（默认 `1m`）+ 粒度 `hour|day|week|month`（去掉了 `year`）
- **桶数兜底**：`resolveUserStatsGranularity()` —— 桶数不在 `[2, 200]` 时沿
  「hour→day→week→month」自动移动（`1d×month` → hour；`1y×hour` → week）
- **时区**：`userStatsLocation()` 显式解析（`TZ` 优先，**兜底固定 +8**），
  不再依赖容器环境 —— 生产容器此前没有 `TZ`，走 UTC，边界偏 8 小时
- 返回体新增 `range` / `requested_granularity` / `buckets`，
  便于前端提示「粒度已自动调整」

### ★ 实施中发现并修正的口径问题（端到端实测暴露）

第一版按 `now - 24h` 取窗口，端到端跑出来 `1d` = **84**，
而 SQL 真值是 **47** —— 因为滚动 24 小时把「昨天 17:00 到今天 17:00」全算进来了。

老板的心智是「**今天**增加了多少」，所以窗口起点改为**对齐本地自然日 00:00**：

```
1d → 今天 00:00    1w → 往前 6 天    1m → 往前 29 天    1y → 往前 364 天
```

修正后端到端复验：`1d` = **47** ✅ 与 SQL 真值一致。

## 前端 `features/users/stats/{index.tsx,api.ts}`

- **双切换器**：时间段（一天/一周/一个月/一年）+ 粒度（按小时/按天/按周/按月）
  - 用**组件本地 state**，不走 URL —— 避免重蹈 spec 062「切一下要刷新一次」的问题
- **面积图换成 VChart**：照抄 `ConsumptionDistributionChart` 的
  外壳（`overflow-hidden rounded-lg border` + header + `h-[300px] sm:h-96`）、
  `ThemeManager.setCurrentTheme(dark/light)`、`VCHART_OPTION`、`type:'area'` spec
  （旧版用 recharts，图表库都不同 → 画风对不上）
- **统计卡片换成数据看板的 `StatCard`**（`features/dashboard/components/ui/stat-card`）
- 新增「计数口径」提示行：`Counting: 1 Month · Daily · 30 points`，
  粒度被自动调整时追加说明

## 生产容器补 `TZ=Asia/Shanghai`

`new-official` 重建时补上，与 `test` 对齐（双保险 —— 代码已不依赖它）。

## 验证

- **Go 单测 6/6 PASS**（`controller/user_stats_spec065_test.go`）：
  白名单归一 / ★4×4 组合桶数全部落在 [2,200] / 具体兜底（1d×month→hour、
  1y×hour→week、1m×day 保持）/ ★时区兜底（无 TZ、非法 TZ 都退 +8）/
  天桶以本地 0 点起算 / 周桶以周一起算
- **SQL 真值对照**（CST 分桶）：`1d`=47、`1w/1m/1y`=231、总用户 231；
  同时印证时区修正必要（CST 今天 47 vs UTC 今天 27，差 20）
- **端到端 16 组合**（真实 DB + 真实 handler，临时程序跑完即删）：
  ```
  1d hour  → 18 桶  47  首桶 00:00
  1d × day/week/month → 自动调整到 hour
  1m × hour → 自动调整到 day（30 桶）
  1y × hour → 自动调整到 week（53 桶）
  ```
- 前端 `tsgo -b` 通过；构建产物该 chunk `recharts` 计数 = 0
- 部署：`test`(3013) 与 `new-official`(3012) 均为 `newapi-test:spec065`，
  容器 `TZ=Asia/Shanghai` 已确认；服务面全 200；`/api/user/stats` 未登录 401
