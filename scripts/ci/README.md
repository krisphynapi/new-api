# New API 生产发布

生产发布协调器位于 `38.244.15.18`，配置为 `standalone`。该机承担生产流量并运行唯一的后台 worker。`154.12.50.60` 和 `38.97.254.1` 保留 PostgreSQL、Redis 和用户文件副本，旧 IP 上的 API HTTPS 代理处理 DNS 缓存流量。GitHub Actions 的 `production` 环境指向该协调器。备机接管时按下文单独验证备机镜像和数据连接。

日常发布完全在 GitHub Actions 云端完成，不依赖本地电脑或本地签名密钥。PR 只运行 `CI` 检查。合并后在 GitHub `main` 手动运行 `New API production build`，不需要填写输入参数。该工作流先通过受限 SSH 读取当前生产 revision，再运行 Go、前端和数据库迁移检查，成功后将 `linux/amd64` 镜像发布到私有 `ghcr.io/krisphynapi/new-api`，并上传 `production-build-<attempt>` 凭证。构建成功后，`New API production release` 由 `workflow_run` 自动触发，在 GitHub Actions 内使用 `NEW_API_RELEASE_SIGNING_KEY` 生成 SSH 签名 `prod-*` 标签，再通过受限 SSH 校验签名、CI 凭证和镜像，执行迁移、蓝绿切换、worker 切换和 SSE 冒烟。失败自动回滚。Docker 的 containerd 镜像存储使用清单摘要作为本地 ID，发布门通过清单校验签名绑定的配置摘要。

## 启用前

