# Requirements Document

## Introduction

运营人员当前需要手动登录每个上游控制台（NewAPI、Sub2API 等）复制 API key 并粘贴到中继网关的渠道配置中。上游 key 存在泄露风险，需要定期人工轮换，操作繁琐且易遗漏。本特性让渠道配置支持"上游类型 + 账号密码"的方式：运营人员选择上游控制台类型并填写账号密码，系统验证登录成功后才加密保存凭证，并由后台定时任务自动轮换上游 API key，始终同步到渠道。

## Glossary

- **System**: Krisphyn NewAPI 中继网关。
- **Upstream Console**: 上游提供 API key 的控制台，支持类型 NewAPI 与 Sub2API（二者均提供 `/api/v1/auth/login`、`/api/v1/keys` 接口）。
- **Credential**: 上游控制台的账号与密码。
- **Encrypted Credential**: 使用服务端 `CryptoSecret` 经 AES-GCM 加密后的凭证密文，仅服务端可解密。
- **Rotation**: 系统在上游控制台创建新 key、同步到渠道、并作废旧 key 的过程。
- **Channel**: 中继网关的出站渠道配置，持有上游 API key。

## Requirements

### Requirement 1: 渠道类型选择

**User Story:** AS 运营人员, I want 在配置渠道时选择上游控制台类型, so that 系统使用正确的接口登录与轮换。

#### Acceptance Criteria

1. WHEN 运营人员新建或编辑渠道, the System SHALL 提供上游控制台类型选项，至少包含 NewAPI、Sub2API 与手动 key 三种。
2. WHEN 上游控制台类型选为 NewAPI 或 Sub2API, the System SHALL 展示账号与密码输入项并隐藏手动 key 输入项。
3. WHEN 上游控制台类型选为手动 key, the System SHALL 展示手动 key 输入项并隐藏账号密码输入项。
4. WHEN 渠道保存后, the System SHALL 在渠道配置中保留所选的上游控制台类型。

### Requirement 2: 验证成功后才保存

**User Story:** AS 运营人员, I want 系统在保存前先验证账号密码可用, so that 错误的凭证不会写入系统。

#### Acceptance Criteria

1. WHEN 运营人员提交账号与密码, the System SHALL 使用所选上游类型的登录接口发起登录请求。
2. WHEN 登录接口返回成功且获得有效 access_token, the System SHALL 继续调用 key 列表接口确认可读取 key。
3. WHEN key 列表接口返回至少一个可用 key, the System SHALL 判定验证通过并允许保存。
4. IF 登录失败、token 无效或 key 列表读取失败, the System SHALL 判定验证失败并拒绝保存该渠道凭证。
5. WHEN 验证失败, the System SHALL 返回明确的错误信息且不写入任何凭证数据。

### Requirement 3: 凭证加密存储

**User Story:** AS 运营人员, I want 账号密码加密存储, so that 数据库泄露时凭证不会明文暴露。

#### Acceptance Criteria

1. WHEN 凭证验证通过后需保存, the System SHALL 使用服务端 `CryptoSecret` 经 AES-GCM 加密账号与密码。
2. WHEN 存储加密凭证, the System SHALL 仅保存密文与随机数 nonce，不保存明文。
3. WHEN 渠道列表或详情返回给任何用户, the System SHALL 不返回凭证明文或密文。
4. WHEN 系统需要使用凭证登录上游, the System SHALL 在服务端内存 decrypted 后使用，用后立即丢弃明文。
5. WHILE 凭证密文存储期间, the System SHALL 保证仅持有 `CryptoSecret` 的服务实例可解密。

### Requirement 4: 自动轮换 key

**User Story:** AS 运营人员, I want 系统定期自动轮换上游 key, so that key 泄露窗口最小化且无需人工操作。

#### Acceptance Criteria

1. WHILE 渠道配置为 NewAPI 或 Sub2API 类型且凭证有效, the System SHALL 按配置的轮换周期启动定时轮换。
2. WHEN 触发轮换, the System SHALL 使用凭证登录上游并调用创建 key 接口生成新 key。
3. WHEN 新 key 创建成功, the System SHALL 复制原 key 的分组、IP 白名单、IP 黑名单、额度与限速配置到新 key。
4. WHEN 新 key 配置完成, the System SHALL 将新 key 写入渠道配置。
5. WHEN 渠道已切换到新 key 且新 key 经一次真实请求验证可用, the System SHALL 删除上游的旧 key。
6. IF 轮换任一环节失败, the System SHALL 保留原 key 与渠道配置不变并记录失败原因。
7. WHEN 轮换完成或失败, the System SHALL 记录审计日志，包含渠道 ID、时间、结果，且不含凭证或 key 明文。

### Requirement 5: Cloudflare 防护站点跳过

**User Story:** AS 运营人员, I want 系统跳过受 Cloudflare 挑战保护的上游, so that 自动轮换不会触发 bot 防护或账号封禁。

#### Acceptance Criteria

1. WHEN 轮换流程的上游登录或 key 读取返回 403 或 429, the System SHALL 判定该渠道受防护并跳过本轮轮换。
2. WHEN 上游响应头包含 `cf-mitigated: challenge` 或响应体包含 Cloudflare 挑战特征, the System SHALL 判定该渠道受防护并跳过本轮轮换。
3. WHEN 渠道被判定受防护, the System SHALL 记录跳过审计日志且不创建新 key、不删除旧 key、不修改渠道配置。
4. WHILE 上游仅经 Cloudflare CDN 代理且登录接口正常返回, the System SHALL 正常执行轮换。

### Requirement 6: 轮换周期可配置

**User Story:** AS 运营人员, I want 配置每个渠道的轮换周期, so that 不同重要性的渠道采用不同轮换频率。

#### Acceptance Criteria

1. WHEN 配置渠道, the System SHALL 允许设置轮换周期（以小时计）。
2. WHEN 轮换周期未显式设置, the System SHALL 使用系统默认周期。
3. WHEN 轮换周期为 0 或关闭, the System SHALL 跳过该渠道的自动轮换。

### Requirement 7: 分阶段发布

**User Story:** AS 运维人员, I want 新功能先在 test 环境验证, so that 生产服务不受影响。

#### Acceptance Criteria

1. WHEN 功能开发完成, the System SHALL 先在特性分支形成可追溯提交。
2. WHEN 构建完成, the System SHALL 先部署到 test 实例。
3. WHEN test 实例验证凭证保存、验证流程与轮换任务均正常, the System SHALL 在显式确认后部署到生产实例。
