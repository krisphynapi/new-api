# Krisphyn New API 交接入口

**只有两份文档，先读它们：**

| 文档 | 作用 |
|---|---|
| [`.monkeycode/docs/CURRENT-STATE-20261128.md`](.monkeycode/docs/CURRENT-STATE-20261128.md) | 现场事实：提交、端口、容器、数据库、运行二进制哈希、备份、未闭环事项 |
| [`.monkeycode/docs/DEV-WORKFLOW.md`](.monkeycode/docs/DEV-WORKFLOW.md) | 开发—构建—发布约定、门禁、收尾清单 |

## 当前一句话状态（2026-11-29 核验）

- 代码：GitCode `feat/auto-key-rotation` @ `b0b93d5`，发布提交 `943311f`、标签 `release-20261129`；**源码只有一处——本仓库本地检出 `/home/harness/New-api`**，服务器上不再保留源码副本。
- 运行：`api.krisphyn.cc` / `direct-api.krisphyn.cc` → `3037`（`new-paid-media-checkin-d9`）；`test.krisphyn.cc` → `3039`（`new-api-test-1.5.4`）。两实例共用生产库 `newapi_paid`，同一二进制 `29614d69…`（版本串 `-rice-quota-panel`）。
- 现场变更以 `CURRENT-STATE-20261128.md` + `DEV-WORKFLOW.md` + 实时只读核验为准。
