# Auto Upstream Key Rotation

Feature Name: auto-key-rotation
Updated: 2026-11-17

## Description

渠道配置支持选择上游控制台类型（NewAPI / Sub2API / 手动 key）。当选择自动类型时，运营人员填写账号密码，系统在服务端验证登录与 key 读取成功后，将凭证加密存储。后台定时任务按周期自动在上游创建新 key、复制原 key 属性、切换渠道、验证新 key 可用后删除旧 key，实现无人值守轮换。

## Architecture

```mermaid
graph TD
    A["运营人员填写账号密码"] --> B["验证端点 /api/channel/verify-credential"]
    B --> C["按上游类型登录 + 读 key 列表"]
    C --> D{验证成功?}
    D -->|是| E["AES-GCM 加密凭证入库"]
    D -->|否| F["返回错误 不保存"]
    E --> G["定时任务 StartUpstreamKeyRotationTask"]
    G --> H["解密凭证 登录上游"]
    H --> I["创建新key 复制属性"]
    I --> J["切换渠道 key 真实请求验证"]
    J --> K["删除旧key 写审计日志"]
```

## Components and Interfaces

### 数据模型：新表 `channel_upstream_credentials`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | bigint PK | 主键 |
| `channel_id` | bigint | 关联渠道 |
| `upstream_type` | varchar | `newapi` / `sub2api` |
| `base_url` | text | 上游控制台地址 |
| `username_enc` | text | 账号密文（base64） |
| `password_enc` | text | 密码密文（base64） |
| `nonce` | text | AES-GCM nonce（base64） |
| `key_id` | varchar | 当前上游 key 的 ID |
| `rotate_hours` | int | 轮换周期（小时），0 表示关闭 |
| `last_rotate_at` | bigint | 上次轮换时间戳 |
| `created_at` | bigint | 创建时间 |
| `updated_at` | bigint | 更新时间 |

唯一约束：`channel_id` 唯一（一个渠道一套凭证）。

### 后端：`common/upstream_crypto.go`（新增）

复用 `common.CryptoSecret`（= CRYPTO_SECRET 或 SESSION_SECRET）：

- `EncryptCredential(plain string) (cipherB64, nonceB64 string, err error)`：AES-256-GCM，随机 12 字节 nonce。
- `DecryptCredential(cipherB64, nonceB64 string) (plain string, err error)`。
- 密钥派生：`sha256(CryptoSecret)` 得 32 字节 AES key。

说明：不复用 `password_crypto.go` 的 RSA 方案（那是前端→服务端的安全传输），本特性是服务端自加自解的存储加密，用对称加密更合适。

### Cloudflare 防护检测与跳过

部分上游经 Cloudflare 代理，其中启用了 bot 挑战的部分会对自动化登录返回 403 或挑战页（如 `cf-mitigated: challenge`、`Just a moment...`）。自动轮换必须检测并跳过这类站点，避免触发封禁。

- 判定方式（运行时，不按域名硬编码）：`UpstreamClient.Login` 与 `ListKeys` 的请求中检查响应：
  - HTTP 状态码为 403/429，或
  - 响应头含 `cf-mitigated: challenge`，或
  - 响应体含 Cloudflare 挑战特征（如 `cf-challenge-running`、`Just a moment`、`challenges.cloudflare.com`）。
- 命中任一条件即返回 `ErrCloudflareProtected` 错误。
- `runUpstreamRotationOnce` 捕获该错误时：跳过该渠道，记录一条 `cloudflare_protected_skipped` 审计日志，不做任何创建/删除操作，不标记失败重试。
- 仅经过 CF CDN、但登录接口正常返回的站点**不跳过**（正常轮换）。

说明：不采用"检测 `server: cloudflare` 头就跳过"的做法，因为 CF 仅作 CDN 时不影响 API 登录，按头跳过会误伤大多数渠道。

### 后端：`service/upstream_client.go`（新增）

抽象上游控制台客户端，按 `upstream_type` 选择实现：

```go
type UpstreamClient interface {
    Login(baseURL, username, password string) (token string, err error)
    ListKeys(token string) ([]UpstreamKey, error)
    CreateKey(token string, spec KeySpec) (UpstreamKey, error)
    UpdateKey(token string, id string, patch KeyPatch) error
    DeleteKey(token string, id string) error
}
```

NewAPI 与 Sub2API 当前接口一致（`/api/v1/auth/login`、`/api/v1/keys`），共用实现，通过 `upstream_type` 预留差异扩展点。

`KeySpec` / `KeyPatch` 包含：`name`、`group_id`、`ip_whitelist`、`ip_blacklist`、`quota`、`rate_limit_*`、`expires_at`。

### 后端：`service/upstream_rotation_task.go`（新增）

复用 `codex_credential_refresh_task.go` 的模式：

- `StartUpstreamKeyRotationTask()` 在 `main.go` 调用，`sync.Once` + `IsMasterNode` 判断 + gopool ticker。
- tick 间隔 10 分钟，扫描 `rotate_hours>0` 且到期的凭证。
- 单渠道轮换用 `atomic.Bool` 防并发。
- 轮换流程（对应 Requirement 4）：
  1. 解密凭证并登录。
  2. `ListKeys` 找到 `key_id` 对应的旧 key 属性。
  3. `CreateKey` 用相同属性 + 相同 IP 白名单/黑名单创建新 key。
  4. `UPDATE channels SET key=<newkey>`，缓存 `old_key`。
  5. 用渠道的一个模型发真实请求验证新 key（复用渠道 `test_model` 或 abilities 首个模型）。
  6. 验证成功 → `DeleteKey(old_key_id)`，更新 `key_id`、`last_rotate_at`，写审计日志。
  7. 任一步失败 → 回滚渠道 key 为 `old_key`，写失败审计，不删旧 key。

