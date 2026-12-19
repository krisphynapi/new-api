# New API 基线与发布

唯一主线为 GitHub [`krisphynapi/new-api`](https://github.com/krisphynapi/new-api) 的 `origin/main`。开发分支、服务器上的旧源码和正在运行的容器都不能替代主线。生产版本以生产节点的活动槽、镜像 revision、程序 SHA-256 和唯一后台 worker 为准。旧双节点仅作为备用或回退环境。

开发流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。构建、生产预检、签名发布和应用回滚见 [发布手册](scripts/ci/README.md)。测试站使用隔离数据库。生产数据库只向前迁移。

## 2026-12-10 历史融合记录

`merge/server-baseline` 曾融合 Rice、富内容发货、指纹队列、market 补货、三方售后和 delivery 快照强校验。融合提交 `956fbb7ab` → `40e8c4e3d` → `f3dd85ce0`，合并前快照 `61d54053a`，公共祖先 `46bd79304`。当时的 `new-api-slot-3038`、`new-api-test-mode` 和 `/data/new-api-deploy-backups/new-api.prev-706d358f` 仅供追溯，不是发布目标。

## 仓库快照溯源（历史）

- 本仓库于 2026-12-01 在 Forgejo 实例 `154.64.249.184:18101` 重建为干净基线，基线树来源提交
  `70ae1092849930bfc86f9e2216fd43fe1553e2f1`，代码基线 `943311fbfdbd`（标签 `release-20261129`）。
- 剥离前的完整旧历史已打包：`repo-bundle/forgejo-newapi-pre-baseline-20261201.bundle`，应急恢复：

```bash
git bundle verify /data/backup/newapi/repo-bundle/forgejo-newapi-pre-baseline-20261201.bundle
```

旧地址 `http://154.64.249.184:18101/new-api/new-api.git` 与 `https://gitcode.com/2601_96841314/New-api.git` 已停用。旧工作流归档在 `scripts/ci/archive/`，不会被执行。
