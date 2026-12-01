# spec 066 · 磁盘布局优化：把 `/` 上的东西迁到 `/data`

> 状态：**待老板批准**（本文件只列方案，未改动任何东西）

## 一、背景

`/`（`/dev/vda1`）只有 **29G**，`/data`（`/dev/vdb1`）有 **59G 但长期只用 6%**。
newapi 监控的是 `/`，所以 `/` 一满就报 `system disk overloaded`（2026-10-13 已发生过一次 96.8%）。
**根治 = 把 `/` 上的大宗数据搬到 `/data`。**

## 二、实测：`/` 上的占用分布（17G）

| 目录 | 大小 | 性质 | 能迁？ |
|---|---|---|---|
| `/var/lib/containerd` | **4.0G** | containerd 镜像层（`data-root` 管不到它） | ✅ **最大收益** |
| `/usr` | 3.9G | 系统包 | ❌ 不能动 |
| `/root/go` | 1.3G | Go 模块缓存（GOPATH） | ✅ 零风险 |
| `/root/go-pkg` | 981M | Go 模块缓存 | ✅ 零风险 |
| `/projects` | 684M | 源码仓库（**含 postgres 的 `pgdata` 196M**） | ✅ symlink |
| `/opt` | 681M | 服务本体（deeperseeker/dsportal/wb2api/cline-proxy…） | ✅ symlink |
| `/var/log` | 169M | 日志 | 部分可清 |
| `/var/lib/snapd` + `/var/lib/apt` | 805M | snap/apt 缓存 | 🔄 可清 |

**已确认在 `/data`（无需迁）**：docker 的 `data-root=/data/docker`（rootfs 2.6G 也在 vdb1）、
所有容器的业务数据（`/data/new-api-data`、`/data/zcode-*`、`/data/workbuddy-next`、
`/data/monkeycode`、`/data/uptime-kuma`、`/data/agent2api`、`/data/sensenova`…）。

## 三、迁移方案（按「收益/风险」排序）

### 批次 1 · 零停机、零风险（推荐立刻做，收益 ~2.3G）

| 项 | 做法 | 收益 |
|---|---|---|
| `/root/go` | `mv` 到 `/data/go` + **原位置留 symlink** | 1.3G |
| `/root/go-pkg` | `mv` 到 `/data/go-pkg` + symlink | 981M |

**为什么用 symlink**：所有引用路径（`GOPATH=/root/go`、脚本里的 `/root/go-pkg/...`）**一个字都不用改**，
零配置变更、可原地回滚。代价：下次 `go build` 若缓存不全会自动重新下载（可先 rsync 保内容）。

### 批次 2 · 需停机约 3 分钟（收益 ~4.0G，需老板批准）

| 项 | 做法 | 收益 |
|---|---|---|
| `/var/lib/containerd` | `/etc/containerd/config.toml` 取消注释并设为 `root = "/data/containerd"`、`state = "/run/containerd"` → `systemctl stop containerd` → `rsync -aHAX` → 起 | **4.0G** |

**停机影响**：`containerd` 是 docker 的底层运行时，停它 = **所有容器短时停止**（约 3 分钟）。
**回滚**：把 `config.toml` 改回默认（注释掉 root/state）→ 起 containerd（旧数据还在 `/var/lib/containerd`）。

### 批次 3 · 需停机约 1 分钟（收益仅 196M，但**意义大**）

| 项 | 做法 | 收益 |
|---|---|---|
| `/projects/new-official/pgdata` | postgres 数据目录 → `/data/pgdata` + 改容器挂载 | 196M |

**收益虽小但必须做**：这是**数据库**，业务数据会持续增长；
放在 29G 的小盘上等于给未来埋雷。

### 批次 4 · 只清不迁（零风险，收益 ~600M）

```
apt clean                      # /var/cache/apt  136M
rm -rf /var/lib/apt/lists/*    # 再 apt update 会重建  319M
snap 旧版本（如有 disabled）    # /var/lib/snapd/snaps  298M
```

> `/data/cache` 里还有 1.8G（`bun` 缓存 1.5G + `20261006` 的旧备份 400M）—— 
> 那是 **`/data` 上的**，清它不腾 `/`，但顺手可清（列出来供参考）。

## 四、预期效果

| 阶段 | `/` 已用 | 使用率 |
|---|---|---|
| 现在 | 17G / 29G | 59% |
| 批次 1（Go 缓存） | ~14.7G | ~51% |
| + 批次 2（containerd） | **~10.7G** | **~37%** ✅ |
| + 批次 3/4 | ~10G | ~35% |

配合已上线的 `krisphyn-docker-gc.timer`（每 6 小时自动清理），
`/` 基本不会再被撑满。

## 五、任务拆分

- T1 批次 1：Go 缓存 symlink 迁移（零停机）
- T2 批次 4：apt/snap 缓存清理
- T3 批次 2：containerd root 迁移（**需批准停机 ~3min**）
- T4 批次 3：postgres pgdata 迁移（**需批准停机 ~1min**）
- T5 验证：所有容器 + 服务探活、`docker system df`、`go build` 可用性
- T6 归档：更新记忆与运维文档
