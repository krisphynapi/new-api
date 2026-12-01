# spec 051 —— 接入 Simpass 扫码登录（方案 A，落地 test）

> 状态：方案已定稿，**待老板提供 Simpass API Key 后实施**
> 目标环境：**test 容器（3013）**，生产不动

---

## 一、核心发现（侦察结论）

### 1. New API 的微信登录机制是「自建中间服务」架构

后端 `controller/wechat.go` **已经完整实现**，路由也已注册：

```
前端弹窗（输入验证码）
  → GET /api/oauth/wechat?code=xxx        [New API 后端]
  → GET {WeChatServerAddress}/api/wechat/user?code=xxx   [外部中间服务]
       Header: Authorization: {WeChatServerToken}
       返回: {"success":true, "data":"<wechat_id>"}
  → 用 wechat_id 建号/登录（model.User.WeChatId）
```

**关键结论**：New API **不需要改任何后端代码**！只要求配好三个 option：
- `WeChatAuthEnabled` = true
- `WeChatServerAddress` = 中间服务地址
- `WeChatServerToken` = 中间服务的鉴权串

### 2. 前端是「输入验证码」交互（不是展示二维码）

- 登录页有「微信登录」按钮 → 弹窗 → **用户手动输入验证码** → 登录
- 前端调用链：`wechatLoginByCode(code)` → `GET /api/oauth/wechat?code=xxx`

### 3. Simpass 提供的能力（OTP 流程）

| 步骤 | 接口 | 说明 |
|---|---|---|
| ① 生成 OTP | `POST /v1/chat/completions`，`model=simpass-otp-请求` | 返回 `otp_id` + `expires_in`(300s) |
| ② 展示二维码 | 拼 URL：`https://pass.simpfun.cn/api/otp?otp_id=<otp_id>` | 用户扫码确认 |
| ③ 查询状态 | `POST /v1/chat/completions`，`model=simpass-otp-查询`（**stream=true**） | 返回 `status` + `simpass_uid`；60s 超时 |

返回字段：`simpass_uid`（身份标识）、`level`（验证等级）、`risky`（风控标记）

### 4. 服务可达性（已实测）
- `https://api.mcapple.top/` → **200**（0.59s）
- 它的错误响应 `"type":"new_api_error"` → **它本身就是一套 New API 部署**

---

## 二、方案：写一个「Simpass ↔ New API」适配中间服务

### 为什么需要中间服务

New API 期望的接口是 **`GET /api/wechat/user?code=xxx`（一次性换取）**，
而 Simpass 是 **「生成 OTP → 扫码 → 查询状态」的两阶段模型**。
两者的交互模型不匹配，需要一层适配。

### 中间服务设计（Node.js，单文件，无依赖）

部署在 test 环境（与 New API 同机，监听 127.0.0.1），提供两个接口：

#### ① `GET /api/wechat/qrcode` —— 生成扫码会话（新增）
```
→ 调 Simpass 请求 OTP，拿 otp_id
← { success: true, code: "<otp_id>", qr: "https://pass.simpfun.cn/api/otp?otp_id=<otp_id>", expires_in: 300 }
```
供**新增的前端扫码 UI** 使用（如果要扫码而不是手输）。

#### ② `GET /api/wechat/user?code=<otp_id>` —— New API 要的接口
```
→ 调 Simpass 查询该 otp_id 的状态（stream=true 等待用户扫码，最长 60s）
← 若 status=verified：{ success: true, data: "<simpass_uid>" }   ← New API 拿它当 wechat_id
← 若 pending/rejected：{ success: false, message: "..." }
```
**关键**：`data` 直接返回 `simpass_uid`（或 `simpass_<uid>` 前缀），
New API 会把它存进 `users.wechat_id` 字段。

#### ③ 可选：准入门槛
在返回前检查 `level >= N` 且 `risky == false`，不满足则返回 `success:false`。

### 前端交互（两种，建议都做）

| 交互 | 说明 | 需要改前端吗 |
|---|---|---|
| **A1. 手输验证码**（现有能力） | 保持 New API 原生弹窗：用户先扫码，Simpass 展示验证码，用户手动填入 | **不用改**，只配 option |
| **A2. 直接展示二维码**（体验更好） | 点「微信登录」→ 弹窗直接显示二维码 → 用户扫 → 自动登录 | 需小改前端（加一个 QR 弹窗） |

**建议先做 A1（零代码改动，只配 option），验证通路后再做 A2 优化体验。**

---

## 三、实施步骤（待 Key）

1. 老板提供 Simpass API Key（`sk-xxx`）
2. 写中间服务 `simpass-adapter.js`（Node，单文件）
3. 部署到 test 环境（`127.0.0.1:3014`），systemd 或 docker 托管
4. 配置 New API 三个 option：
   - `WeChatAuthEnabled=true`
   - `WeChatServerAddress=http://127.0.0.1:3014`
   - `WeChatServerToken=<中间服务的内部鉴权串>`
5. 实测：调 `/api/oauth/wechat?code=<otp_id>` 走完全流程
6. （可选）A2：改前端加二维码弹窗
7. 全部在 **test 容器** 验证；生产不动

---

## 四、待确认事项

1. **Simpass API Key** —— 必须有才能实施
2. 交互形态：先做 A1（手输验证码，零改动）还是直接做 A2（扫码，要改前端）？
3. 准入门槛：是否要求 `level >= N` / 拒绝 `risky=true` 的账号？
4. `wechat_id` 存原值 `simpass_uid`，还是加前缀（如 `simpass_123456`）？
   —— 加前缀的好处：将来接真微信 OAuth 时不会冲突
