# Requirements Document

## Introduction

本文档定义「模型广场缓存命中率」样本时效性的改造需求。当前实现取每个统计范围内最近 200 条请求日志计算缓存命中率，日志无时间下界，导致陈旧样本长期影响结果。改造后统一口径为「严格 2 小时时间窗内最近 30 条请求」，样本不足时明确标识，避免用不足样本得出命中率结论。

## Glossary

- **System（系统）**：Krisphyn New API 付费站及其测试站的后端服务与「模型广场」前端页面。
- **缓存命中率（Cache Hit Rate）**：某统计范围内请求命中上下文缓存的 token 占比，以百分比表示。
- **请求日志（Request Log）**：记录一次模型请求的 `Log` 记录，含 `prompt_tokens`、`other.cache_tokens`、`created_at`、`model_name`、分组等字段。
- **统计范围（Scope）**：缓存命中率的聚合维度，取值为「分组」或「分组 × 模型」。
- **样本（Sample）**：参与一次缓存命中率计算的单条请求日志。
- **时间窗（Time Window）**：从计算时刻向前推 2 小时的闭区间 `[now-2h, now]`。
- **样本不足（Insufficient Sample）**：时间窗内可用请求日志少于 30 条的状态。
- **极值修剪（Trim）**：对样本命中率排序后去除最高 3 个与最低 3 个值再求平均的计算步骤。
- **缓存命中率缓存（Cache Hit Rates Cache）**：`GetCacheHitRates` 中已有的一次结果内存缓存，当前有效期 1 分钟。

## Requirements

### Requirement 1

**User Story:** AS 模型广场浏览者, I want 缓存命中率只反映近期真实请求, so that 展示的数据不被数小时前的陈旧样本误导。

#### Acceptance Criteria

1. WHEN 系统计算任统计范围的缓存命中率, 系统 SHALL 只选取 `created_at` 落在时间窗 `[now-2h, now]` 内的请求日志。
2. WHEN 系统筛选时间窗内的请求日志, 系统 SHALL 按 `created_at DESC, id DESC` 排序后只取前 30 条作为样本。
3. WHEN 时间窗内的请求日志少于 30 条, 系统 SHALL 将该统计范围标识为样本不足。
4. 系统 SHALL 在样本不足时以空值返回该统计范围的缓存命中率，使前端展示为无数据。

### Requirement 2

**User Story:** AS 模型广场浏览者, I want 缓存命中率的计算方式与现有口径一致, so that 改造不改变命中率的数值含义。

#### Acceptance Criteria

1. WHEN 系统对 30 条样本计算缓存命中率, 系统 SHALL 沿用现有的 token 占比公式（Claude 模型计入 cache_tokens 与 cache_creation_tokens）。
2. WHEN 样本数大于 6, 系统 SHALL 先去除命中率最高 3 个与最低 3 个值再求平均。
3. WHEN 样本数不大于 6, 系统 SHALL 对全部样本直接求平均，且不执行极值修剪。
4. WHEN 请求日志的 `other` 字段无法解析, 系统 SHALL 将该请求的缓存命中数按 0 计入样本。

### Requirement 3

**User Story:** AS 模型广场浏览者, I want 分组与分组×模型两个维度的命中率口径一致, so that 各展示层级的数据口径统一。

#### Acceptance Criteria

1. WHEN 系统计算分组维度缓存命中率, 系统 SHALL 在时间窗内按分组过滤后取最近 30 条样本。
2. WHEN 系统计算分组×模型维度缓存命中率, 系统 SHALL 在时间窗内按分组与模型名过滤后取最近 30 条样本。
3. 系统 SHALL 对「分组」与「分组×模型」两个维度应用相同的样本不足判定与极值修剪规则。

### Requirement 4

**User Story:** AS 系统运维者, I want 样本窗口参数可维护, so that 未来调整时间窗长度与样本上限无需改代码。

#### Acceptance Criteria

1. 系统 SHALL 将「时间窗小时数」定义为可配置参数，默认值为 2。
2. 系统 SHALL 将「样本上限条数」定义为可配置参数，默认值为 30。
3. WHEN 配置参数缺失或非法, 系统 SHALL 使用默认值 2 小时与 30 条。

### Requirement 5

**User Story:** AS 系统运维者, I want 现有缓存命中率缓存不改变时效性, so that 页面刷新频率维持现状。

#### Acceptance Criteria

1. 系统 SHALL 保留 `GetCacheHitRates` 的 1 分钟结果内存缓存机制。
2. WHEN 内存缓存命中且未超过 1 分钟, 系统 SHALL 直接返回缓存结果而不重新查询请求日志。
