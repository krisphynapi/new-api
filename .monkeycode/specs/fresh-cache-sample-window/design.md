# 模型广场缓存命中率样本时效性改造

Feature Name: fresh-cache-sample-window
Updated: 2026-11-17

## Description

将「模型广场」缓存命中率的样本来源从「最近 200 条、无时间下界」改造为「严格 2 小时时间窗内最近 30 条请求」。时间窗内样本不足 30 条时返回空值，前端展示为「—」。保留既有 token 占比公式与极值修剪规则，保留 `GetCacheHitRates` 的 1 分钟结果内存缓存。窗口小时数（2）与样本上限（30）以包内常量定义。

## Architecture

```mermaid
graph TD
    A[模型广场 pricing/index.tsx] -->|useCacheHitRates 每60s| B[GET /api/perf-metrics/cache-hit-rates]
    B --> C[controller.GetCacheHitRates]
    C --> D[model.GetCacheHitRates]
    D -->|内存缓存1分钟| E{命中缓存?}
    E -->|是| Z[返回缓存结果]
    E -->|否| F[GetEnabledGroupModels 遍历分组]
    F --> G[recentCacheHitRate 按范围计算]
    G --> H[查询请求日志: type IN Consume/Error, created_at >= now-2h, 按时间倒序 LIMIT 30]
    H --> I{样本数 >= 30?}
    I -->|否| J[返回 nil 空值]
    I -->|是| K[trim 去头尾各3个极值后平均]
    K --> L[返回命中率百分比]
    J --> Z
    L --> Z
```

数据流保持「前端轮询 → controller → model 层聚合」的现有结构，改造集中在 `recentCacheHitRate` 的查询条件与样本判定。

## Components and Interfaces

### model/cache_hit_rate.go

- `recentCacheHitRate(group, name string) (*float64, error)`：核心改造点。查询追加 `created_at >= now-2h` 条件，`LIMIT` 由 200 改为 30，并在计算前判定 `len(logs) < 30` 时返回 `nil`。
- 常量新增：
  - `cacheHitSampleWindowHours = 2`
  - `cacheHitSampleLimit = 30`
- `trimmedCacheHitRate(rates []float64) *float64`：保持不变（>6 条去头尾各 3 个极值）。
- `GetCacheHitRates()`：保持 1 分钟内存缓存逻辑不变。
- `Log` 查询字段维持 `prompt_tokens, other`，追加 `created_at` 用于时间过滤（若查询需按时间倒序，`created_at` 已在排序中使用，无需额外 select）。

### 请求日志查询

- 过滤条件：`type IN {LogTypeConsume, LogTypeError}` + 可选 `group` + 可选 `model_name` + `created_at >= now - 2h`。
- 排序：`created_at DESC, id DESC`（ClickHouse 用 `clickHouseLogOrder("")`）。
- 上限：`LIMIT 30`。

### 前端

- 无改动。`CacheHitRates` 中某范围值为 `null` 时，现有组件已展示「—」。

## Data Models

无需新增或修改数据库表。`CacheHitRates`、`Log` 结构保持不变。

- 时间窗下界计算：`cutoff := time.Now().Add(-time.Duration(cacheHitSampleWindowHours) * time.Hour).Unix()`，SQL 条件 `created_at >= ?`。
- `created_at` 字段为秒级 Unix 时间戳，与 `cutoff` 单位一致。

## Correctness Properties

1. 时间边界：样本 `created_at` 必须满足 `created_at >= now-2h` 且 `created_at <= now`；边界值 `now-2h` 包含在内。
2. 样本上限：任一统计范围参与计算的样本数不超过 30。
3. 样本不足不变式：当 `len(logs) < 30` 时，函数返回 `nil`，不产生命中率数值。
4. 口径一致性：分组与分组×模型维度使用同一 `recentCacheHitRate` 函数，规则完全一致。
5. trim 不变式：`len(rates) > 6` 时去头尾各 3 个；否则不去极值；返回值 ∈ [0, 100]。
6. 容错不变式：`other` 解析失败的请求以命中数 0 计入，不中断整批计算。

## Error Handling

- 日志查询失败：沿用现有行为，`recentCacheHitRate` 返回 error，`GetCacheHitRates` 向上传递，controller 返回 500。
- `other` 字段非法 JSON：忽略解析错误，按 0 命中计入（与现状一致）。
- 时间窗内无任何日志：`len(logs) == 0 < 30`，返回 `nil`，前端显示「—」。
- 配置常量非法：常量为编译期固定值（2/30），不存在运行时非法输入；如未来改为可配置，需增加默认值回退。

## Test Strategy

- 单元测试（`model/cache_hit_rate_test.go` 新增）覆盖：
  1. 时间窗外样本被排除：构造 31 条日志，其中 2 条 `created_at` 早于 `now-2h`，断言只计入窗内 29 条 → 样本不足返回 nil。
  2. 样本上限：构造 40 条窗内日志，断言只取最新 30 条。
  3. 样本不足：构造 29 条窗内日志 → 返回 nil；构造 30 条 → 返回非空。
  4. trim 逻辑：30 条中含明显极值时，验证去头尾各 3 个后的平均值。
  5. `other` 解析失败：构造非法 `other` 的日志，验证按 0 计入且不报错。
  6. 两维度一致：对相同数据分别以 `(group, "")` 与 `(group, name)` 调用，验证判定与计算规则一致。
- 验证方式：在 `golang:1.26.10-alpine` 容器内 `go test ./model/ -run TestRecentCacheHitRate -count=1`。
- 部署验证：构建镜像后部署 test，调用 `/api/perf-metrics/cache-hit-rates` 观察样本不足分组返回 `null`，前端显示「—」。

## References

[^1]: (File#model/cache_hit_rate.go) - 缓存命中率计算现状与改造点
[^2]: (File#web/src/hooks/use-cache-hit-rates.ts) - 前端轮询与缓存
[^3]: (File#web/src/features/pricing/index.tsx) - 模型广场展示
[^4]: (File#controller/perf_metrics.go#115) - GetCacheHitRates 接口
