# New API 开发与发布约定

本文件是**工作流**的唯一现行版本，取代此前散落在 `/home/harness/NEWAPI-DEV-WORKFLOW.md` 的说明（内容已并入并更新）。
状态事实见 [`CURRENT-STATE-20261128.md`](CURRENT-STATE-20261128.md)。

## 1. 远端与真源

- **对外推送远端只保留两个**：`github`（GitHub `https://github.com/krisphynapi/new-api.git`）与 `upstream`（GitCode `https://gitcode.com/2601_96841314/New-api.git`）。
- **`origin`（本地 Forgejo `http://127.0.0.1:18101/new-api/new-api.git`）不再作为提交、推送或真源**；remote 条目可保留作历史镜像，不主动 `push`，也不再以它校验工作树同步。
- 本地开发检出：`/home/harness/New-api`；当前工作分支 `merge/server-baseline`，GitHub `main` 与 GitCode 同名分支跟踪同一基线。
- 生产服务器不保留源码副本，只保留运行二进制与回滚备份；回溯历史走 GitHub / GitCode。
- 本地检出不允许出现未提交改动；出现即视为漂移，当轮结束前必须提交并推送到上述两个远端，或还原。

## 2. 每次改动都必须闭环

1. 改动完成后，无论是否部署，都要 `commit`；提交后同步推 `github`（GitHub）与 `upstream`（GitCode），两个远端同分支同提交；不再推送 `origin`（Forgejo）。
2. 发布到环境的构建，必须能在提交历史里定位；禁止「改了不提交、直接从脏树编译上线」。
3. 发布时给对应提交打日期标签（形如 `release-YYYYMMDD`），并在状态文档记录：提交、标签、二进制 sha256、部署时间、备份路径。
4. 结束前 `git status` 必须干净，本地 `HEAD` 与 `github`、`upstream` 远端同提交。

## 3. 部署边界（重要，已变更）

- **当前没有隔离测试环境。** 临时实例 `3040` 已删除；`3039`（`test.krisphyn.cc`）连的是**生产库 `newapi_paid`**。
  因此「上测试」不等于安全：它同样会写真实业务数据。
- 涉及写库、迁移、计费、权限、任务的改动，先在按需拉起的**独立 PostgreSQL 库**上验证，
  用完即删；不得把测试实例指到生产库。
- 默认只做本地构建与本地测试。**任何环境替换（含 3039）都要有明确指令**；生产替换等同重启服务，必须单独授权。
- 替换前必须：备份现有二进制、记录 sha256、更新后核对 `/api/status` 与启动日志、保留可回滚版本。

## 4. 本地构建

```bash
# 后端（在仓库根目录）
cd /home/harness/New-api
export PATH=/home/harness/.local/toolchains/go/bin:$PATH
GOWORK=off GOMAXPROCS=2 go build -p 2 -o /tmp/new-api .

# relaykit 改动必须单独验证
cd relaykit && GOWORK=off go build ./...

# 前端（bun 与 pnpm 都未全局安装，依赖已在 web/node_modules）
cd web && ./node_modules/.bin/tsgo -b && ./node_modules/.bin/rsbuild build
# node_modules 缺失时：npx --yes pnpm install --frozen-lockfile
```

前端改动还需 `pnpm run i18n:sync` 补齐七语言（`web/src/i18n/locales/{en,zh,zh-TW,fr,ru,ja,vi}.json`），
逐条核对新增文案在七种语言里都存在。

## 5. 仓库门禁（动手前必读）

- 根目录 `AGENTS.md`：通用编码、数据库三方言、JSON 包装、测试质量、前端复用等硬规则。
- 触及前端：`web/AGENTS.md`。
- 触及计费（文件清单见 `AGENTS.md` 的 Billing rules gate）：必须完整读 `.agents/rules/billing.md`，
  再按需读 `pkg/billingexpr/expr.md`。
- 数据库行为变更：SQLite / MySQL / PostgreSQL 三方实测，迁移要覆盖全新库、旧版升级、重复启动。
- 项目归属信息（new-api / QuantumNous 的品牌与版权）不得删除或替换。

## 6. 服务器现场速查

```bash
# 健康
curl -fsS --max-time 12 https://api.krisphyn.cc/api/status
curl -fsS --max-time 12 https://direct-api.krisphyn.cc/api/status
curl -fsS --max-time 12 https://test.krisphyn.cc/api/status

# 容器与端口
sudo docker ps --format '{{.Names}} {{.Ports}} {{.Status}}'
# 生产 new-paid-media-checkin-d9 -> 127.0.0.1:3037
# 测试 new-api-test-1.5.4        -> 127.0.0.1:3039（共用 newapi_paid）

# 运行版本核对
sudo docker exec new-paid-media-checkin-d9 sha256sum /new-api
```

- 回滚目录：`/data/new-api-deploy-backups/`。当前运行 `94d9cfb7…`（`20261128-clean/new-api`，`1ab17cb` 干净构建），
  上一版本回滚点为 `9283d1bd…`（`new-api-billing-retry-fix`）。
- 源码快进前的旧 HEAD 记录：`/data/new-api-deploy-backups/src-head-before-ff-20261128.txt`。
- 二进制在容器可写层，`docker rm`/重建容器即丢失，必须重新 `docker cp`；替换流程为
  `docker cp <新二进制> <容器>:/new-api` → `docker restart <容器>` → 等 `/api/status` 200 → 核对版本串与 sha256。

## 7. 凭证纪律

- 服务器与 GitCode：`/home/harness/.local/share/host-credentials/krisphyn.cc.json`（明文 600）；GitHub 凭证见 `/home/harness/.local/share/host-credentials/github-credentials`。
- 只在使用时读取，不写入仓库、脚本、日志、提交信息或聊天记录。
- Git 拉取用临时 `GIT_ASKPASS`，不把凭证写进 remote URL 或 `.git/config`。

## 8. 收尾检查清单

- [ ] `git status` 干净，`HEAD` 已同步 `github` 与 `upstream`（未推送 `origin`/Forgejo）
- [ ] 本轮发布的构建能对应到提交（或已记录例外原因）
- [ ] 三域名 `/api/status` 为 200，容器健康
- [ ] 备份与回滚路径已记录
- [ ] `CURRENT-STATE-20261128.md` 的「未闭环事项」已更新
