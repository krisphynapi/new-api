# 项目文档入口

| 文档 | 状态 | 用途 |
|---|---|---|
| [`CURRENT-STATE-20261128.md`](CURRENT-STATE-20261128.md) | **现行** | 现场事实：提交、端口、容器、数据库、运行哈希、备份、未闭环事项 |
| [`DEV-WORKFLOW.md`](DEV-WORKFLOW.md) | **现行** | 开发—构建—发布约定、门禁、收尾清单 |

主机 `23.156.153.69`，SSH 端口 `2222`。源码只在本机 `/home/harness/New-api` 一处，
服务器只保留部署产物；服务器 `/data/handover/` 下的说明为历史副本，以本仓库文档为准。

现场执行一律以 `CURRENT-STATE-20261128.md` + `DEV-WORKFLOW.md` + 实时只读核验为准。
