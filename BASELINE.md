# 基线快照（2026-12-01）

本仓库于 2026-12-01 在 Forgejo 实例 `154.64.249.184:18101` 重建为干净基线：旧的提交历史已剥离，
只保留当前源码树与现行规范文档。剥离前的完整旧历史（两个分支、三个 release 标签）已打包在机房备份目录
`repo-bundle/forgejo-newapi-pre-baseline-20261201.bundle`，可用 `git bundle verify <file>` 校验后恢复。

## 快照溯源

| 项 | 值 |
|---|---|
| 基线树来源提交 | `70ae1092849930bfc86f9e2216fd43fe1553e2f1` |
| 代码基线（线上二进制构建点） | `943311fbfdbd`，标签 `release-20261129` |
| 基线树相对代码基线 | `943311f` 之后三个提交均为文档清理，无 Go / 前端源码改动 |
| 线上运行二进制 | sha256 前缀 `29614d69c9f1b6…e9bd1`，版本串 `-rice-quota-panel`，由 `943311f` 干净构建（`vcs.modified=false`） |
| 完整历史真源 | GitCode `2601_96841314/New-api`，分支 `feat/auto-key-rotation` |

## 远端布局

- `origin`（本地基线镜像）：Forgejo `http://154.64.249.184:18101/new-api/new-api.git`，默认分支 `main`。
- `upstream`（完整历史真源）：GitCode `https://gitcode.com/2601_96841314/New-api.git`，分支 `feat/auto-key-rotation`。
- 本地开发检出：`/home/harness/New-api`，`origin` 指向 Forgejo，`upstream` 指向 GitCode。

## 旧历史恢复方式（应急）

```bash
git bundle verify /data/backup/newapi/repo-bundle/forgejo-newapi-pre-baseline-20261201.bundle
git fetch /data/backup/newapi/repo-bundle/forgejo-newapi-pre-baseline-20261201.bundle --all
```
