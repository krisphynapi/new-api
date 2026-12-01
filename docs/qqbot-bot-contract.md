# QQ 机器人对接契约（New API）

版本：2026-11-26  
适用：Krisphyn New API 站点（生产 `https://api.krisphyn.cc`，测试 `https://test.krisphyn.cc`）

本契约只描述 QQ 机器人与 New API 之间的接口。旧 `qqbind` 服务已下线，绑定、解绑、查询、签到全部由 New API 处理。

## 1. 基础约定

- Base URL：`https://api.krisphyn.cc`
- 鉴权头：`X-Bot-Token: <qqbot.token>`
  - 该 token 只放在机器人服务端，不要下发到客户端、群消息或日志。
- 所有响应统一外壳：
  ```json
  { "success": true, "message": "", "data": {} }
  ```
- 业务上的“未绑定 / 已签到 / 签到关闭”属于正常流程，返回 HTTP 200，`success: false`，并带稳定 `reason`。
- 鉴权失败：HTTP 403；机器人功能未启用：HTTP 503。
- 时间口径：签到日期使用上海时区（UTC+8），格式 `YYYY-MM-DD`；月份 `YYYY-MM`。

## 2. 身份（subject）规则

`subject` 是唯一的 QQ 身份标识，机器人必须保证**绑定时和签到时传入完全相同的字符串**。

| 通道 | subject 取值 |
|---|---|
| QQ 官方机器人 | 用户级 openid，例如 `05DDA9FCFBFDCF0E3975D1E2288CC5CB`（32 位十六进制） |
| 个人 QQ / OneBot 等 | `qq:<QQ号>`，例如 `qq:123456789` |

硬性约束：

1. `subject` 是 `users.qq_id` 的值，一个 subject 只能绑定一个 New API 账号。
2. 不要把昵称、群名片、群号、群成员 openid 当作 subject。
3. 官方通道必须使用**用户 openid**，不能用群成员 openid；个人号必须带 `qq:` 前缀。
4. 换绑前必须先解绑，或由管理员在 Users 页面修改绑定。
5. 机器人普通命令只传 `subject`；`user_id` 仅用于可信管理工具，不要在用户命令里暴露。

## 3. 接口

### 3.1 绑定

`POST /api/qqbot/bind`

请求：

```json
{ "code": "123456", "subject": "qq:123456789" }
```

成功：

```json
{
  "success": true,
  "message": "",
  "data": { "user_id": 123 }
}
```

说明：

- `code` 来自 New API 页面（Users 管理页 / 个人安全页）生成的一次性绑定码，默认 10 分钟有效。
- 绑定码只对生成它的账号有效；一个码只能用一次。
- 成功后可再调 `/api/qqbot/lookup` 确认。

### 3.2 解绑

`POST /api/qqbot/unbind`

请求二选一：

```json
{ "subject": "qq:123456789" }
```

或可信管理工具：

```json
{ "user_id": 123 }
```

成功：

```json
{ "success": true, "message": "", "data": { "ok": true } }
```

### 3.3 查询绑定

`GET /api/qqbot/lookup?subject=qq:123456789`

成功：

```json
{
  "success": true,
  "message": "",
  "data": {
    "bound": true,
    "user_id": 123,
    "username": "alice",
    "group": "default",
    "quota": 5000000
  }
}
```

未绑定：

```json
{ "success": true, "message": "", "data": { "bound": false } }
```

### 3.4 机器人代签到

`POST /api/qqbot/checkin`

请求：

```json
{ "subject": "qq:123456789" }
```

成功：

```json
{
  "success": true,
  "message": "",
  "data": {
    "success": true,
    "reason": "checked_in",
    "user_id": 123,
    "checkin_date": "2026-11-26",
    "quota_awarded": 10000,
    "quota_now": 5000000,
    "reward_expires_at": 0,
    "reward_expires_in_seconds": 0,
    "reward_permanent": true
  }
}
```

已签到：

```json
{
  "success": true,
  "message": "",
  "data": {
    "success": false,
    "reason": "already_checked_in",
    "user_id": 123,
    "checkin_date": "2026-11-26",
    "quota_awarded": 10000,
    "quota_now": 5000000
  }
}
```

未绑定：

