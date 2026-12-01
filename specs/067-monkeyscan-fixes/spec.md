# spec 067 · MonkeyScan 缺陷修复

> 状态：**High 待开工**（本轮先把清单与修复设计定下来）
> 报告全文：S2 上 `/root/monkeyscan-reports/{new-api.md,subprojects.md}`

## 一、扫描结果（2026-10-12 跑的，报告此前没拉）

| 任务 | 目标 | 缺陷 | Critical | **High** | Medium | Low |
|---|---|---|---|---|---|---|
| `83c8e3ea-…` | new-api | 43 | 0 | **3** | 23 | 17 |
| `f325a1e9-…` | subprojects | 49 | 0 | **5** | 28 | 16 |
| | **合计** | **92** | 0 | **8** | 51 | 33 |

拉报告的坑：服务端前置雷池 WAF，`--wait` 会被拦；`scan list` 拿 ID（沙箱里会被脱敏成 0，
需要从列表顺序推），再 `scan result <id> --full --output report.md`。

## 二、8 个 High（优先修）

### new-api（3 个）

| # | 标题 | 位置 | 规则 |
|---|---|---|---|
| H1 | **未认证的初始化接口可创建 root 管理员并篡改全局配置** | setup 路由 | Missing Authentication |
| H2 | FetchUpstreamRatios 中通过**可控 endpoint URL 导致的 SSRF** | `controller/channel*.go` | SSRF |
| H3 | 通过**可控 upstream id 与 openrouter endpoint 窃取渠道 API 密钥** | 同上 | SSRF / Secret Leak |

### subprojects（5 个）

| # | 标题 | 位置 | 规则 |
|---|---|---|---|
| H4 | FlashDrop 文件列表接口**可绕过按所有者隔离**（IDOR） | `fileshare/server.js:462` | Broken Access Control |
| H5 | 管理台**登录接口缺少速率限制** | `raccoon/admin.go:114` | Missing Rate Limiting |
| H6 | **登录接口缺少速率限制** | `trellis/task_panel/backend.py:502` | Missing Rate Limiting |
| H7 | **管理 API 缺少身份验证** | `zcode/pool/pool.py:86` | Missing Authentication |
| H8 | 调度器池**状态数据竞争**（未持锁调用 pickFallbackAccount） | `sensenova/.../scheduler.go:469` | Race Condition |

> **H7 已在本次运维中被我独立复现**：`curl http://127.0.0.1:8070/api/backends` 未带任何凭据直接 200。
> 说明 MonkeyScan 这条**不是误报**，其余几条同样值得当真。

## 三、修复设计（按严重度）

### H1 · 未认证 setup 接口（最严重，能凭空造 root）
- **风险**：任意人可创建 root 账号 → 拿全站控制权
- **方向**：该接口只在「库中尚无 root 用户」时可用；一旦初始化完成即返回 403，
  且加限流 + 审计。若已有同类判断，则是**竞态**（并发同时通过）→ 需要加锁/事务
- **验证**：初始化完成后反复调用 → 必须 403；并发 50 次 → 只能成功 0 次

### H2/H3 · SSRF / 渠道密钥窃取
- **风险**：构造可控 endpoint/upstream id → 让服务端去请求内网地址、或把渠道 key 回显
- **方向**：对「用户可控的 URL」统一走**出站白名单校验**（禁私网/环回/link-local/元数据地址），
  响应里**永不回显渠道 key**（本次 spec 064 已把渠道详情打码，需覆盖这条路径）
- **验证**：`http://169.254.169.254/`、`http://127.0.0.1:6379`、`http://10.0.0.1` 全部拒绝

### H4 · FlashDrop IDOR
- **方向**：文件列表/下载按 `owner` 过滤（会话身份 → 只返回自己的）
- **验证**：A 用户 token 请求 B 用户目录 → 403/空

### H5/H6 · 登录缺限流
- **方向**：接入 fail2ban + 应用层限流（同 IP 失败 N 次锁 M 分钟）
- **验证**：连打 20 次错误密码 → 被限流

### H7 · zcode pool 管理 API 无鉴权
- **方向**：`/api/*` 加 token 校验（已有 `/data/zcode-pool/keys.json` 体系可直接用）
- **注意**：面板接口目前被 newapi 的 nginx 挡住（只 127.0.0.1），但**服务本身无鉴权**仍是洞

### H8 · sensenova 竞态
- **方向**：`pickFallbackAccount` 调用处补锁（或改成持锁内调用）
- **验证**：`go test -race`

## 四、任务拆分

- T1 确认 H1/H2/H3 的真实性（读代码 + 本地复现），能修的立刻修
- T2 修 new-api 三个 High + 单测 + 部署
- T3 修 H7（zcode pool 鉴权，与今天排查同源）
- T4 修 H4（fileshare IDOR）+ H5/H6（限流）
- T5 修 H8（竞态，`-race` 验证）
- T6 Medium/Low 51+33 条：分批评估（部分可能是「建议项」而非漏洞）

---

# 实施记录 · 批次 A（2026-10-13）：new-api 三个 High 已修并上线

## H1 · 未认证 setup 接口（`controller/setup.go`）

**原实现的两个问题**：
1. 只看 `constant.Setup`（启动时一次性检测，可能与"此刻是否有 root"不同步）
2. **即使 root 已存在，函数仍继续往下执行** `operation_setting.*` + `model.UpdateOption(...)`
   → **未认证者可篡改全局配置**

**修法**：开头改为 `if constant.Setup || model.RootUserExists()` → 一律拒绝、零副作用。

**验证**（`controller/spec067_high_test.go`）：造出 root 后，把 `constant.Setup` 置 false
（模拟不同步）→ 未认证调 `PostSetup` 试图改配置 → **被拒绝**、**root 数仍为 1** ✅

