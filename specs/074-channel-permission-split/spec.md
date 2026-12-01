# spec 074 · 管理员权限细粒度化：拆掉 channel.sensitive_write

> 状态：**已实施** · 2026-10-14 · 老板批准口径：**拆 6 个 + 默认全部仅 root**
> 「全都得给我适配好」= 权限矩阵 / 审计 / 访问令牌 / 前端门控 / i18n 一起串通。

## 一、老板原话
> 「管理员的权利我也要现在积分化（细粒度化）……我记得原来有一个『管理敏感信息』，
>   那现在看一下它到底指什么。如果是 key，那我们就把它给拆成 key；
>   如果它包含其他的，我们就给它拆成小功能，并且验证一定要生效。」

## 二、查清：「管理敏感信息」= `channel.sensitive_write`

`zh.json` 里 `Edit sensitive channel settings` 的中文就是 **「编辑敏感渠道设置」**，
它当时一坨管着 **7 类** 操作（见 `router/channel-router.go`）：

| 原归 sensitive_write | 路由 |
|---|---|
| 创建渠道 | `POST /api/channel/` |
| 删除渠道（单/批/删停用） | `DELETE /channel/:id`、`POST /channel/batch`、`DELETE /channel/disabled` |
| 从上游拉模型 | `POST /channel/fetch_models` |
| 刷新 Codex 凭证 | `POST /channel/:id/codex/refresh` |
| Ollama 管理 | `POST /channel/ollama/pull`、`/pull/stream`、`DELETE /ollama/delete`、`GET /ollama/version/:id` |
| 复制渠道 | `POST /channel/copy/:id` |
| 编辑时改 key / 地址 / 覆盖 | `PUT /channel/`（路由是 write，敏感字段内部判） |

读侧 spec 064 早就拆细了（`secret_view` 看 key、`base_url_view` 看地址），
**写侧一直是大一统** —— 本次补齐对称。

## 三、拆成 6 个（全部 DefaultRoles 留空 = 默认仅 root）

| 新权限 | 管什么 | 蕴含 |
|---|---|---|
| `channel.create` | 创建渠道 | — |
| `channel.delete` | 删除单个/批量/已停用渠道 | — |
| `channel.key_write` | 改 key / key_mode / 多密钥增删改 | **可看 key**（能改蕴含能看） |
| `channel.base_url_write` | 改上游 base URL | **可看地址** |
| `channel.override_write` | 参数/请求头覆盖、OpenAI Organization、setting/settings/other、**渠道类型** | — |
| `channel.upstream_ops` | 拉模型 / Codex 刷新 / Ollama 管理 / 复制渠道 | — |

### 关键实现点
1. **`channelHasSensitiveChanges` → `channelSensitiveChanges`**（`controller/channel_authz.go`）：
   原来只返回 bool，现在返回 `{Key, BaseURL, Override}` 变更集 →
   `PUT /channel/` 按三个权限**分别**校验。未分类字段仍走 fail-closed（归 `override_write`）。
   保留原函数名做薄封装，既有测试不用改。
2. **掩码逻辑**（`controller/channel.go::maskChannelSecrets`）：
   base_url 看 `base_url_view || base_url_write`；key 看 `secret_view || key_write`。
3. **多密钥管理**：`multiKeyActionRequiresSensitiveWrite` → `multiKeyActionRequiresKeyWrite`，
   权限改判 `channel.key_write`。
4. **参数/请求头覆盖**（tag 编辑接口）→ `channel.override_write`。
5. **存量数据安全**：`casbin_rule` 实测 **33 行，没有任何一行引用 `channel/sensitive_write`**
   （只有 read/write/operate 的 deny/allow）→ 拆除零迁移成本、存量权限零变化。

## 四、适配面（老板说的「全都得给我适配好」）

| 面 | 状态 |
|---|---|
| **权限矩阵（前端）** | 由后端 `authz.Catalog()` 驱动 → 6 个新勾选项**自动出现**；i18n 已补中英各 12 条（6 标签 + 6 说明） |
| **审计日志** | 审计路由本来就挂 `authz.AuditRead` → `audit:read`；本次未改其语义，回归验证通过 |
| **访问令牌（PAT）** | 渠道路由走 `handlePermissionRoute` → **自动声明**新 scope：`channel:create` / `channel:delete` / `channel:key_write` / `channel:base_url_write` / `channel:override_write` / `channel:upstream_ops`，令牌创建页**自动可选** |
| **前端门控** | 建渠道→`create`；删除（行/批量）→`delete`；复制渠道→`upstream_ops`；多密钥→`key_write`；提交载荷按 key/base_url/override 三组分别过滤；用户抽屉的提示改成三者并集 |
| **渠道编辑表单** | 敏感区块的 UI 锁仍按三者**并集**（fail-closed）。★已知取舍：抽屉里有 ~40 处锁定点、base_url 有 8 个渠道类型变体，逐字段拆分是后续重构；因 6 个权限**默认只有 root**，所有现存用户行为与改动前**完全一致** |

## 五、验证
- `go build` = 0；`gofmt` 净；`go vet` 净；`service/authz` 测试通过；
  `controller` 包（channel_authz / access_token / route）测试通过。
- 新增 `service/authz/spec074_permissions_test.go`：
  ① `sensitive_write` 已不存在 ② 6 个新权限都已注册 ③ admin 角色基线**不含**这 6 个（=仅 root）；
  ④ 只给 `key_write` 不会顺带拿到 `secret_view` / `delete` / `upstream_ops`。
- 前端 `tsgo`：本次改动新增 0 错误。
- 线上：`newapi-test:spec074`。
