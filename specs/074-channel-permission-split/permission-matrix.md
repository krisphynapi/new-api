# 权限效果对照表（spec 074 后）

> 「各种权限 失去 / 拥有 下来的效果」—— 老板要的那张表。
> 规则：**superuser（root）永远全通过**；`user:<id>` 显式策略 > `role:<key>` 基线；显式 deny 优先。

## channel（渠道）

| 权限 | **没有它** | **有它** |
|---|---|---|
| `channel.read` | 渠道列表、详情、模型列表都看不到 | 能看（key / 上游地址按各自 view 权限打码） |
| `channel.operate` | 不能测速、刷余额、启停（单/批/标签）、修能力、检测上游更新、重置 Codex 用量 | 能 |
| `channel.write` | 不能改模型、分组、优先级、模型映射、状态码映射、标签、备注 | 能 |
| `channel.base_url_view` | 所有响应里**上游地址**显示 `••••` | 能看上游地址 |
| `channel.secret_view` | 所有响应里 **key** 显示 `••••`（只有 root 能二次验证后单独揭示） | 能看完整 key |
| `channel.create` | 不能新建渠道（按钮禁用 + 后端 403） | 能建 |
| `channel.delete` | 不能删单个 / 批量 / 已停用渠道 | 能删 |
| `channel.key_write` | 不能改 key、key_mode、多密钥的增删改；**看不到 key** | 能改；**顺带能看 key**（能改蕴含能看） |
| `channel.base_url_write` | 不能改上游地址；**看不到地址** | 能改；**顺带能看地址** |
| `channel.override_write` | 不能改参数覆盖 / 请求头覆盖 / OpenAI Organization / setting / settings / other / **渠道类型** | 能 |
| `channel.upstream_ops` | 不能从上游拉模型、刷新 Codex 凭证、Ollama 拉/删/查版本、复制渠道 | 能 |

## audit（审计日志 / 生产日志）

| 权限 | **没有它** | **有它** |
|---|---|---|
| `audit.read` | 只能看**自己**的审计（`GET /api/audit/self`） | 能看**全站**审计（root 自己的记录始终除外） |

## task_plugin（任务插件）

| 权限 | **没有它** | **有它** |
|---|---|---|
| `task_plugin.bind` | 建/改「任务插件」类型渠道时，插件列表不可见、不能绑定 | 能列插件、能绑定 |

## user（用户管理）

| 权限 | **没有它** | **有它** |
|---|---|---|
| `user.quota_write` | 不能加/减/覆盖**其他用户**的余额（改余额按钮禁用 + 接口 403） | 能加减覆盖余额 |

## 访问令牌（PAT）的 scope —— 与上表**一一对应**

| 资源 | 可选 scope |
|---|---|
| channel | `channel:read` `channel:operate` `channel:write` `channel:base_url_view` `channel:secret_view` `channel:create` `channel:delete` `channel:key_write` `channel:base_url_write` `channel:override_write` `channel:upstream_ops` |
| audit | `audit:read` |
| task_plugin | `task_plugin:bind` |
| user | `user:quota_write` |
| 其它（静态） | `profile:read/write`、`wallet:read/write`、`api_key:read/write/reveal`、`usage:read`、`log:read`、`model:read/write`、`option:read/write`、`ops:read/write`、`plugin:read/write`、`deployment:read/write`、`redemption:read/write`、`group:read/write`、`billing:read/write`、`ad:read/write`、`ad_admin:read/write`、`account_security:read/write`、**`user_stats:read`** |

★ **令牌只能被授予「创建者自己拥有」的权限**（`NormalizeAccessTokenScopes` 会拒），
所以给某个管理员发令牌时，他能勾的 scope 上限 = 他自己的权限。