## H2/H3 · ratio_sync 的 SSRF / 渠道密钥外泄（`controller/ratio_sync.go`）

**为什么不按"误报"放过**：`service/http_client.go` 的注释说明 provider base URL
「不是用户可控输入、可能合法指向私网」，所以不挂 SSRF 保护。但 ratio_sync 的
**`endpoint` 是请求参数**：

```go
if strings.HasPrefix(endpoint, "http://") || strings.HasPrefix(endpoint, "https://") {
    fullURL = endpoint          // ← 请求参数直接当 URL
}
...
if isOpenRouter && chItem.ID != 0 {
    dbCh, _ := model.GetChannelById(chItem.ID, true)   // ← 取真实渠道 Key
    key, _, _ := dbCh.GetNextEnabledKey()
    // 作为 Bearer 发给上面那个 URL  →  endpoint 指向攻击者服务器 = 密钥被带走
}
```

**修法**：复用项目既有的 `service.ValidateSSRFProtectedFetchURL(fullURL)`
（`EnableSSRFProtection` 默认 true、`AllowPrivateIp` 默认 false），
不通过则跳过该 upstream 并记 warn 日志。

**验证**（`controller/spec067_ssrf_test.go`）：7 个私网/元数据地址
（`127.0.0.1:6379`、`127.0.0.1:8070`、`169.254.169.254`、`10.0.0.1`、`192.168.1.1`、
`172.16.0.1`、`[::1]`）**全部被拒**；公网地址正常放行 ✅

## 部署

`newapi-test:spec067` 已上线 test(3013) + new-official(3012)，探活 200，
`/api/setup` 正确返回 `status:true`。生产备份 `/root/prod-container-before-spec067.json`。

## 剩余 89 条的修复计划（按类别批量，效率远高于逐条）

| 批次 | 类别 | new-api | subprojects | 统一修法 |
|---|---|---|---|---|
| B | **SSRF** | 11 | 3 | 全部改走 `ValidateSSRFProtectedFetchURL` / 受保护 client（与 H2/H3 同一招） |
| C | **日志泄露/注入** | 8 | 5 | 统一的日志转义 helper（去换行 + 截断 + 敏感字段打码） |
| D | Cookie 缺 Secure/SameSite + CSRF + CORS | 4 | 11 | 统一在 SetCookie / 中间件层改 |
| E | 鉴权缺失 / IDOR / 限流 | 4 | 10 | 逐个加校验（zcode 池 H7 优先，已有 keys.json 体系可用） |
| F | 竞态 / 空指针 / DoS | 4 | 4 | 加锁 + 判空 + 限流/超时 |
| G | 弱加密 / fail-open / 信息泄露 / XSS | 9 | 12 | 逐个改（XSS 统一走转义函数） |

---

# 实施记录 · 批次 B（SSRF 14 条）：修 1 条 + **判定 11 条「不可修」**

## 已修：#23 · custom OAuth discovery 的 SSRF

`POST /api/oauth/custom-oauth-provider/discovery`（root-only）的
`wellKnownURL` / `issuerURL` **完全来自请求体**，原实现只校验「http/https + host 非空」
就发请求 → 标准 SSRF（可打内网 / 云元数据）。

修法：解析出 targetURL 后追加 `service.ValidateSSRFProtectedFetchURL`。
验证：`spec067_custom_oauth_ssrf_test.go` —— `127.0.0.1` / `169.254.169.254` / `10.0.0.1`
三个 discovery 目标全部被拒（★ 该接口的 JSON tag 是 `well_known_url`，不是 camelCase）。

## ★★ 判定：渠道 base_url 类的 11 条【不能加校验】（#10-14 ollama / #22 / #24 / #42）

**实测证据**（DB 查询）—— 站上**8 个启用中的渠道**，base_url 就是私网/容器名：

```
JS                  http://172.22.0.1:7873
WorkBuddy           http://workbuddy:7900
SenseNova           http://172.17.0.1:7870
AP                  http://172.22.0.1:7874
WorkBuddy(Unlimited) http://workbuddy:7900
zcode               http://zcode:8070
zcode(unlimited)    http://zcode:8070
GPT生图(随心死)      http://172.22.0.1:7874
```

→ **一旦给渠道 base_url 加 SSRF 校验，这 8 个渠道会立即全部失效。**

**为什么这不算「漏修」**：
1. **项目设计如此**：`service/http_client.go` 的注释明确写道 ——
   *"provider base URLs are root/operator-managed deployment targets, **not arbitrary
   user-controlled input**, and may legitimately point at private networks"*，
   所以 `GetHttpClient()` **有意不挂** SSRF 保护。
2. **需要高权限才能利用**：改 base_url 需要 `channel.sensitive_write`，
   而该权限经 spec 064 已收紧为「默认只有 root」。
3. **这些地址是我们自己的部署形态**：渠道 → 本地子服务（zcode 池 / workbuddy 网关 / sensenova）
   走 docker 网桥，是**业务必需**。

**如果以后要收紧**（可选，需老板确认）：在「系统设置 → Fetch 设置」里配
`DomainList` / `IpList` / `AllowedPorts` 白名单 —— 只放行这几个内网目标，
其余私网地址一律拒。目前**不配**（会让 8 个渠道失效）。

## 剩余

- subprojects 的 5 个 High（H4 IDOR / H5-H6 限流 / H7 zcode 池鉴权 / H8 竞态）
- subprojects 的 3 条 SSRF（#13 sensenova upstream_base / #29 selection BaseURL）
  —— 同样需要先判断「是用户可控输入 还是 运维配置」（与本节同一套判据）
- 其余 Medium/Low（批次 C~G）
