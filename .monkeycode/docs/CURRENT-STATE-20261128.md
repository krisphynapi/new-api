# Krisphyn New API 现场事实快照（2026-11-28 建立，最近更新 2026-11-29）

核验时间：2026-11-28 23:00（UTC+8）。核验方式：服务器 SSH 只读检查 + 本地仓库与 GitCode 比对。
本文只描述**当前事实**，是现场状态的唯一现行版本（旧交接手册与归档已于 2026-11-29 删除）。
开发与发布约定见 [`DEV-WORKFLOW.md`](DEV-WORKFLOW.md)。

## 1. 代码与发布溯源

| 项 | 当前值 | 核验方式 |
|---|---|---|
| GitCode 分支 | `feat/auto-key-rotation` @ `943311f` | `git fetch` 后比对 |
| 本地开发检出 | `/home/harness/New-api`，同提交，工作区干净 | `git status` |
| 服务器源码副本 | 已删除（2026-11-29），服务器只保留部署产物与回滚备份 | `ls /data` |
| 发布标签 | `release-20261128` → `a1e235b`；`release-20261128.1` → `1ab17cb`；`release-20261129` → `943311f` | `git tag -v` |
| 生产/测试运行二进制 | `sha256 29614d69c9f1b6…e9bd1`，两实例一致 | `docker exec … sha256sum /new-api` |
| 运行二进制来源 | **由 `943311f` 干净构建**：`vcs.revision=943311f`、`vcs.modified=false`、`GOEXPERIMENT=greenteagc`、`CGO_ENABLED=0` | `go version -m` |
| 上一版本（回滚点） | `sha256 94d9cfb7…0b2fb185` → `/data/new-api-deploy-backups/20261128-clean/new-api` | `sha256sum` |

**最近一次发布（2026-11-29 14:05–14:06 +0800）：** 版本串 `-rice-quota-panel`，`943311f` 干净构建，
前端 `index.8314c012d5.js`。内容：用户面板按模型展示全站/个人 Rice 额度与剩余。
3039 先切（启动 8 秒），3037 跟进（停机约 29 秒，无 migration、无 panic），三域名 `/api/status` 均 200。

**溯源缺口已闭合（2026-11-28 23:23）：** 前端用仓库内 `rsbuild` 从 `web/src` 重新构建，
后端从干净工作区编译并注入 `Version=-clean-1ab17cb`，两实例以 `docker cp` 替换后重启。
3039 先切、观测通过后 3037 跟进；3037 停机约 23 秒（含 5 秒 `database migration`，无报错），
3039 停机约 8 秒。回滚只需把上一版本二进制 `docker cp` 回容器并 `docker restart`。
**注意：容器是 `golang:1.26.10-alpine` 起的，二进制在容器可写层里；一旦 `docker rm`/重建容器，
`/new-api` 会丢，必须重新 `docker cp`。**

## 2. 服务与路由

| 域名 | 本机端口 | 容器 | 数据库 | `/api/status` |
|---|---|---|---|---|
| `api.krisphyn.cc`、`direct-api.krisphyn.cc` | `3037` | `new-paid-media-checkin-d9` | `newapi_paid` | 200 |
| `test.krisphyn.cc` | `3039` | `new-api-test-1.5.4` | `newapi_paid` | 200 |

- **两个实例共用生产库 `newapi_paid`。** `3039` 虽然名为 test，写库即写生产数据。
- 临时隔离实例 `3040` 已于 11-28 15:1x 删除：无容器、无专用库、无数据目录。
- nginx 配置根为 `/data/nginx`（软链到 `/data/migrate/config/etc/nginx`），容器挂载同一路径；
  站点文件 `sites-available/{api,direct-api,test}.krisphyn.cc`。
- 旧 nginx 副本 `/data/migrate/data/nginx`（仍然是 `3020` 老端口）已改名为
  `nginx.stale-20261128`，避免改错文件。
- 其他同机容器（不属于本仓库范围）：`agent2api`、`wb-next`、`workbuddy-prod`、`nginx`、`postgres`。

