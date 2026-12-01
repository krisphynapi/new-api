# spec 058 · 广告 HTML 全效果（开脚本但不伤服务器）+ 公告去 500 限制

## 一、需求（老板）

> 要能够就是说像我访问一个真实的HTML一样，就是什么效果都有，
> 但是不要伤到我们的服务器。
> 还有一个点就是公告不是可以放HTML吗？能不能让它没有那个 500 字符的限制

## 二、方案决策（我拍板：方案 A）

### 为什么是这个方案

老板要「像真实访问一样全效果」——当前唯一缺的就是 **JS 被禁**
（spec 046 刻意不给 `allow-scripts`）。要开，但必须选对档位。

**关键安全原理（决定档位的根本原因）**：

| sandbox 组合 | 含义 | 危险度 |
|---|---|---|
| `allow-same-origin` 单独 | 禁脚本；iframe 与宿主**同源** | 安全（现状） |
| `allow-scripts` 单独 | 能跑脚本；但 iframe 是 **opaque origin** | **可控** ← 选它 |
| `allow-scripts` + `allow-same-origin` | 脚本能跑 **且** 同源 | **致命**（可读 parent DOM、偷 cookie） |

→ 只给 `allow-scripts` 时，iframe 拿不到 `parent.document`、读不到宿主
`localStorage`、也带不上我们的 Cookie。这就是「脚本随便跑，但碰不到我们」。

### 但「不伤服务器」还要管网络出口

脚本能跑之后，最现实的伤害是**打我们自己的接口**（CSRF、刷接口、放大攻击）。
所以**在 iframe 内注入 CSP**：

```
default-src 'none';
img-src * data: blob:;        允许图片（广告本来就要图）
style-src * 'unsafe-inline';  允许样式（内联 + 外链字体等）
script-src 'unsafe-inline' 'unsafe-eval';  允许内联脚本（不引外链 JS）
font-src * data:;
media-src * data: blobs;
connect-src 'self';           ★ 只允许同源（iframe 的 self = opaque），
                              → 实际上**禁止一切 fetch/XHR 外联**
frame-src 'none';             禁止再嵌套 iframe（逃逸面）
object-src 'none';
base-uri 'none';
form-action 'none';           ★ 禁止表单提交（防钓鱼 POST）
```

**这一条最关键**：`connect-src` 收紧后，广告 JS **发不出任何网络请求**，
也就无法用它去打我们的 API。纯前端交互（复制/轮播/动画/计算）全部保留。

### 具体实现

**A1. 前端 `ad-content.tsx`**
- iframe `sandbox='allow-scripts'`（**去掉 `allow-same-origin`**）
- `srcDoc` 的 `<head>` 里注入上面那段 CSP `<meta>`
- **高度自适应会失效**（跨源读不到 `contentDocument.scrollHeight`）
  → 改用 `postMessage` 方案：向 iframe 注入一小段测量脚本，
  它 `postMessage` 报告高度，宿主监听。这是跨源 iframe 的标准做法。
  - 注意：这段测量脚本是我们**注入**的，不是用户内容；
    用户自己的脚本仍受 CSP 约束。

**A2. 净化策略调整（服务端）**
- 现在 `isSandboxDroppedTag` 把 `<script>` **连内容一起删**。
  开了脚本之后，应该**保留 `<script>`**（这正是「全效果」的核心）。
- 但**保留 ≠ 不设防**：CSP 已经把网络出口和宿主访问都封了。
- `allow-scripts` 模式下的净化改为：只删**真正逃逸沙箱**的标签
  （`iframe` / `frame` / `object` / `embed` / `base` / `link`），
  `<script>` 放行。

**B. 公告去 500 限制**
- 后端 `setting/console_setting/validation.go:181`
- 前端 `web/src/features/system-settings/content/announcements-section.tsx:87`
- 改为**宽松上限**（后端 100000、前端同步），而不是完全无限制 ——
  完全无上限会让 option 值无限膨胀（`options` 表是 text，但加载进内存的）
- `extra` 的 100 字符同步放宽到 2000

## 三、验收标准

1. 广告 HTML 里 `<script>` **能执行**（用带复制按钮的样本验证：
   点按钮真正复制成功 —— 不再依赖 spec 057 的宿主兜底）
2. iframe `sandbox` **只有 `allow-scripts`**，**绝无 `allow-same-origin`**
3. iframe 内 `srcdoc` **含 CSP meta**，且 `connect-src` 被收紧
4. **广告脚本打不到宿主**：`window.parent.document` 抛出/为 null
5. **广告脚本打不到我们的 API**：`fetch('/api/status')` 被 CSP 拦截
6. 纯 CSS 动画广告（老板早先那段「彩虹律动」）仍正常
7. 公告可保存 > 500 字符内容（前后端都放行）
8. `go vet` / `tsgo` / `bun build` rc=0
9. ★ 先 `bun build` 再 `go build`；打镜像 `--no-cache`
10. ★ **生产 `new-official` 不动**

## 四、影响面

- 后端 1 个文件（净化白名单调整）+ 1 个文件（公告校验上限）
- 前端 2 个文件（iframe sandbox/CSP/高度测量、公告 zod）
- **安全模型变化**：从「禁脚本」→「脚本可跑但隔离」。
  这是**有意的放宽**，配套 CSP 与 sandbox 组合做补偿控制。
- 无 DB 迁移、无新接口
