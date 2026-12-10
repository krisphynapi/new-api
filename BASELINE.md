# 基线与部署状态（2026-12-10 融合版）

## 唯一基线（重要）

- **唯一主源码** = 服务器树 `/opt/new-api-build/src`（rice 重构、富内容发货、指纹队列版所在的那棵），
  已与本机 market 线（补货、三方售后工单、delivery 快照强校验）三路合并。
- 合并工作区 = 本仓库 `/home/harness/New-api`，分支 **`merge/server-baseline`**，
  融合提交 `956fbb7ab` → `40e8c4e3d` → `f3dd85ce0`。合并前快照 `61d54053a`，公共祖先 `46bd79304`。
- **漂移线判定**：GitCode `feat/auto-key-rotation`（`d170c8f17`，2026-12-10）不含 market 后端、
  rice 为旧版，**不是基线，不得再当作真源或参考**。旧 BASELINE 中"完整历史真源 = GitCode"的说法已作废。
- 服务器树与本仓库工作区已逐文件对齐；后续改动一律在本仓库进行，改完同步 `/opt/new-api-build/src`。

## 线上运行版本（2026-12-10 部署）

| 环境 | 容器 | 二进制 sha256 前缀 | 说明 |
|---|---|---|---|
| 生产 | `new-api-slot-3038`（`/data/new-api/new-api`） | `0da34f914afd189a` | 融合版；上一版备份 `/data/new-api-deploy-backups/merged-20261210/new-api.prev-9fd780c8` |
| 测试 | `new-api-test-mode`（`/data/new-api-test-bin/new-api`） | `2ade903eec29b931` | 连生产库 `newapi_paid`；含指纹页 dubias 式结果面板（色图/logo/排名/彩带）；上一版备份 `/data/new-api-test-bin/new-api.prev-0da34f91` |

前端产物：`dist-built/`（73MB，由本仓库 `web/dist` rsync 生成），测试/生产共用同一构建。

## 域名

- 生产：`api.krisphyn.cc` / `1145.pro` / `www.codm.top` → 3038（nginx 在 `/opt/1panel/www/conf.d/`）
- 测试：`test.krisphyn.cc` → 3039

## 构建要点（本机 client）

- Go：`CGO_ENABLED=0 GOARCH=amd64 PATH=/usr/local/go/bin:$PATH GOWORK=off GOFLAGS=-mod=mod go build -ldflags "-s -w" -o 二进制 .`
- 前端：`web/` 下 `./node_modules/.bin/rsbuild build`，产物 `web/dist` → rsync 到 `dist-built/`
- 部署：二进制 gzip 后经中转上传服务器，备份当前 → 原子替换 → `docker restart` 容器

## 仓库快照溯源（历史）

- 本仓库于 2026-12-01 在 Forgejo 实例 `154.64.249.184:18101` 重建为干净基线，基线树来源提交
  `70ae1092849930bfc86f9e2216fd43fe1553e2f1`，代码基线 `943311fbfdbd`（标签 `release-20261129`）。
- 剥离前的完整旧历史已打包：`repo-bundle/forgejo-newapi-pre-baseline-20261201.bundle`，应急恢复：

```bash
git bundle verify /data/backup/newapi/repo-bundle/forgejo-newapi-pre-baseline-20261201.bundle
```

## 远端布局

- `origin`：Forgejo `http://154.64.249.184:18101/new-api/new-api.git`，默认分支 `main`。
- `upstream`：GitCode `https://gitcode.com/2601_96841314/New-api.git`（仅作镜像备份，其
  `feat/auto-key-rotation` 上的 `d170c8f17` 为漂移提交，不作为基线）。
- 本地开发检出：`/home/harness/New-api`。
