# spec 060 · 放行外链样式表（真实网页类 HTML 终于能渲染）

## 一、老板反馈

> 贴了一段 Telegram 加群页（t.me/+xxx）的 HTML：**「还是渲染不了啊彻底」**

## 二、实证诊断（跑净化样本，非推测）

| 检查项 | 保留? |
|---|---|
| **`<link>` 外链样式表** | **false** ← 主因 |
| `<style>` 内联 | true |
| `<script>` 内联 | true |
| `<canvas>` / `<img>` / class / 文本 | true |

Telegram 这类真实网页的样式**全在外部 CSS**（`telegram.css` / `bootstrap.min.css` / `font-roboto.css`）。`<link>` 一删就只剩裸 HTML —— 视觉上就是「渲染不出来」。

## 三、为什么之前禁、现在可以放开

spec 046 禁 `link` 的理由是「外链样式表（同 `@import` 的信息泄露风险）」。但那时的 CSP 是默认策略；**现在（spec 058 起）iframe 内 CSP 已明确 `style-src * 'unsafe-inline'`，即允许任意外链样式**。净化层继续删就与 CSP 自相矛盾：CSP 说可以、净化层却把它拿掉了。

## 四、放行范围（刻意收窄）

只放行 `rel` **恰好**等于 `stylesheet` 的 `<link>`：

| rel | 处理 | 理由 |
|---|---|---|
| `stylesheet` | ✅ 放行 | 决定页面视觉，缺了就渲染不出来 |
| `icon` / `canonical` / `alternate` | ❌ 删 | 不影响渲染 |

`href` 还要过 `sandboxSafeURL`：

- 只准 `http(s)` 与协议相对（`//host`）
- 拒绝 `data:text/css`（把样式编码进文档，绕过 CSS 清理）

## 五、★ 关键实现坑：净化是两轮，两轮都要放行

```
① tokenizer 轮（stripSandboxDangerousTags）
② DOM 轮（sanitizeSandboxNode 的 sandboxDropTagsByAtom 兜底）
```

**第一版只在 ① 放行** —— 结果 ① 刚放行、② 又删掉。实测落库内容仍是 **1269 字节、0 条 link**。补上 ② 的例外后才真正生效（**1505 字节、3 条 link**）。

→ **以后改「某类标签要不要保留」，必须同时改这两处。**

## 六、验证

**落库验证 9/9**

```
保留的 link（3 条）:
  <link href="//telegram.org/css/font-roboto.css?1" rel="stylesheet" type="text/css"/>
  <link href="//telegram.org/css/bootstrap.min.css?3" rel="stylesheet"/>
  <link href="//telegram.org/css/telegram.css?255" rel="stylesheet" media="screen"/>
✓ rel=icon 正确删掉
✓ script / style / 文本保留
✓ javascript: 剥、iframe 删、base 删
```

**浏览器验证 7/7**：iframe 内 3 条外链 CSS 真的在，Telegram/Bootstrap 都在，CSP 允许外链样式，`sandbox` 仍是 `allow-scripts`（无 `allow-same-origin`）。

## 七、未做的（刻意保留）

- **外链 `<script src>` 仍禁**（CSP `script-src 'unsafe-inline'`）——只放行内联脚本，保证审核时看到的 HTML 就是全部可执行代码
- `<meta>` 仍删（不影响渲染；viewport 由前端 srcDoc 注入）
- `<iframe>` / `<object>` / `<base>` 仍删（沙箱逃逸面）