### 后端：`controller/channel.go`（新增端点）

- `POST /api/channel/verify-credential`
  - 入参：`upstream_type`、`base_url`、`username`、`password`。
  - 行为：调用 `UpstreamClient.Login` + `ListKeys`。
  - 返回：成功时返回 key 列表摘要（仅 id/name，不含 key 值）；失败返回错误。
  - **不写库**。
- 渠道创建/更新端点扩展：接受 `upstream_type`、`username`、`password`、`rotate_hours`；保存前**强制重新验证**（即使前端已验证），验证通过才加密入库。

### 前端：渠道编辑组件

- 在渠道表单增加 `上游类型` 下拉：`手动 key` / `NewAPI` / `Sub2API`。
- 选择自动类型时显示账号、密码、轮换周期输入，隐藏 key 输入。
- 提供「验证凭证」按钮，调用 `/api/channel/verify-credential`，显示成功/失败。
- 只有验证成功后才允许提交保存（对应 Requirement 2）。
- 渠道列表/详情始终不显示凭证（对应 Requirement 3.3）。

## Data Models

```go
type ChannelUpstreamCredential struct {
    ID           int64  `json:"id"`
    ChannelID    int64  `json:"channel_id"`
    UpstreamType string `json:"upstream_type"`
    BaseURL      string `json:"base_url"`
    UsernameEnc  string `json:"username_enc"`
    PasswordEnc  string `json:"password_enc"`
    Nonce        string `json:"nonce"`
    KeyID        string `json:"key_id"`
    RotateHours  int    `json:"rotate_hours"`
    LastRotateAt int64  `json:"last_rotate_at"`
    CreatedAt    int64  `json:"created_at"`
    UpdatedAt    int64  `json:"updated_at"`
}
```

## Correctness Properties

1. 对任一自动类型渠道，数据库中凭证字段必为密文，且无法从渠道 API 响应中读取。
2. 凭证保存的必要充分条件是：登录成功且能读取至少一个 key。
3. 轮换成功后，渠道 key 必为新创建且在上游处于 active 的 key；旧 key 必已删除。
4. 轮换失败后，渠道 key 与轮换前完全一致。
5. 审计日志不含账号、密码、key 明文。
6. `rotate_hours=0` 的渠道不参与任何轮换。

## Error Handling

| 场景 | 处理 |
|---|---|
| 登录失败 | 验证端点返回明确错误，不保存凭证 |
| key 列表为空 | 判定验证失败，不保存 |
| 解密失败（CryptoSecret 变更） | 跳过轮换，记录错误，需运营重新录入凭证 |
| 创建 key 失败 | 回滚，保留旧 key 与渠道配置 |
| 新 key 验证请求失败 | 回滚渠道 key，删除新建的 key（清理），保留旧 key |
| 删除旧 key 失败 | 记录警告，渠道仍用新 key，旧 key 待人工清理 |
| 上游超时 | 单次轮换超时 30s，跳过本轮 |
| Cloudflare 挑战/403/429 | 判定受防护，跳过该渠道，记 `cloudflare_protected_skipped` 审计，不做任何 key 变更 |

## Test Strategy

### 后端
- `common/upstream_crypto_test.go`：加解密往返、nonce 唯一性、错误密文处理。
- `service/upstream_client_test.go`：用 httptest 模拟 NewAPI/Sub2API 接口，覆盖登录成功/失败、key CRUD。
- `service/upstream_rotation_task_test.go`：覆盖轮换成功、创建失败回滚、验证失败回滚、rotate_hours=0 跳过。
- `controller` 测试：验证端点成功/失败不写库；渠道保存强制校验。
- 运行 `go test ./common/... ./service/... ./controller/...`。

### 前端
- 渠道表单组件测试：类型切换显隐、验证成功才可提交、凭证不回显。
- 运行 `bun run test`。

### 构建与发布
- 前端 `bun run build`，后端 `go build ./...`，relaykit 独立构建。
- 数据库迁移：`channel_upstream_credentials` 表。
- 先部署 test：验证凭证保存、验证流程、手动触发轮换、审计日志。
- test 通过并显式确认后部署生产。

## Security Notes

- 凭证加密密钥来自服务端 `CryptoSecret`，攻击者拿到数据库无法解密。
- 明文凭证仅在内存在轮换瞬间存在，用后立即丢弃。
- 验证与保存分离，错误凭证不入库。
- 遵循 OWASP ASVS：凭证存储（V2）、敏感数据处理（V9）、审计（V7）。

## References

[^1]: `common/password_crypto.go` — 现有 RSA 加密设施（本特性用对称加密另建）
[^2]: `common/init.go` — CRYPTO_SECRET 初始化
[^3]: `service/codex_credential_refresh_task.go` — 定时任务模式
[^4]: `main.go:157` — 任务启动点
[^5]: `web/src/features/channels/` — 渠道编辑组件
