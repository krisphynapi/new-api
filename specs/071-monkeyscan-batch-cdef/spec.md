# spec 071 · MonkeyScan 剩余项 批次 C/E/F/D

> 状态：**已实施** · 2026-10-13
> 上游：MonkeyScan `new-api` 43 条（Task Group `83c8e3ea-…`）。
> 已在前序 spec 处理：#1(H1) #2/#3(H2/H3) #23；本批次处理 C/E/F + D 的一条。

## 一、修了什么（每条都先对着源码核实，非误报）

### 批次 C · 日志泄露 / 日志注入
| # | 位置 | 问题 | 修法 |
|---|---|---|---|
| 19 | `controller/topup_creem.go` | **Creem webhook 在 `test_mode` 且 secret 未配置时直接放行**（fail-open）→ 伪造未签名回调即可充值 | **删掉该分支**，secret 为空一律 `return false`（fail-closed） |
| 33/34/36/37 | 同上 + `topup_waffo.go` / `topup_waffo_pancake.go` / `topup_stripe.go` | 验签**前**把 `body` 与 `signature` 明文写日志 | 改为只记 `body_bytes=%d signature_present=%t` |
| 35 | `controller/topup.go` | 易支付回调整包 params（含签名/金额）落日志 | 改为 `param_count=%d` |
| 25 | `controller/user.go` | 兑换失败日志里带**兑换码明文**（等于钱） | 去掉 `req.Key` |
| 38 | `controller/video_proxy.go` | `task_id` 来自 URL path，未清洗即落日志（CRLF 注入） | 新增 `sanitizeLogField()` |
| 41 | `controller/audit.go` | 审计内容由用户可控字段（如广告标题）`os.Expand` 拼成单行日志，可注入换行 | `auditContentEN` 输出统一过 `sanitizeLogField()` |

新增 `controller/log_sanitize.go`：`sanitizeLogField()` 把 CR/LF/TAB 换成空格、剥掉其余控制字符。

### 批次 F · 空指针 / DoS
| # | 位置 | 问题 | 修法 |
|---|---|---|---|
| 31 | `relay/relay_task.go` | `RelayTaskFetch` 里 `!ok` 分支**漏了 return** → 用 nil builder 调用 → panic | 补 `return taskResp` |
| 9 | `relaykit/relayconvert/…/to_oai_chat_resp.go` | `input_json_delta` 直接 `*claudeResponse.Delta.PartialJson`，上游不带即 panic | 先判 nil，兜底空串 |

### 批次 E · 鉴权缺失 / IDOR / 限流 / 密钥泄露
| # | 位置 | 问题 | 修法 |
|---|---|---|---|
| 15 | `router/relay-router.go` + `relay/mjproxy_handler.go` | `/mj/image/:id` 注册在 `TokenAuth` **之前** → 未登录即可凭 mj id 读任意用户出图（IDOR） | 该路由补 `middleware.TokenAuth()`；并在 handler 内加**归属校验**（非管理员只能读自己的任务） |
| 26 | `controller/channel.go`（ManageMultiKeys） | 低权限管理员能读渠道密钥前 10 字符 | `KeyPreview` 与 `channel.secret_view` 对齐（默认只有 root 有），无权限给 `••••` |
| 20/21 | `router/api-router.go` + `middleware/rate-limit.go` | 广告曝光/点击未登录可写、ad_id 可控、无上限 → 可灌水刷量 | 新增 **`AdWriteRateLimit()`（始终生效，240/min per IP）** 挂到两个埋点 |
| 32 | `relay/channel/api_request.go` | 头透传黑名单漏了 `api-key`（Azure 系用它做鉴权）→ 调用者可覆盖上游认证头 | 黑名单补 `api-key` |

### 批次 D · CORS（一条）
| # | 位置 | 问题 | 修法 |
|---|---|---|---|
| 43 | `controller/channel.go`（Ollama 流式拉取 SSE） | 已认证管理端接口回 `Access-Control-Allow-Origin: *` | 去掉该头（同源管理页不需要 CORS） |

## 二、本批次**未修**的（附理由，供老板决策）

| # | 问题 | 为什么不盲改 |
|---|---|---|
| 5 | `common/trusted_proxies.go` 默认信任私网段过宽 | 3012 只绑 `127.0.0.1`，外部不可直连；收窄要写成具体 docker 网关 IP，重启后网桥 IP 变了会让 ClientIP/限流失真 —— **收益小、回归风险大** |
| 6/7 | 会话 Cookie 缺 `Secure`；Origin 防 CSRF 中间件在非 secure 模式空操作 | 两者同由 **`SESSION_COOKIE_SECURE` 环境变量**驱动（`common/session_cookie.go`）。开启需同时给 `SESSION_COOKIE_TRUSTED_URL`，且会开始**拦截跨源 refresh/logout** —— 若其它子域在做 SSO 会被登出，**需老板确认无跨域登录后再开** |
| 8 | 全局 CORS `AllowAllOrigins + AllowCredentials` | 收紧要引入可信源白名单；先确认各站同源情况再动（与 6/7 同一批做） |
| 16 | 前端「记住密码」把口令存 localStorage | 那是**产品功能**（老板要的自动登录），删了 = 砍功能 → **需老板拍板** |
| 17 | 只读 GET（codex usage）会写库轮换凭证 | 是**有意**的自动续期行为，改成 POST 需动前端契约 |
| 18/28/4 | 订阅上限 TOCTOU / 赞助覆盖竞态 / 重置令牌非原子 | 都是竞态，要按事务/行锁设计，**单独小批次做**（不能顺手改） |
| 27 | `ApiError` 把内部错误回显给客户端 | 是 new-api **既有对外契约**，全局改会动大量接口的 UX |
| 29 | 缺 HSTS / X-Frame-Options | 更适合在 **nginx 层**统一加（下一批） |
| 40 | 渠道 key 拼进出站 URL（query） | 是部分上游的**协议要求**，需逐渠道判断 |

## 三、验证
- `gofmt`（改动文件）干净；`go build .` = 0；`go vet ./controller ./relay ./middleware ./router` 无输出。
- 新增/相关单测全 PASS（`TestRechargeNoticeDefaults` 等 6 条）。
- 线上：`newapi-test:spec071` → test(3013) + 生产(3012)；`/api/vendor/icon/<bad>`=404、匿名
  `POST /api/vendors/icon`=401、`/api/status` 正常、服务端引用 JS hash 不变（前端未动）。