- 生产节点准备 OpenResty 的本机路由文件，确保此文件只有一个受管的 `server 127.0.0.1:<port>;`。OpenResty 必须能在本机回环地址以公网域名完成 HTTPS 握手。预留当前、上一版和候选的端口及两槽并行运行的内存，避开独立测试服务和未受管的引导容器端口。
- 单生产节点使用本机 OpenResty 容器作为 `proxy`，`legacy` 指向首次接入的引导容器，`data` 使用 `/data/new-api-data`，`networks` 使用应用与数据库共享的 Docker 网络。引导容器必须允许停止后保留，供首次回滚使用。
- 双节点模式需要额外配置扩展节点。扩展节点使用 `/opt/1panel/www/conf.d/api.krisphyn.cc.conf` 中的 `newapi_app` upstream，`proxy` 为本机 OpenResty 容器名，`legacy` 为 `new-api-edge`，数据库连接网络沿用引导容器的网络。扩展旧槽须为 `slave`。
- 确认生产节点（双节点时包括扩展节点）的 PostgreSQL、Redis、会话签名及加密配置指向同一部署。`node_name` 在双节点时使用不同值，发布门会在其后追加槽位端口。
- 首次发布允许生产旧槽暂时担任唯一的 master。测试站 `new-api-test-mode` 当前与生产共用 PostgreSQL、Redis、Docker 网络和 `/data/new-api-data`，测试操作按生产影响处理。发布门会拦截同库的额外本机 master；需要隔离测试时，先迁移到独立数据库、Redis、网络和数据目录。
- 应用的 `--migrate-only` 覆盖主库、日志库以及 Rice、QQ 绑定和渠道健康表。受管 Web 槽使用 `NODE_TYPE=slave --skip-migrations`，唯一的后台 worker 使用 `NODE_TYPE=master --skip-migrations --worker-only`。出包前在独立 SQLite、MySQL 和 PostgreSQL 验证空库与升级路径，迁移两次后验证旧 Web 和 Worker。回滚仅切回应用容器，生产数据库不还原；若旧应用无法继续读写，拆分迁移，先加兼容结构，再等旧版退出回滚窗口后清理。
- Rice 按上海自然日，在主库事务中检查个人余额、全站和模型限额。模型计数首次从当日消费日志初始化，之后包含在途预扣；失败和跨组重试释放原预扣。实际输出高于估计时会补记用量，无法保证最终消耗不越过上限。首次从旧版本切换或回滚后再次升级时，旧节点不维护模型计数，须待旧请求排空并核对当日用量；优先在低流量窗口切换。
- 如果启用密码加密，迁移与 Web 使用相同的 `PASSWORD_LOGIN_ENCRYPTION_ENABLED`。共享密钥由迁移阶段生成，跳过迁移的节点缺少密钥时拒绝启动。旧令牌截止时间缺失或错误时，Web 拒绝旧令牌。
- 在生产节点安装新版 `ssh-entry` 和 `release-gate.py`。发布门路径为 `/usr/local/libexec/new-api-release`。启用 `new-api-release-maintain.timer`。双节点模式时扩展节点也安装同样的维护定时器。
- 生产节点的配置、状态目录、签名者清单和探针配置由 root 管理，状态目录独立于容器数据目录。扩展节点新建配置时，`state` 可使用 `/var/lib/new-api-release`，`route` 指向上述 upstream 文件，`proxy_binary` 使用 `openresty`，`networks` 为 `["bridge"]`。核对本机容器与监听端口后，可将扩展的 `slot_ports` 设为 `[3040, 3041, 3043]`，并在本机 HTTPS 路由可用后设置 `public_routes_ready`。
- 在 GitHub `production` 环境中，设置 `NEW_API_CI_SSH_KEY`、`NEW_API_RELEASE_SIGNING_KEY` 两个 secret，以及 `NEW_API_CI_SSH_HOST`、`NEW_API_CI_SSH_KNOWN_HOSTS` variables。`NEW_API_CI_SSH_HOST` 指向当前生产发布协调器。环境仅允许 `main` 和 `prod-*`。协调器给 `new-api-github` 配置独立 SSH 公钥和 `restrict,command="/usr/local/libexec/new-api-ci-ssh github"`，其账户只需通过 `sudo -n` 调用固定的 release gate。该入口允许生产预检、拉取已签名镜像和签名发布。`NEW_API_RELEASE_SIGNING_KEY` 对应的公钥写入 `/etc/new-api-release/allowed-signers`，正常发布不需要本地签名密钥。
- 协调器配置 `github_release_image` 为 `ghcr.io/krisphynapi/new-api`，并配置 `github_ci_repository` 为 `krisphynapi/new-api`，启用服务器端 CI 凭证检查。GHCR 包须对仓库的 Actions 提供读写访问。发布作业使用当次 `GITHUB_TOKEN` 读取 Actions 构建凭证和私有镜像，协调器的临时 Docker 登录配置在拉取后清理。云端签名私钥只存放在 `production` 环境 secret 中。
- 仅在双节点模式需要生产协调器的扩展节点访问凭据和预先确认的主机密钥。扩展节点只允许该凭据调用 `restrict,command="/path/to/ssh-entry edge"`。

在 `/etc/new-api-release/config.json` 配置中加上以下字段。`legacy` 保留为发现未受管引导容器的备用名称，发版后以受管槽的活动容器作为配置来源。

| 字段 | 单生产节点 | 双节点协调器 | 扩展节点 |
| --- | --- | --- | --- |
| `release_role` | `standalone` | `primary` | `edge` |
| `node_type` | `slave` | `slave` | `slave` |
| `node_name` | `new-api-prod` | `new-api-prod` | `new-api-edge` |
| `smoke_file` | 本机 root 专用 JSON 文件 | 本机 root 专用 JSON 文件 | 本机 root 专用 JSON 文件 |
| `worker_port` | `3042`，专用的回环健康端口 | `3042`，专用的回环健康端口 | 省略 |
| `worker_memory_limit` | 按生产可用内存配置 | 按生产可用内存配置 | 省略 |
| `worker_gomemlimit` | 可选，例如 `1200MiB` | 可选，例如 `1200MiB` | 省略 |
| `edge_ssh` | 省略 | 对象，包含 `host`、`user`、`identity`、`known_hosts` | 省略 |

`smoke_file` 使用 `0600`，包含专用 `token` 和 `request`，后者是 `/v1/chat/completions` 的小型 JSON 请求，`stream` 设为 `true`。为生产节点可访问的低成本测试模型。发布门固定走本机 HTTPS 路由，要求收到有效的 SSE 完成结果。

