# Requirements Document

## Introduction

本文档定义「模型状态页面（`/model-monitor`）紧跟配置变动」的需求。当前改名与分组/模型增删后，模型状态页存在显示滞后：分组改名后历史统计残留旧组名、模型元数据改名不迁移渠道模型名与计费数据、配置变更无主动刷新机制。改造后，分组改名与模型改名均执行全量引用迁移，配置保存成功后主动触发模型状态页刷新，使页面在秒级内反映最新配置。

## Glossary

- **System（系统）**：Krisphyn New API 付费站及其测试站的后端服务与前端页面。
- **模型状态页（Model Status Page）**：路由 `/model-monitor` 的前端页面，展示每个模型与分组的成功率、首字延迟、吞吐、探针状态。
- **状态管理页（Status Management Page）**：路由 `/monitor-admin`，配置模型状态页的阈值、分组显示开关等。
- **分组（Group）**：模型计费与路由的分组维度，名称存于 `group_ratio` 及相关表。
- **模型元数据（Model Metadata）**：`models` 表中模型的展示名、描述、图标、供应商等记录。
- **渠道模型名（Channel Model Name）**：渠道 `models` 字段与 `abilities` 表中实际路由使用的模型名。
- **性能记录（Perf Metrics Record）**：`perf_metrics` 表中按 `model_name`、`group` 聚合的历史请求统计。
- **全量迁移（Full Rename Migration）**：改名时同步更新所有引用旧名的存储位置，使计费与统计连续。
- **主动失效（Active Invalidation）**：配置保存成功后，前端主动使相关查询缓存失效并重新取数。

## Requirements

### Requirement 1: 分组改名全量迁移

**User Story:** AS 管理员, I want 分组改名后模型状态页立即显示新组名, so that 历史统计与新配置一致。

#### Acceptance Criteria

1. WHEN 管理员通过系统设置重命名分组, 系统 SHALL 在 `channels`、`tokens`、`abilities`、`users`、`plans`、`tasks`、`options` 中把旧组名替换为新组名。
2. WHEN 管理员重命名分组, 系统 SHALL 把 `perf_metrics` 表中该旧组名的历史记录 `group` 字段更新为新组名。
3. WHEN 分组改名迁移完成, 模型状态页 SHALL 只显示新组名，不显示被迁移的旧组名。
4. IF 分组改名迁移事务失败, 系统 SHALL 回滚该次改名的全部变更。

### Requirement 2: 模型元数据改名全量迁移

**User Story:** AS 管理员, I want 模型元数据改名后模型状态页与计费都显示新名, so that 改名不会造成统计断裂或计费错误。

#### Acceptance Criteria

1. WHEN 管理员重命名模型元数据, 系统 SHALL 把所有渠道 `models` 字段中精确匹配的旧模型名替换为新模型名。
2. WHEN 管理员重命名模型元数据, 系统 SHALL 更新 `abilities` 表中旧模型名对应的记录为新模型名。
3. WHEN 管理员重命名模型元数据, 系统 SHALL 把 `perf_metrics` 表中旧模型名的历史记录 `model_name` 更新为新模型名。
4. WHEN 管理员重命名模型元数据, 系统 SHALL 把价格倍率配置中旧模型名对应的键迁移为新模型名并保留原值。
5. WHEN 模型改名迁移完成, 系统 SHALL 移除模型状态页中旧模型名的残留显示。
6. IF 新模型名与已有模型名冲突, 系统 SHALL 拒绝改名并保持所有数据不变。

### Requirement 3: 模型与分组增删即时反映

**User Story:** AS 管理员, I want 新增或删除分组/模型后模型状态页立即更新, so that 页面与可用路由一致。

#### Acceptance Criteria

1. WHEN 管理员新增模型并配置到渠道, 系统 SHALL 在 `abilities` 更新后的下一次模型状态页取数中包含该新模型。
2. WHEN 管理员删除模型或从渠道移除模型, 系统 SHALL 在 `abilities` 更新后的下一次模型状态页取数中排除该模型。
3. WHEN 管理员新增或删除分组, 系统 SHALL 在保存成功后使模型状态页的分组列表重新取数。

### Requirement 4: 保存即刷新

**User Story:** AS 管理员, I want 在设置页保存后已打开的模型状态页自动刷新, so that 无需手动刷新或等待轮询。

#### Acceptance Criteria

1. WHEN 管理员保存分组设置成功, 前端 SHALL 主动使 `['model-monitor']`、`['pricing']`、`['cache-hit-rates']` 查询失效并重新取数。
2. WHEN 管理员保存模型元数据成功, 前端 SHALL 主动使 `['model-monitor']`、`['pricing']`、`['cache-hit-rates']` 查询失效并重新取数。
3. WHEN 管理员在状态管理页保存配置成功, 模型状态页 SHALL 立即使用新配置，且不再依赖重新进入页面。
4. WHEN 模型状态页的刷新按钮被触发, 系统 SHALL 同时失效主数据、配置、排除分组与测活状态查询。

### Requirement 5: 迁移正确性与安全

**User Story:** AS 系统运维者, I want 改名迁移安全可回滚, so that 配置变更不会破坏数据。

#### Acceptance Criteria

1. WHEN 执行全量迁移, 系统 SHALL 在单个数据库事务内完成全部存储位置的更新。
2. WHEN 迁移涉及 `perf_metrics` 或价格倍率, 系统 SHALL 保留原值，仅替换名称键。
3. WHEN 迁移完成, 系统 SHALL 刷新后端内存缓存（渠道缓存、分组倍率映射、缓存命中率缓存）。
4. IF 迁移过程中任一存储位置更新失败, 系统 SHALL 回滚事务并返回错误信息。
