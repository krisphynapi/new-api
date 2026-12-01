# Implementation Tasklist: model-status-live-sync

## Task 1: 模型改名全量迁移（后端）
- 文件：`model/model_meta.go`、`controller/model_meta.go`
- 新增 `RenameModelMetadata(oldName, newName string) error`，单事务内迁移：
  - channels.models 精确匹配旧名 → 新名 + UpdateAbilities
  - abilities.model 旧名 → 新名（处理唯一键冲突去重）
  - perf_metrics.model_name 旧名 → 新名
  - 8 个价格 map 键迁移（ModelRatio/CompletionRatio/ModelPrice/CacheRatio/CreateCacheRatio/ImageRatio/AudioRatio/AudioCompletionRatio）
- UpdateModelMeta 检测改名时调用迁移；冲突检查已有
- 迁移后刷新 channel cache + cacheHitRatesCache
- 验证：`go build ./...`

## Task 2: 分组改名迁移 perf_metrics（后端）
- 文件：`model/group_settings.go`
- 在 SaveGroupSettings 改名事务内新增 `UPDATE perf_metrics SET group = newName WHERE group = oldName`
- 验证：改名单测 + 缓存刷新

## Task 3: 后端单测
- 文件：`model/model_meta_rename_test.go`（新增）
- 覆盖：全量迁移、冲突拒绝、事务回滚、精确匹配、分组迁移 perf_metrics
- 验证：`go test ./model/ -run TestRename -count=1`

## Task 4: 前端保存即刷新
- 文件：新增 `lib/query-invalidation.ts` helper；改 `ratio-settings-card.tsx`、`model-mutate-drawer.tsx`、`model-monitor/index.tsx`、`monitor-admin` 配置保存处
- 分组/模型/配置保存成功后失效 `['model-monitor']`、`['pricing']`、`['cache-hit-rates']`
- 监控页刷新按钮扩展失效 config/excluded-groups/ping-state
- 消除 config.ts 模块缓存滞后
- 验证：vitest + typecheck + build

## Task 5: 构建部署 test 验证
- 重新构建前端 + Go + 镜像，部署 test 3039
- 实测：改名/增删分组模型后模型状态页即时反映

## Task 6: 上生产（用户确认后）
- 部署生产 3036，保留回滚，验证健康

## Task 7: 收尾
- 提交实现代码（不含 bun.lock），更新文档
