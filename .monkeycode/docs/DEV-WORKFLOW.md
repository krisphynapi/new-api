# New API 开发与发布约定

唯一仓库为 GitHub `https://github.com/krisphynapi/new-api.git`（`origin`）。从 `origin/main` 开发，提交后推送 GitHub 分支，检查通过后合并 PR。历史快照与临时部署记录不代表当前生产状态。

## 构建与发布

按 [开发规范](../../CONTRIBUTING.md) 运行本地检查；生产发布按 [双节点发布手册](../../scripts/ci/README.md) 执行。测试站 `new-api-test-mode` 使用独立数据库与缓存。变更生产需明确授权，禁止直接替换 `/new-api` 或向服务器同步源码。旧 `new-api-test-1.5.4`、`new-api-billing-retry-fix` 和 `/data/new-api-deploy-backups/` 是历史记录。

## 仓库门禁（动手前必读）

- 根目录 `AGENTS.md`：通用编码、数据库三方言、JSON 包装、测试质量、前端复用等硬规则。
- 触及前端：`web/AGENTS.md`。
- 触及计费（文件清单见 `AGENTS.md` 的 Billing rules gate）：必须完整读 `.agents/rules/billing.md`，
  再按需读 `pkg/billingexpr/expr.md`。
- 数据库行为变更：SQLite / MySQL / PostgreSQL 三方实测，迁移要覆盖全新库、旧版升级、重复启动。
- 项目归属信息（new-api / QuantumNous 的品牌与版权）不得删除或替换。
