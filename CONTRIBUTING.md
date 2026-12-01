# 贡献与开发规范（CONTRIBUTING）

本文件是内部 fork 的开发入口；**硬性编码与门禁规则以仓库内既有规范为准**，提交改动前必须按下表阅读对应文件。

## 1. 动手前必读

| 改动范围 | 必读规范 |
|---|---|
| 通用后端 / 架构 / 数据库 / 计费门禁清单 | [`AGENTS.md`](AGENTS.md) |
| 前端（React / TS / 组件 / 样式 / i18n） | [`web/AGENTS.md`](web/AGENTS.md) |
| 计费、配额、价格、结算相关 | [`.agents/rules/billing.md`](.agents/rules/billing.md)，再按需读 `pkg/billingexpr/expr.md` |
| JavaScript 任务插件 | `docs/plugin-api/v1.md` 与插件目录契约 |
| Issue / PR 模板 | [`.agents/github/ISSUE.md`](.agents/github/ISSUE.md)、[`.agents/github/PR.md`](.agents/github/PR.md) |

## 2. 分支模型

- `main`：基线主线，受保护，只接受通过自检的合并。
- 特性分支：`feat/<scope>`，例如 `feat/rice-quota`；修复分支：`fix/<scope>`，例如 `fix/billing-retry-group`。
- 分支从 `main` 切出，完成后合回 `main`；不直接在 `main` 上提交工作改动。
- 远端布局见 [`BASELINE.md`](BASELINE.md)：`origin` 为 Forgejo 基线镜像，`upstream` 为 GitCode 完整历史真源。

## 3. 提交信息

沿用 Conventional Commits 风格：

```
<type>(<scope>): <英文摘要>
```

- `type`：`feat` / `fix` / `docs` / `refactor` / `test` / `chore` / `perf` / `i18n`。
- `scope` 可选，指向模块或领域（如 `billing`、`rice`、`web`、`relaykit`）。
- 摘要一行说清做了什么；正文补充动机、影响面与实际跑过的验证命令。
- 提交信息、代码与脚本中不得包含任何凭证、密码、token、连接串。

## 4. 本地构建与自检

```bash
# 后端
GOWORK=off GOMAXPROCS=2 go build -p 2 -o /tmp/new-api .

# relaykit 必须独立构建通过
cd relaykit && GOWORK=off go build ./...

# 前端
cd web && ./node_modules/.bin/tsgo -b && ./node_modules/.bin/rsbuild build
# 前端改动还需补齐七语言：bun run i18n:sync（en / zh / zh-TW / fr / ru / ja / vi）
```

提交前至少确认：

- 修改过的 Go 文件已 `gofmt`，无未用导入；
- 受影响的后端测试通过；数据库行为变更已在 SQLite / MySQL / PostgreSQL 三方言实测；
- `relaykit/` 改动独立构建通过；
- 前端类型检查与构建通过，新增文案七语言齐全；
- `git status` 干净，本地 HEAD 与远端 `main` 一致。

## 5. 不可越过的红线

- 数据库代码必须同时支持 SQLite、MySQL ≥ 5.7.8、PostgreSQL ≥ 9.6，禁止方言专用写法不带回退。
- 业务 JSON 一律走 `common/json.go` 包装函数；`relaykit/` 内走 `kitutil.*`，不反向依赖宿主模块。
- 认证相关改动必须对照 OWASP ASVS 与 Cheat Sheet 落地服务端控制，前端校验不能替代服务端强制。
- 项目归属信息（new-api / QuantumNous 品牌与版权标识）不得删除或替换。
- 生产环境替换二进制、写库迁移、计费与权限改动，必须有明确授权；替换前备份二进制、记录 sha256，替换后核对 `/api/status` 与启动日志，并保留可回滚版本。

## 6. 发布与标签

- 每次发布给对应提交打日期标签：`release-YYYYMMDD`（小版本用 `release-YYYYMMDD.N`）。
- 发布记录写入 `.monkeycode/docs/CURRENT-STATE-*.md`：提交、标签、二进制 sha256、部署时间、回滚备份路径。
- 禁止从脏树编译上线；运行中的二进制必须能在提交历史里定位到干净构建点。

## 7. 凭证纪律

- 服务器、GitCode、数据库等凭证只存在本机受控凭证文件中（权限 600），不写进仓库、remote URL、脚本、日志、提交信息或聊天记录。
- Git 拉取走临时 `GIT_ASKPASS`，不把凭证持久化进 `.git/config`。

## 8. AI 辅助声明

提交者若不是仓库历史核心开发者，PR / 变更说明中须明确标注代码为 AI 生成或 AI 辅助完成；验证部分只填写实际执行并观察到结果的命令与输出，不写「应该通过」式结论。
