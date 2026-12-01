# 当前服务器架构入口

现行事实（域名、端口、容器、数据库、运行版本、备份、存储布局）以
[`.monkeycode/docs/CURRENT-STATE-20261128.md`](.monkeycode/docs/CURRENT-STATE-20261128.md) 为准；
开发与发布流程见 [`.monkeycode/docs/DEV-WORKFLOW.md`](.monkeycode/docs/DEV-WORKFLOW.md)。

本机 `/home/harness/New-api` 是唯一源码检出；服务器只保留部署产物（运行二进制与回滚备份），
不再保存源码副本，避免两边提交漂移。
