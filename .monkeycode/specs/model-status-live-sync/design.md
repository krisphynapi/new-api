# 模型状态页配置实时同步

Feature Name: model-status-live-sync
Updated: 2026-11-17

## Description

使模型状态页（`/model-monitor`）紧跟配置变动：分组改名与模型元数据改名执行全量引用迁移（含历史统计与价格数据），配置保存成功后主动触发模型状态页刷新。改名迁移在单事务内完成并保证计费与统计连续；前端保存动作失效相关查询，实现当前标签页秒级刷新。

## Architecture

```mermaid
graph TD
    A[管理员在设置页保存] --> B{变动类型}
    B -->|分组改名| C[controller/group.go + model/group_settings.go]
    B -->|模型改名| D[controller/model_meta.go + model/model_meta.go]
    C --> C1[事务迁移 channels/tokens/abilities/users/plans/tasks/options 组名]
    C --> C2[迁移 perf_metrics.group 旧名到新名]
    C --> C3[迁移 GroupRatio/GroupGroupRatio 键]
    D --> D1[事务迁移 channels.models 精确匹配旧名]
    D --> D2[迁移 abilities.model]
    D --> D3[迁移 perf_metrics.model_name]
    D --> D4[迁移价格 map 键: ModelRatio/CompletionRatio/ModelPrice/CacheRatio/CreateCacheRatio/ImageRatio/AudioRatio/AudioCompletionRatio]
    C1 --> E[刷新内存缓存: channel cache/group ratio/cacheHitRatesCache]
    D1 --> E
    E --> F[前端 onSuccess invalidate ['model-monitor'] ['pricing'] ['cache-hit-rates']]
    F --> G[模型状态页重新取数, 显示新名]
```

## Components and Interfaces

### 后端：模型改名全量迁移

- `model/model_meta.go`：新增 `RenameModelMetadata(oldName, newName string) error`（或扩展 `Model.Update()` 检测 `ModelName` 变化）。在 `metadataTransaction` 单事务内：
  1. 更新 `models` 表元数据名（现有 `Model.Update()`）。
  2. 遍历 `channels`，把 `models` 字段中**精确等于** oldName 的项替换为 newName，调用 `UpdateAbilities(tx)`。
  3. `UPDATE abilities SET model = newName WHERE model = oldName`（注意主键/唯一索引冲突，需先删后插或 ON CONFLICT 处理）。
  4. `UPDATE perf_metrics SET model_name = newName WHERE model_name = oldName`。
  5. 迁移价格 map：读取 `ModelRatio`/`CompletionRatio`/`ModelPrice`/`CacheRatio`/`CreateCacheRatio`/`ImageRatio`/`AudioRatio`/`AudioCompletionRatio` 对应 JSON，把键 oldName 改名 newName（保留值），通过现有 `UpdateXxxByJSONString` 写回（触发 OptionMap 刷新）。
- `controller/model_meta.go:UpdateModelMeta`：调用迁移逻辑；实现 `IsModelNameDuplicated` 已有冲突检查（Reqt 2.6）。
- 事务边界：复用 `metadataTransaction`；价格 map 写回也应在同一事务上下文或紧随其后（若价格写回接口不支持 tx，需在事务提交后立即执行并记录失败）。

### 后端：分组改名迁移 perf_metrics

- `model/group_settings.go`：现有分组改名 `SaveGroupSettings` 已迁移 channels/tokens/abilities/users/plans/tasks/options 并刷新内存缓存（`:161-307`）。新增：在同一事务内 `UPDATE perf_metrics SET group = newName WHERE group = oldName`。
- `controller/group.go`：无需改动（调用现有 SaveGroupSettings）。

### 后端：缓存刷新

- `model/group_settings.go:295-307` 已刷新 channel cache 与 `cacheHitRatesCache`，保持。
- 模型改名后需刷新：`InitChannelCache()`（abilities 已变）、`cacheHitRatesCache` 清零、价格 map 经 `UpdateXxxByJSONString` 自动刷新 OptionMap。

### 前端：保存即刷新