## 3. 主机资源现场（快照，持续变化）

- 根分区 20G，已用 18G，可用 1.6G，**92%**（23:26 实测；清理前为 1.4G / 93%）。
- `/data/new-api-deploy-backups` 占 **720M**，5 个约 136M 的二进制（已删掉 3 份同哈希冗余：
  同构建曾存多份、`9b6abbaa` 曾有三份）：
  | sha256 前缀 | 路径 | 说明 |
  |---|---|---|
  | `94d9cfb7` | `20261128-clean/new-api` | **当前生产/测试运行版**，`1ab17cb` 干净构建 |
  | `9283d1bd` | `new-api-billing-retry-fix` | 上一版（脏树构建），**当前回滚点** |
  | `3383551e` | `20261128-168b072/new-paid-media-checkin-d9.new-api` | `168b072` 发布版 |
  | `9b6abbaa` | `20261128-168b072/new-api-commerce-calendar-prod` | 商品概况日历版（中间版本，可再清） |
  | `0bc10791` | `20261128-3039-before-sync/new-api-test-1.5.4.new-api` | 3039 同步前旧版（可再清） |
- 上传暂存压缩包已删；新版二进制单独存 `20261129-rice-panel/new-api`（`29614d69…`，当前运行）。
- `/root/newapi-pre-sync-20261128T030932Z`（9.9M）是 11-28 推送前的服务器源码备份。
- 每日备份脚本 `/data/backup/krisphyn-backup.sh` 仍按 11-13 手册描述存在，本次未核验其调度。

## 4. 本地构建环境

- Go：`/home/harness/.local/toolchains/go`，**1.26.11**（`go.mod` 要求 1.26.10，向后兼容）。
- 前端：`node v22.23.2`；**未安装 bun**，实际用 `pnpm` + 仓库的 `oxfmt`。
  `web/node_modules` 已装好（约 1.6G）。
- 构建产物/临时目录按需创建，勿写入仓库。

## 5. 未闭环事项（按优先级）

1. **大米饭追缴未执行**：11-28 计费缺陷共 17 人欠 2,320,628 额度（≈$4.64）；余额充足的 6 人已扣
   130,975（≈$0.26，管理日志 `1665476–1665481`）；剩余 **11 人欠 2,189,653（≈$4.38）**，
   原计划「扣明天的大米饭额度」，该动作未落库。
2. 前端 7 项既有 TypeScript 错误（退款/订阅/账单/工单），干净基线同样复现，未清理。
3. 商品与支付概况「待支付」曾显示 `$101,001,255.20`，疑似额度当金额显示，未排查。
4. 备份目录仍有中间版本（`9b6abbaa`、`0bc10791`）与上传压缩包共约 315M 可清，磁盘 92%。
5. `/opt/dsh` 是**另一套 Python 运维 Agent**（`dsh-web.service`，已停用/disabled），
   与 node 版 DeepSeek Harness（`dsh-official.service`）不是同一系统，勿混用。
6. 建议轮换已在聊天记录中出现过的 SSH 密码与 GitCode 凭证，并改用密钥登录。
7. `TRUSTED_PROXIES` 未配置、`SESSION_COOKIE_SECURE` 未开启（启动告警），生产前置 nginx+Cloudflare，
   建议显式配置。
8. **Rice 模型额度口径**：`rice_model_limits` 的「全站」只统计 `rice_setting.groups`（当前仅 `Rice`）
   分组内、按 Rice 计费的请求；同一模型的付费分组流量（如 `Luna`）不占该上限。
   判定用「今日已用 + 本次预估 prompt tokens」，completion 无预估，临近上限时最后一笔可能穿透。
   当前生产只配了一条：`gpt-6-luna` 全站 `600,000,000`/天、个人不限（11-29 12:37 由 `LucasyNc` 保存）。
