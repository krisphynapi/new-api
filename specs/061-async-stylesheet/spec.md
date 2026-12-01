# spec 061 · 外链样式表异步化（修复「外链 CSS 不可达时整条广告空白」）

## 一、老板反馈

> 「有几个问题，首先第一个 **HTML 怎么又没有渲染出来**？」（明确指出：**问题都在测试服**）

测试服上 `overview` 广告位挂的是 `spec060 外链CSS渲染验证`（id 96，内含 3 条
`//telegram.org/css/*.css` 外链样式表）。打开页面 —— **整块广告是空白的**。

## 二、实证诊断（浏览器复现 + 变量分离，非推测）

同一段广告内容（1505 字节），在无头 Edge 里跑 `SandboxHtmlContent` 的
srcDoc 构造逻辑，逐个变量对照：

| 变体 | iframe body 字节 | 内容可见? |
|---|---|---|
| 无包装（link 隐式落到 `<head>`） | 879 | ✅ |
| **有包装（link 落在 `<body>`）＝线上现状** | **348** | ❌ **后面全丢** |
| 去掉全部 `<link>` | 1268 | ✅ |
| `<link href>` 换成可达地址 | 1493 | ✅ |

网络日志的关键证据：

```
REQ http://telegram.org/css/font-roboto.css?1      ← 只有请求
REQ http://telegram.org/css/bootstrap.min.css?3
REQ http://telegram.org/css/telegram.css?255
(没有任何 RES —— 请求永远不返回)
```

**根因**：`<link rel="stylesheet">` 是「阻塞渲染的样式表」。当它位于
`<body>` 内、且请求一直挂起时，**HTML 解析器会停在它后面** —— 后续所有
节点（包括全部可见 div）永远不被解析，于是 iframe 一片空白。

我们的 srcDoc 模板是

```
<!DOCTYPE html><html><head>…CSP…</head><body>${content}…</body></html>
```

广告内容自带的 `<link>` 因此落在 **body** 里。而 spec 046 时代 `<link>` 被
净化层删掉，所以**看不见这个坑**；spec 060「放行外链样式表」把它放进 body
后，就变成「外链一挂 → 整条广告空白」。

→ 这也解释了**为什么只有测试服出问题**：生产 `new-official` 仍跑 10-11 的
旧镜像（`newapi-test:adslot`，二进制里 `isStylesheetLink` 计数 = 0，会把
`<link>` 删掉），所以生产只会「没样式但有内容」。测试服跑 spec060 才有此回归。

## 三、修法

把广告内容里的 stylesheet link 在**渲染时**改写成**异步样式表**：

```html
<link rel="stylesheet" href="…" media="print" onload="this.media='all'">
```

- `media="print"` ⇒ 当前媒体不匹配，浏览器**不把它当阻塞资源**，解析器不再停
- 加载完成后 `onload` 切回 `all` ⇒ 样式照常生效
- 外链不可达时 `onload` 不触发，但**内容已经渲染出来了**（只是没样式）

实测（同一段内容）：

| 方案 | body 字节 | 可见? |
|---|---|---|
| 现状 | 348 | ❌ |
| link 移入 `<head>` | 75 | ❌ 更糟 |
| **link 异步化（本方案）** | **1606** | ✅ |

### 为什么在前端做、而不是在净化层做

净化只在**投递时**发生；站上存量广告（id 95/96 等）的内容早已落库、`<link>`
原样存着。**只有渲染时改写才能立刻修好存量广告**，不必让广告主重新提交。

### 安全性不变

- 只改 `<link>` 的属性，不动 `href`
- iframe 沙箱（无 `allow-same-origin`）、iframe 内 CSP（`style-src * 'unsafe-inline'`
  本就允许外链样式）均未放宽
- `onload` 是**我们**注入的（不是用户内容），受同一份 CSP 的 `script-src 'unsafe-inline'` 约束
- 仅放行 `rel` 恰好为 `stylesheet` 的 link；`icon` / `preload` / `preconnect`
  等不阻塞渲染的 link 一律不动

## 四、改动清单

| 文件 | 改动 |
|---|---|
| `web/src/features/ads/components/ad-content.tsx` | 新增 `deferStylesheetLinks()`；`SandboxHtmlContent` 的 srcDoc 用 `deferStylesheetLinks(content)` 替代 `content` |
| `web/src/features/ads/components/__tests__/defer-stylesheet.test.ts` | 单测：只改 stylesheet、保留其余 link、去重 media、处理自闭合 |

## 五、验证

1. **单测**：`vitest run` 全绿
2. **管线实测**（无头 Edge + 测试服真实广告内容）：body 348 → **1606**，
   `KrisphynAPI` / `Join Group` 均可见
3. **端到端**：测试服 `/api/ad/slots?placement=overview` 内容经修复管线渲染成图

## 六、不做的事

- **不**在净化层重新删掉 `<link>`（那会退回 spec060 修好的「真实网页没样式」问题）
- **不**把 link 搬进 `<head>`（实测更糟：head 的 pending stylesheet 会阻塞后续脚本执行）
- **不**给广告内容做服务端 CSS 代理（引入 SSRF 面，收益不成正比）