- 新增统一失效 helper（如 `lib/query-invalidation.ts`）：`invalidateModelStatusViews(queryClient)` = 失效 `['model-monitor']`、`['pricing']`、`['cache-hit-rates']`。
- `web/src/features/system-settings/models/ratio-settings-card.tsx:462-524`：分组保存 onSuccess 调用 helper。
- `web/src/features/models/components/drawers/model-mutate-drawer.tsx:219-221`：模型保存 onSuccess 增加失效 `['model-monitor']`、`['cache-hit-rates']`（已有 `['pricing']`）。
- `web/src/features/model-monitor/index.tsx:234-236`：刷新按钮扩展为同时失效主数据、配置、`['model-monitor','excluded-groups']`、ping-state。
- 状态管理配置（`monitor-admin`）保存成功后触发 `['model-monitor']` 失效，且 `model-monitor` 页读取配置改为 reactive（纳入 react-query 或订阅失效），消除 `config.ts:141` 模块缓存导致的"必须重进页面"。

## Data Models

- 复用现有 `models`、`channels`、`abilities`、`perf_metrics`、`options` 表，无需新增表。
- `abilities` 迁移需处理唯一索引冲突：`abilities` 主键通常为 `(channel_id, model)`，改名前若 newName 已在同一 channel 存在，需去重（保留其一）。
- 价格 map 结构为 `map[string]float64`（模型名→倍率），迁移仅改键名。

## Correctness Properties

1. 事务原子性：改名迁移的所有存储位置更新在单事务内，任一失败全部回滚。
2. 计费连续性：价格 map 迁移仅替换键名，值保持不变；迁移前后同名模型的计费结果一致。
3. 名称唯一性：newName 与已有模型名/分组名冲突时拒绝改名，数据不变。
4. 无旧名残留：迁移成功后 `perf_metrics`、价格 map、`abilities`、`channels.models` 中不再含被迁移的旧名。
5. 精确匹配：渠道模型名替换仅针对精确等于 oldName 的项，不影响模糊匹配规则（`NameRule != exact` 的模型不强制迁移渠道，仅迁移元数据与统计）。
6. 前端时效性：保存动作成功后 1 秒内发起 `['model-monitor']` 重新取数。

## Error Handling

- 名称冲突：返回明确错误（"模型名称已存在"/分组同名），不执行迁移。
- 事务失败：回滚并返回错误，前端 toast 提示，不触发失效。
- `abilities` 唯一键冲突：迁移时对新名已存在的记录去重，避免唯一约束错误。
- 价格 map 写回失败：事务回滚；若写回接口在事务外，需补偿回滚已迁移的名称（记录旧值以便回滚）。
- 前端失效失败：不影响保存成功的用户提示，仅记录日志。

## Test Strategy

- 后端单测（`model/model_meta_test.go` 新增）：
  1. 模型改名迁移所有引用（渠道 models、abilities、perf_metrics、8 个价格 map 键），断言旧名消失、新名与值正确。
  2. 名称冲突时拒绝且数据不变。
  3. 事务回滚：注入一个失败步骤，断言所有存储位置未变。
  4. 精确匹配：渠道含 `gpt-4` 与 `gpt-4-preview`，改 `gpt-4` 不影响 `gpt-4-preview`。
  5. 分组改名迁移 perf_metrics.group，并验证内存缓存刷新。
- 前端单测：helper `invalidateModelStatusViews` 被调用的 queryKey 正确。
- 验证方式：golang 容器 `go test ./model/ -run TestRenameModel -count=1`；vitest 跑前端失效测试；部署 test 后实测改名/增删即时反映。

## References

[^1]: (File#model/model_meta.go#261) - 模型元数据更新（当前仅改元数据表）
[^2]: (File#model/group_settings.go#20) - 分组改名迁移与缓存刷新
[^3]: (File#controller/perf_metrics.go#15) - 模型状态页数据聚合
[^4]: (File#web/src/features/model-monitor/index.tsx#164) - 主查询与失效
[^5]: (File#web/src/features/model-monitor/config.ts#141) - 模块级配置缓存