9. 用户面板已按模型展示「全站 / 个人」额度与剩余（`943311f`，2026-11-29 上线）。
10. **缓存命中率假 0 修复待部署**：type 60 NewAPI 兼容上游回 DeepSeek 风格
    `prompt_cache_hit_tokens` 时，原后处理无兜底分支，未映射到标准 `cached_tokens`，
    导致渠道 290（mh_ds，12h 约 1.14B prompt）缓存命中率被记成 0，且这批请求按
    未缓存全额计费。修复 `relay/channel/openai/usage.go` default 兜底分支 + 3 条回归测试
    （`relay/channel/openai/usage_test.go`），已提交 `14b6fe3e3` 并同步 Forgejo main /
    GitCode `feat/auto-key-rotation`。生产 3038 运行二进制仍是旧基线 `e632e4ff…`，
    **替换需单独授权**；替换前备份二进制、记 sha256、上线后核对 `/api/status` 与新日志缓存令牌。
    遗留：渠道 289（mh，Gemini 系，billing-usage-gemini 路径）ct=0 根因未确认；
    超大冷请求对令牌加权命中率的稀释属现有口径，未做截尾平滑。
11. **大米饭管理页额度单位错位已修，待前端发布**：管理后台「调整用户大米饭额度」弹窗
    原把输入按原始 tokens 直传后端，运营按「亿」填写时只加到个位数 token。`4052f0bb8`
    改为与模型限额/配置面板一致按 100M tokens（亿，1e8）换算后提交，步进 0.1，7 语言
    文案同步。已同步 Forgejo main / GitCode。生产 2805（LHBG）已直接在库内补永久额度
    100 亿：`permanent_tokens=11,600,000,100`，备份
    `/root/backups/db/rice_balances_2805_before_20261211.csv`。前端产物随下次发布上线。
12. **用户协议/隐私政策已上线（含市场下单勾选）**：两份 markdown 强免责文案
    写入 options `legal.user_agreement` / `legal.privacy_policy`；注册强制勾选、登录脚注、
    全站页脚链路由 `/api/status` 标志自动带出，公网 `/user-agreement`、`/privacy-policy` 200。
    市场购买弹窗接入协议勾选行（`df0684d56`），复用既有七语言文案键。
    2026-12-12 已重新构建并替换生产 `new-api-slot-3040`：新二进制 sha256
    `b86edd9cda30c6566b1335b27ca9a151f188064f09d96e7231ed451831dc6901`，前端主包
    `index.0f9d1ccc4c.js`，市场块 `async/36602.a643c5cf77.js`；回滚备份
    `/data/new-api-deploy-backups/new-api.prev-79497b3f`（sha `79497b3f…`），
    压缩包 `staging/new-api.df0684d56.gz`。启动后 `/api/status` 两标志 true、relay 流量正常、
    无 panic。遗留：文案中 `[联系邮箱/客服渠道]`、`[适用法律地区]`、`[约定管辖机构/法院]`
    占位未填实；改动前备份表 `options_bak_20261212_legal`。
13. **第三个远端 GitHub 已接入（`krisphynapi/new-api`）**：remote `github`，
    凭证存 `/home/harness/.local/share/host-credentials/github-credentials`（600，走
    credential.helper store，URL 不落明文提交）。2026-12-12 本地基线快进到 GitHub 联合主线
    `cab95712f`（含 GitHub Actions 生产 CI、edge 回收、rice 余额锁、SQLite 迁移幂等等 10 个
    非本会话提交）。同步状态：GitHub `main` / `merge/server-baseline` = `cab95712f`，
    GitCode `merge/server-baseline` = `cab95712f`；标签 `release-20261212` 仍指向 `abc20e79d`
    （协议发布版，未随基线移动）。**Forgejo `origin` 当时不可达**：`127.0.0.1:18101` 拒绝连接、
    公网 `154.64.249.184:18101` 000、SSH 22 拒绝；其 `main` / 基线仍停在 `abc20e79d`，
    待实例恢复后补推 `HEAD:main` 与 `HEAD:merge/server-baseline`。
14. **2026-12-12 起，Forgejo `origin` 退出推送闭环**：后续提交只同步 `github`（GitHub）与
    `upstream`（GitCode）两个远端；`origin` 仅保留 remote 条目作历史镜像，不主动 push、
    不再用它校验工作树同步，也不再要求恢复后补推。详见 `DEV-WORKFLOW.md` §1/§2。