## 发布和恢复

1. PR 通过 `CI` 检查并合并到 `main`。
2. 在 GitHub Actions 的 `main` 上手动运行 `New API production build`，不需要填写输入。它通过受限 SSH 读取当前生产 revision，运行 Go、前端和数据库迁移契约检查，构建并发布镜像，上传包含 `revision`、`manifest_digest`、`image_id` 和 `previous_revision` 的 `production-build-<attempt>` artifact。
3. 构建成功后，`New API production release` 自动通过 `workflow_run` 启动。它下载构建凭证，在 runner 内生成云签名 `prod-*` 标签，消息为 `deploy sha256:<image_id>`，经受限 SSH 执行 `cluster-fetch` 和 `cluster-release`。发布门验证标签签名、CI 构建凭证、活动 revision、镜像配置摘要和平台，在镜像分发前后检查空闲槽，执行 `--migrate-only`，切换本机槽、启动同镜像的专用 worker 并运行 SSE 冒烟。失败时恢复旧槽和旧 worker。
4. 发布成功后，步骤摘要和日志中会显示 `release_tag_id=<tag object id>`。紧急回滚在 GitHub 手动运行 `New API production release`，填写该 `release_tag_id`，云端会签名 `rollback <release_tag_id>` 并恢复上一版。留空运行只检查生产发布门状态，不切换流量。
5. 旧槽由 `new-api-release-maintain.timer` 等 OpenResty 旧 worker 退出后回收。发布中断或 SSH 返回不确定时，重跑同一个发布工作流完成恢复。需要重新部署同一镜像时，重新运行 `New API production build` 生成新的云端签名标签。

数据库备份用于数据事故。恢复演练在隔离数据库执行，记录备份时间、恢复耗时、关键表、索引和约束；生产恢复另行决定。

同一提交重新构建时，重新运行整个构建工作流，确保生成的构建凭证和云端签名标签属于本次运行。

## 备机检查和接管

- 在主库查询 `pg_stat_replication` 和 `pg_replication_slots`。复制槽 `newapi_old1` 和 `newapi_old2` 分别对应 `154.12.50.60` 和 `38.97.254.1`。核对两条连接的 `state=streaming`、`replay_lsn` 和 `pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)`。在备机的 `newapi-pg-standby` 容器核对 `pg_is_in_recovery()`、`pg_stat_wal_receiver` 和 Docker 健康状态。检查主库 `/data` 和两台备机磁盘余量。槽失效时，使用 PostgreSQL 16.15 的 `pg_basebackup` 重建物理副本并通过 `pg_verifybackup` 后再启动。
- 旧主的 Redis 容器为 `newapi-redis`，原扩展机为 `newapi-redis-standby`。两台都应报告 `role:slave`、`master_host:10.188.0.1`、`master_link_status:up` 和 `master_sync_in_progress:0`。核对 Redis 主节点的复制偏移和两条已连接的副本。
- 主机 `newapi-prod16-file-mirror.timer` 将 avatars、image-tasks、market-files 和 vendor-icons 镜像到两台备机的 `/opt/newapi-ha/files`。查看对应 service 的日志并检查最近同步时间。备机接管时使用本机文件副本。原扩展机遗留的 NFS 和 TLS 同步配置属于旧拓扑。
- 整机故障时，先隔离现主的 Web、worker、PostgreSQL 和 Redis 写入。SSH 或健康探针超时本身无法证明已停写。比较两台备机的回放 LSN，选回放位置最新的一台，核对 Redis 偏移与文件同步时间。备用链路断开时，异步复制可能落后。
- 在选定备机提升 PostgreSQL 和 Redis。使用生产当前经签名验证的镜像，将 Web 槽和唯一 worker 指向该机已提升的 PostgreSQL、Redis 和本地镜像文件，检查容器重启策略。切换本机 OpenResty 指向该 Web 槽，直连验证两个域名的 HTTPS、`/api/status` 和真实 SSE，随后在当前权威 DNS 服务将根域名和 `www`、`api`、`test` 的 A 记录切至新主。Cloudflare 接管权威解析后，在 Cloudflare 保持这些记录为 DNS only，更新检测程序的 `EXPECTED_IPV4` 并复测。更新 GitHub 的生产 SSH 主机、主机公钥、部署密钥，确认云端发布预检。
- 恢复的原主机以备机身份重新加入。确认旧数据库时间线已隔离，使用新主的物理副本重建。旧 `newapi-dns.timer` 保持停用。

