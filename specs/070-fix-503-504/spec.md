# spec 070 · 修复频繁出现的 503 / 504（nginx 层）

## 一、现象
老板反馈「**十分容易出现 503 和 504**」。实测 nginx access.log：
`503 = 5265 条`、`504 = 1277 条`，集中在 `POST /v1/chat/completions`。

## 二、诊断（两个**互相独立**的 nginx 配置问题）

### ① 503 的来源：限流太紧 + 状态码语义错
`conf.d/newapi-protection.conf:3`：

```nginx
limit_req_zone $binary_remote_addr zone=api_general:10m rate=20r/s;
```

`api.krisphyn.cc` 的 `location /` 里 `limit_req zone=api_general burst=40 nodelay;`

- **20 r/s + burst 40 对 API 客户端太紧** —— 站上真实调用方是 MonkeyCode / Cursor /
  Claude-Code / AsyncOpenAI / Go-http-client 这类**批量并发**的编程助手（access.log 的 UA 可见）
- **nginx 的 `limit_req_status` 默认就是 503** —— 超限时返回 503，
  但 503 语义是「服务不可用」，会让客户端误判并更激进地重试，形成恶性循环。

### ② 504 的来源：一个 `location =` 精确匹配**漏配了超时**
```nginx
location = /v1/chat/completions {     ← 精确匹配，独立于 location /
    if ($request_method = GET) { return 200 '{"object":"list"}'; }
    proxy_pass http://127.0.0.1:3012;
    proxy_set_header ...;
    # ★ 没有 proxy_read_timeout —— 一直在吃 nginx 默认的 60s
}
location / {                           ← 这个才有 600s
    proxy_read_timeout 600s;
}
```
`location =` **不会继承** `location /` 的配置。上游（new-api → 渠道）偶尔要 60s+
（出图类、上游重试 4 次），一超 60s nginx 就回 504（响应体正好是 **160 字节**的默认 504 页）。

## 三、修法

| # | 文件 | 改动 |
|---|---|---|
| ① | `conf.d/newapi-protection.conf` | `api_general` **20r/s → 100r/s**（真正的滥用交给 new-api 自己的限流） |
| ② | `sites-enabled/api.krisphyn.cc` | server 级加 **`limit_req_status 429`**（语义正确，客户端能区分） |
| ③ | 同上 | `location = /v1/chat/completions` 补 **`proxy_read_timeout/send_timeout 600s`** + `proxy_buffering off` + `proxy_http_version 1.1`（流式必需） |

备份：`/root/harden-backup-20261013/nginx-<ts>/`

## 四、验证
- `nginx -t` 通过、`systemctl reload nginx` OK
- **60 次并发压测（30×2 轮）→ 全部 401（无 key），未出现 503** ✅
- 单次请求 401 而非 503 ✅

## 五、★ 另外两个**独立**问题（不属于 nginx，需单独处理）

1. **new-api 自己返回的 503**：日志里大量
   `No available channel for model grok-4.6 under group auto (distributor)` /
   `No available channel for model qwen3.8-27b under group Unlimited`
   → 这是**模型/渠道/分组配置缺失**（该模型在该分组下没有可用渠道），要补渠道或下架模型入口。
2. **`AP` 渠道（#5）429**：`上游账号额度等待恢复` → 与 zcode 同类（上游额度问题），需加号。
3. **`happynationalday.krisphyn.cc` 上游 `127.0.0.1:6975` 没在监听**
   （6971-6974 在、6975 不在）→ 该站请求必然失败；且 nginx 报
   `conflicting server name "happynationalday.krisphyn.cc"`（有重复配置文件）。