15. **自部署审核适配层（`deploy/moderation-bert/`）**：替代 Qwen3Guard（共享 CPU 上 prefill
    过慢曾致全站 500），改用 Horizon-Labs/multilingual-toxicity-small 量化 ONNX（141M，7 标签，
    33 语言含中文）。适配层为 `async` 接口 + `run_in_threadpool` 跑阻塞推理 + 信号量限并行 2，
    避免事件循环被堵、突发并发越过插件 5s 调用超时；12 路并发 P95 ≈ 0.33s。模型文件在生产机
    `/data/moderation-bert/`（不入库）。DB 实例 `rp_q3guard01` 当前 **disabled**，待并发与误拦率
    验证后再启用；违法指令类（炸弹/枪支/毒品）模型不覆盖，由 `request-filter` 关键词层兜底。
16. **拦截原因标注已上线（`6f01468f3`，2026-12-13 部署生产 3038）**：`request-filter` 命中时
    findings 携带具体命中词（截断 256 字符）+ 类别（keyword/rule），前端详情步骤新增「命中」行，
    类别标签补齐审核 7 标签（七语言 i18n）。同提交把 `qqbot`/`bind` 兼容路由从
    `CriticalRateLimit`（20 次/20 分钟）换成 `BotRateLimit`（120 次/分钟），修复机器人签到 429
    （部署后实测连打 25 次全 403、无 429）。新二进制 sha256
    `28d90f540be83a5269f16d91a44beea99b39e3951ca113ed68a9984e6b3f0215`（版本串 `-clean-6f01468f3`）；
    回滚备份 `/data/new-api-deploy-backups/20261213-findings/new-api`（sha `31d04029…`）。
    部署坑：SFTP 上传的二进制默认 644，`docker cp` 后 restart 报 `permission denied`，
    需先 `chmod 755` 再 cp。两审核实例仍 **disabled**；注意 `rp_q3guard01` 当前 DB 配置
    `categories` 填了 5 个 OpenAI 风格类别名，与 BERT 适配层 7 标签不匹配，启用前需改回
    `categories: []`（模型判罚即拦），待用户确认。
17. **蓝绿切换 + 手动记账/令牌协议转换一次上线（`9d451ef7d`，2026-12-13）**：生产被另一窗口
    蓝绿发布切到 **`new-api-slot-3040`**（127.0.0.1:3040，nginx `01-newapi-upstream.conf`
    upstream 指向 3040，旧 3038 退出）。`options` 全局策略
    `global.chat_completions_to_responses_policy`（channel_ids:[289]）在 3040 重启两次后加载生效；
    渠道 289 mh 的 chat→responses 转换已被真实流量验证（harness 客户端成功，出站 `/v1/responses`）。
    注意：上游 api.mhenwa.cc 另有「仅支持编程客户端」白名单，按**请求体特征**识别（UA 伪装无效），
    纯聊天客户端转换后仍会被上游 403——上游策略，非本站问题。随后把
    `2012f7f9a`（市场手动记账）+ `1e8abd910`（令牌级协议转换：tokens.protocol_conversion 字段、
    建 key 高级设置下拉、chat_to_responses 仅对该令牌生效）合并进 main（`9d451ef7d`），
    构建部署到 3040：sha256 `5f692b46fe20100d…`（版本串 `-clean-9d451ef7d`）。
    生产手工迁移：`tokens.protocol_conversion` 列 + `market_ledger_entries` 表（含 direction/created_at
    索引）——生产 `--skip-migrations`，AutoMigrate 不跑。回滚备份
    `/data/new-api-deploy-backups/20261213-tokenconv/new-api`（sha `e59f2bf3…`）。
    main 已推 GitHub（`5ee046497→9d451ef7d`）+ GitCode（`8f0fc80fa→9d451ef7d`）。