## Cloudflare DNS 检测

独立监测机使用 [cloudflare-dns-check.py](cloudflare-dns-check.py) 检查 Cloudflare 区域、当前主机的四条 DNS-only A 记录、公网 HTTPS 跳转和 API 状态。启用前核对注册商 NS 委派、Cloudflare 区域的 Active 状态及旧区仍在使用的记录。检测失败由 systemd 记录，生产 DNS 切换按上面的备机接管流程手工执行。

- 创建仅限 `krisphyn.cc` 的 Cloudflare API Token，授予 `Zone Read` 和 `DNS Read`。将 Token 存入监测机的 `/etc/new-api-dns-check/cloudflare-token`，属主为 root，权限为 `0600`。
- 在 `/etc/new-api-dns-check/monitor.conf` 设置 `EXPECTED_IPV4=38.244.15.18`。把检测脚本安装到 `/opt/new-api-dns-check/`，把 `new-api-dns-check.service` 与 `new-api-dns-check.timer` 安装到 `/etc/systemd/system/`。
- 运行 `systemctl daemon-reload` 和 `systemctl start new-api-dns-check.service`，用 `journalctl -u new-api-dns-check.service` 核对结果，通过后启用 `new-api-dns-check.timer`。

## 按请求定位生产故障

浏览器为 API 和 SSE 请求生成随机的 `X-Client-Request-Id`。应用会在访问日志和请求日志写入该 ID、应用节点摘要与 ISO 8601 时间戳，响应头同时返回 `X-Oneapi-Request-Id`、`X-Client-Request-Id` 和 `X-New-Api-Node`。节点摘要根据 `NODE_TRACE_NAME` 计算，不公开服务器主机名；受管发布槽使用稳定的节点名，使切槽前后仍可识别同一节点。跨域 API 已将这些响应头加入允许读取列表。

OpenResty access log 应记录客户端请求头、`$time_iso8601`、`$status`、`$upstream_status`、`$request_time`、`$upstream_response_time` 和 `$upstream_addr`。路径仅记 `$uri`，避免记录查询凭据。例如 `log_format newapi_trace escape=json '{"time":"$time_iso8601","client_request_id":"$http_x_client_request_id","request_id":"$upstream_http_x_oneapi_request_id","app_node":"$upstream_http_x_new_api_node","status":"$status","upstream_status":"$upstream_status","request_time":"$request_time","upstream_response_time":"$upstream_response_time","upstream_addr":"$upstream_addr","path":"$uri"}';`。每台代理的日志文件位置标识代理节点，`app_node` 标识实际处理请求的应用节点。

按 `client_request_id` 或 `X-Oneapi-Request-Id` 查找 `/data/logs` 内的选路、上游错误、重试、流结束原因和访问记录。SSE 已发送 200 后仍可能中断，结合流结束日志中的 `client_gone`、应用访问日志的 `request_context=context canceled`、代理的 499/502/504 和同一时间段的容器重启、OOM 事件定位。请求上下文取消本身不能证明是哪一端先断开。单条 SSE 连接不会随 DNS 更新迁移到另一台节点，重新建立连接才可能换节点。

没有响应头时，可用客户端请求 ID 查代理日志；若代理也没有记录，检查客户端 DNS、连接和 TLS 阶段及所连地址。浏览器跨域失败需单独查 OPTIONS。DNS 摘除只影响后续解析，递归缓存、客户端缓存和已建立的连接仍可能指向原节点。
