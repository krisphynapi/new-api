# Task List: Auto Upstream Key Rotation

## 1. 加密基础设施

- [x] 1.1 新增 `common/upstream_crypto.go`：基于 CryptoSecret 的 AES-256-GCM 加解密函数 EncryptCredential / DecryptCredential
- [x] 1.2 编写 `common/upstream_crypto_test.go`：往返、nonce 唯一、错误密文、空输入

## 2. 数据模型

- [x] 2.1 新增 `model/channel_upstream_credential.go`：ChannelUpstreamCredential 结构体 + CRUD + AutoMigrate 注册
- [x] 2.2 编写 model 层测试：创建、查询、更新、唯一约束

## 3. 上游客户端抽象

- [ ] 3.1 新增 `service/upstream_client.go`：UpstreamClient 接口、NewAPI/Sub2API 实现（登录/列key/建key/改key/删key）、CF 防护检测 ErrCloudflareProtected、KeySpec/KeyPatch 属性复制
- [ ] 3.2 编写 `service/upstream_client_test.go`：httptest 覆盖登录成功/失败、CF挑战403、key CRUD、属性复制

## 4. 验证端点

- [ ] 4.1 新增 controller `POST /api/channel/verify-credential` + 路由：验证账号密码（登录+读key），不写库
- [ ] 4.2 扩展 AddChannel/UpdateChannel：接受 upstream_type/username/password/rotate_hours，保存前强制验证，通过后加密入库
- [ ] 4.3 编写 controller 测试：验证成功/失败、失败不写库、凭证不回显

## 5. 定时轮换任务

- [ ] 5.1 新增 `service/upstream_rotation_task.go`：ticker 扫描到期渠道、单渠道原子锁、轮换流程（建→切换→验证→删旧）、失败回滚、CF跳过、审计日志
- [ ] 5.2 在 `main.go` 启动任务
- [ ] 5.3 编写 `service/upstream_rotation_task_test.go`：成功轮换、建key失败回滚、验证失败回滚、CF跳过、rotate_hours=0跳过

## 6. 前端渠道表单

- [ ] 6.1 渠道表单增加上游类型选择、账号密码/轮换周期输入、验证按钮、验证成功后才可提交
- [ ] 6.2 编写前端组件测试：类型显隐、验证门控、凭证不回显

## 7. 构建、迁移与测试环境验证

- [ ] 7.1 gofmt + go build ./... + relaykit 独立构建 + 全部 go test
- [ ] 7.2 前端 bun run build + bun run test
- [ ] 7.3 数据库迁移（channel_upstream_credentials 表）应用到 test
- [ ] 7.4 部署 test：验证凭证保存、验证流程、轮换任务、审计日志
- [ ] 7.5 test 通过并显式确认后部署生产