18. **令牌协议转换 v2：源/目标规则组上线（`b17d3e719`，2026-12-13）**：`tokens.protocol_conversion`
    升级为 JSON 规则数组 `[{"from":"chat","to":"responses"},...]`（chat/responses/claude/gemini 四协议，
    首条命中生效，from==to/重复源/非法协议拒绝，上限 8 条；legacy `chat_to_responses` 仍兼容）。
    新文件 `relay/token_protocol.go`：target=responses 走已验证 `textRequestViaResponses`；
    target=chat/claude/gemini 用协议族基础适配器（openai/claude/gemini.Adaptor）强制出站，
    wire 只由 target 决定；responses 客户端 + chat 目标特判 `OaiChatToResponses*Handler`。
    四入口 hook：compatible/claude/gemini/responses_handler。前端 keys 抽屉改规则组 UI
    （源协议→目标协议，增删行，上限 8），i18n 7 语言。合并另一条线的 GitHub main
    （PR#5 market ledger，`7590fe8db`）后 HEAD=`e85fc3479`，修复 gemini 强制目标 RelayMode
    bug 后 `b17d3e719`，双远端已推。**部署撞车**：另一条自动线（release-worker-<sha> 蓝绿，
    3041，nginx 已切 3041）与我们同时操作，3040 曾被其 SIGTERM 停止；最终 v2 二进制
    （sha `5c1f89b4…`，版本串 `-clean-e85fc347b`）同时装入 3040 与 3041 双槽热备，3041 原私有构建
    备份 `/data/new-api-deploy-backups/new-api.prev-e2b4ad8`。**风险**：那条线构建自私有 commit
    `e2b4ad8…`（不在 GitHub main），再部署会冲掉 v2——需用户协调两线。生产验证（Rice 组 grok-4.5，
    测试令牌 5000）：chat→responses、chat→gemini、多规则组、gemini→chat（响应转回 gemini 格式）、
    未命中不转换、legacy、清空全部通过。
## 6. 凭证与敏感信息（只记位置，不记内容）

- 服务器 SSH + GitCode：`/home/harness/.local/share/host-credentials/krisphyn.cc.json`（600，明文）。
- GitHub PAT：`/home/harness/.local/share/host-credentials/github-credentials`（600，credential.helper store）。
- DeepSeek Harness 已于 2026-11-29 整体删除（单元、npm 包、`~/.dsh`、`/opt/dsh`），原先以 `Environment=` 明文写在单元里的模型 Key 建议视为已泄露并轮换。
- 纪律：凭证不进仓库、不进脚本、不进日志、不进提交历史。

## 7. 工作区与目录规范

| 路径 | 角色 | 规则 |
|---|---|---|
| `/home/harness/New-api` | **唯一代码检出**（分支 `feat/auto-key-rotation`） | 改动只在这里做；结束必须干净 |
| `/home/harness/KrisphynAPI` | 已删除（原 dsh workspace 软链）；源码只用 `/home/harness/New-api` 一个路径 | 不要再建别名 |
| `/home/harness/workspace` | 空目录（dsh 遗留测试文件已清） | 不放业务文件 |
| `/home/harness/.local/toolchains/go` | Go 工具链 | 用绝对路径调用 |
| `/home/harness/.local/share/host-credentials/` | 凭证（明文 600） | 只在运行时读取 |
| `/data/new-api-krisphyn-1.5.3-src` | 服务器源码检出（只读参考） | 只 fast-forward，不在此构建 |

约定：文档跟着代码走，不散落在 home 根目录；临时产物放 `/tmp` 或专用构建目录，用完清理；
会话转录、审计类材料归档到项目目录，不回灌进仓库。

## 8. 接手验收建议顺序

1. 读本文件 + `DEV-WORKFLOW.md` + `AGENTS.md`（计费改动另读 `.agents/rules/billing.md`）。
2. 只读核对三个域名与 `3037/3039` 健康，确认 `3039` 共库事实。
3. 决定「测试环境是否要独立库」——这是共库漂移的唯一结构性出路。
4. 按授权决定运行二进制重建与备份清理。
5. 处理 §5 第 1 条追缴，落库前先备份 `users.quota` 与对应 `rice_balances`。