```json
{
  "success": true,
  "message": "",
  "data": { "success": false, "reason": "not_bound", "message": "该 QQ 尚未绑定账号" }
}
```

签到关闭：

```json
{
  "success": true,
  "message": "",
  "data": { "success": false, "reason": "checkin_disabled", "message": "签到功能未启用" }
}
```

`reason` 取值：

| reason | 含义 | 机器人建议回复 |
|---|---|---|
| `checked_in` | 签到成功 | 签到成功，获得 X，当前余额 Y |
| `already_checked_in` | 今天已签到 | 今天已签过，日期 X，获得 Y |
| `not_bound` | 该 QQ 未绑定 | 先在网站生成绑定码，再发 `/绑定 123456` |
| `checkin_disabled` | 签到功能关闭 | 签到暂未开放 |
| `checkin_failed` | 其他失败 | 签到失败，稍后再试 |

### 3.5 签到状态 / 历史 / 奖励到期

`GET /api/qqbot/checkin/status?subject=qq:123456789&month=2026-11`

`month` 可选，默认当前月。

成功：

```json
{
  "success": true,
  "message": "",
  "data": {
    "user_id": 123,
    "subject": "qq:123456789",
    "checked_in_today": true,
    "checkin_date_today": "2026-11-26",
    "month": "2026-11",
    "month_records": [
      { "checkin_date": "2026-11-26", "quota_awarded": 10000 }
    ],
    "total_checkins": 12,
    "total_quota_awarded": 120000,
    "quota_now": 5000000,
    "reward_permanent": false,
    "limited_quota_total": 2000,
    "earliest_expires_at": 1795550000,
    "limited_grants": [
      {
        "amount": 10000,
        "remaining": 8000,
        "granted_at": 1795463600,
        "expires_at": 1795550000,
        "source": "checkin"
      }
    ]
  }
}
```

未绑定：

```json
{
  "success": true,
  "message": "",
  "data": { "success": false, "reason": "not_bound", "message": "该 QQ 尚未绑定账号" }
}
```

月份格式错误：`reason: "invalid_month"`。

## 4. 机器人命令建议

| 命令 | 调用 | 回复要点 |
|---|---|---|
| `/绑定 123456` | `POST /api/qqbot/bind` | 成功回账号名；失败按 400/码无效/过期/已使用 |
| `/解绑` | `POST /api/qqbot/unbind` | 成功回原账号 |
| `/我的绑定` | `GET /api/qqbot/lookup` | 未绑定提示绑定流程 |
| `/签到` | `POST /api/qqbot/checkin` | 按 reason 回复，区分成功/已签/未绑定/关闭 |
| `/签到状态 [YYYY-MM]` | `GET /api/qqbot/checkin/status` | 本月记录、总次数、总奖励、限时奖励到期 |

机器人侧不要自己推断“谁是谁”：必须使用事件里的用户级 `subject`，并原样传给 New API。群号、昵称、群名片都不能用于查找账号。

## 5. 兼容接口（旧机器人）

旧契约仍然可用，但仅用于过渡：

- `POST /bind/api/bot/bind` `{code,subject,kind,name,group}`
- `POST /bind/api/bot/unbind` `{subject}`
- `GET /bind/api/bot/lookup?subject=`
- `GET /bind/api/bot/stats`（返回 `{total,today,waiting,recent}`）

鉴权头为 `X-Bind-Token`，值必须等于同一个 `qqbot.token`。新接入请直接使用 `/api/qqbot/*`，不要再新增对 `/bind/*` 的依赖。`/bind/` 页面已下线，入口统一跳转到安全设置的自助绑定页（`/security` → 账号绑定 → QQ）。所有 `/bind/api/*` 路径只返回 JSON；未匹配的路径返回 JSON 404，绝不会把站点 HTML 页面当作接口结果返回给机器人。

## 6. 上线步骤

1. 机器人配置改为：
   - `base_url = https://api.krisphyn.cc`
   - `token = <qqbot.token>`
2. 确认 `qqbot.enabled = true`。
3. 先测 `/api/qqbot/lookup`，再测 `/签到`。
4. 旧 qqbind 服务已停止；绑定数据以 New API `users.qq_id` 为准。
5. token 轮换时，同时更新 New API 配置与机器人配置。