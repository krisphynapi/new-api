# spec 064 · 管理员权限细化：禁止改余额 + 渠道 API 地址/密钥单独可控

## 一、老板需求

> 「我希望**管理员不能够修改用户的余额**」
> 「不可见 API 地址（渠道页面那里）**我也需要这个权限**」→ 追问后明确：**base_url 和 key 都要**
> 「我是 root 权限…在编辑用户、提升他们身份的时候，我可以管理并给他们赋予权限」
> 「这一点需要**后端加前端来改**…他是怎么验权的，我们也可以把它利用上」

## 二、审计结论（先回答"有没有发生过"）

**结论：没有任何 role=10 的管理员改过余额；9 条余额修改全部由 root（LucasyNc, ID=1）执行。**

| # | 时间 | 操作人 | 目标用户 | 变化 |
|---|---|---|---|---|
| 276 | 2026-10-08 13:04:33 | LucasyNc (root) | 自己 (1) | 100238001 → 44444444000000 |
| 277 | 2026-10-08 13:04:41 | LucasyNc (root) | 自己 (1) | 44444444000000 → 444444444000000 |
| 295 | 2026-10-08 13:19:42 | LucasyNc (root) | wuhunyeben (40) | +5,000,000 |
| 648 | 2026-10-09 12:03:25 | LucasyNc (root) | 1972733343@qq.com (52) | +10,000,000 |
| 727 | 2026-10-09 13:31:55 | LucasyNc (root) | 2173151712@qq.com (72) | +2,500,000 |
| 943 | 2026-10-10 05:15:17 | LucasyNc (root) | huangyuya (92) | +2,500,000 |
| 1553 | 2026-10-11 05:05:45 | LucasyNc (root) | Tsinho (89) | +1,000,000 |
| 3605 | 2026-10-12 16:06:15 | LucasyNc (root) | aa8668 (62) | 49999946979 → -500000 |
| 3607 | 2026-10-12 16:06:35 | LucasyNc (root) | aa8668 (62) | -500000 → 1389000 |

数据源：`audit_logs`（`user.quota_add` / `user.quota_override`）+ `logs`（type=1 流水）互证。

**但代码确实允许**：`model/user_quota_adjustment.go` 只有等级判断 ——

```go
if operatorRole != common.RoleRootUser && operatorRole <= user.Role {
    return ErrUserQuotaPermission
}
```

即任何 role=10 管理员都能改「等级不高于自己」的用户的余额，没有权限点拦。本次堵上。

## 三、现状：权限引擎（已摸清，直接复用）

```
service/authz/
  registry.go              权限点注册表（RegisterResource / Catalog / AllPermissions）
  resources_channel.go     channel → read / operate / write / sensitive_write / secret_view
  resources_audit.go       audit   → read
  resources_task_plugin.go task_plugin → bind
  resolver.Can(userID, role, permission)
    ① superuser 角色 → 直接 allow（root 永远通过）
    ② user:<id> 显式策略 → deny 优先
    ③ role:<key> 基线 → allow 即通过
```

路由级声明式验权（渠道页就是这套）：

```go
{method: POST, path: "/", permission: authz.ChannelSensitiveWrite, handler: AddChannel}
```

前端权限矩阵 `PermissionMatrix` 由后端 `authz.Catalog()` 驱动
→ **后端新增资源，前端矩阵自动出现新勾选项**（源文件注释明确写了不重复定义）。

**★ 找到的真实漏洞**：`GET /api/channel/:id` 直接返回完整 `model.Channel`
（**含明文 key**）。前端早就按 `sensitive_write` 隐藏了输入框，但**接口照旧返回明文** ——
前端隐藏只是观感，直接 curl 就能把渠道密钥拿走。

## 四、改动

### 新增权限点（DefaultRoles 一律留空 = 默认只有 root）

| 资源 | 动作 | 含义 |
|---|---|---|
| `user`（新） | `quota_write` | 调整用户余额（加/减/覆盖） |
| `channel` | `base_url_view`（新） | 看渠道上游 **API 地址**明文 |
| `channel` | `secret_view`（转正） | 看渠道**密钥**明文（原为 "Reserved"） |

### 后端

- `service/authz/resources_user.go`（新增）+ `resources_channel.go`（加 action）
- `controller/user_quota.go`：`manageUserQuota` 开头 `authz.Can(UserQuotaWrite)`，
  失败落审计 `failure_reason=permission_denied`
- `controller/channel.go`：
  - `maskChannelSecrets(c, ch)` —— 按权限对 `key` / `base_url` 打码为 `••••`
  - 挂在 `GetAllChannels` / `SearchChannels` / `GetChannel` 三处返回前
  - ★ 打码规则**两个开关完全独立**：
    `base_url 明文 ← channel.base_url_view`、`key 明文 ← channel.secret_view`
  - 持有 `channel.sensitive_write` 视为**包含**查看权
    （否则他的编辑表单只有占位符，保存就把渠道配置写坏了）
  - `UpdateChannel` 增加「占位符视为未修改」防御，防止 `••••` 被写进库

### 前端

- `admin-permissions.ts` 补 `USER` / `QUOTA_WRITE` / `BASE_URL_VIEW` 常量
- 用户编辑抽屉的「Adjust Quota」按钮：无 `user.quota_write` 时禁用 + 提示
- `zh.json` 补 5 条中文文案（权限矩阵 label + 按钮提示）

## 五、验证（全部实测通过）

**service/authz 单测**（新增 `spec064_permissions_test.go`）
- 新权限点已注册；`user` 资源只暴露 `quota_write` 一个动作
- ★ admin 基线**不含** `quota_write` / `secret_view` / `base_url_view`
- 既有快照测试 `TestSetUserPermissionsStoresOnlyOverrides` 同步新增资源

**controller 端到端 3/3 PASS**（`spec064_channel_mask_test.go`，sqlite + 真实 enforcer）

```
admin 无权限                → key 打码 + base_url 打码
只给 channel.secret_view    → key 明文 + base_url 仍打码   ← 独立可控的直接证据
只给 channel.base_url_view  → base_url 明文 + key 仍打码   ← 反向证明
两个都给                    → 都明文
root                        → 永远明文
quota_write：admin 默认无 / root 永远有 / 授予后可用 / 撤销后立即失效
打码占位符识别（含首尾空格）
```

**既有失败已排除**：controller 包另有 5 个失败
（`TestSecurityAccountEmail*` / `TestSessionLimit*`，报 `log database unavailable`），
用 `git stash` 在**干净代码**上跑同样失败 → 与本次改动无关。

## 六、影响面

- **不动存量权限策略**：实测部署后 `casbin_rule` 仍 33 条、无 `quota_write` /
  `base_url_view` 策略 → 现有管理员能力零变化
- 只有 root 能在「编辑用户 → 管理员权限」矩阵里把新权限授予别人
- 部署：`test`(3013) 与 `new-official`(3012) → `newapi-test:spec064`
