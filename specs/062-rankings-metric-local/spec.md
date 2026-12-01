# spec 062 · 排行榜「热门用户」切换指标不刷新页面、不重置周期

## 一、老板反馈

> 「现在排行榜热门用户不是可以按照 token 或者是说按照请求数量吗？那我现在为什么是
> 说**我一切换它就要刷新一次页面**，然后希望就是说不需要它原本就加载出来哦，
> **我一点它就立马显示就行了**。而且我原本怎么显示的是**日**的，然后呢，
> 我给他切完成就是多少多少次就**立马调成周**的了。」

两个症状：

1. 切换 `Tokens` / `Requests` → **整页闪 Skeleton**（像是刷新）
2. 切换后**周期从「日」被重置成「周」**

## 二、根因

```
index.tsx:
  const metric = search.metric === 'request' ? 'request' : 'token'   // ← 来自 URL
  const period = VALID_PERIODS.includes(search.period) ? search.period : 'week'

  handleMetricChange = (next) => navigate({ to:'/rankings', search: prev => ({...prev, metric:next}) })

use-rankings.ts:
  queryKey: ['rankings', period, metric]
  ❌ 没有 placeholderData
```

1. **指标在 URL 里** ⇒ 切指标必须 `navigate()` ⇒ 走一遍路由（`beforeLoad` +
   `validateSearch` + 组件渲染）⇒ `rankingsQuery.isLoading` 变 true ⇒ 命中
   `rankingsQuery.isLoading ? <RankingsLoading/>` ⇒ **整页 Skeleton**。
2. **周期回退**：`period` 缺省兜底是 `'week'`。URL 里没有 `period` 时，切指标后
   `search.period` 仍为空 ⇒ 落回 `'week'` ⇒ 老板看到的「日 → 周」。

## 三、修法

| 改动 | 作用 |
|---|---|
| `metric` 改为**组件本地 `useState`**，`handleMetricChange` 只 `setMetric` | 切指标**不产生任何导航**，period 完全不受影响 |
| `useRankings` 加 `placeholderData: keepPreviousData` | 新 queryKey 的数据到达前沿用旧数据，**零 loading、无闪烁** |

深链兼容：初始值仍读一次 `?metric=request`，只是之后不再写回 URL
（老板要的是「本地切换」，不是可分享的指标链接）。

`period` **保留在 URL**（周期是页面级视图，可分享/前进后退语义更自然），
它的切换同样受益于 `placeholderData`，不再闪 Skeleton。

## 四、改动清单

| 文件 | 改动 |
|---|---|
| `web/src/features/rankings/index.tsx` | `metric` → `useState`；`handleMetricChange` → `setMetric` |
| `web/src/features/rankings/hooks/use-rankings.ts` | `placeholderData: keepPreviousData` |

## 五、验证（★ /rankings 是公开页，可做真实浏览器 E2E）

1. 无头 Edge 打开 `http://154.201.69.191:3013/rankings?period=today`
2. 点「Requests」→ 断言：
   - **未发生路由跳转**（URL 仍为 `period=today`，且 `metric` 不被写入）
   - **周期仍是「日」**（高亮项 + `period` 未变）
   - **没有出现整页 Skeleton**（切换前后表格行数始终 > 0）
3. 截图留证
