# spec 057 · 沙箱广告的「复制型交互」兜底（让纯 CSS+JS 的广告也能用）

## 一、需求（老板）

> （贴了一段纯 CSS 动画 + `<script>` 复制按钮的「公益中转」广告 HTML）
> 像这种还是渲染不了

## 二、诊断（已实测，不是猜的）

用探针跑了一遍 `SanitizeAdHTMLForSandbox`（输入 1529 字节 → 输出 1221 字节）：

| 检查项 | 净化前 | 净化后 | 结论 |
|---|---|---|---|
| `<style>` + `.copy` 等 CSS | 1 | **1** | ✅ CSS **全保留** |
| 「公益中转」等文案 | 2 | **2** | ✅ 文案**全保留** |
| `<button>` 元素 | 4 | **4** | ✅ 按钮**还在** |
| `class="copy"` | 2 | **2** | ✅ 类名保留 |
| `gcmod.bond` / 群号 | 3 / 2 | **3 / 2** | ✅ 内容保留 |
| **`<script>`** | 1 | **0** | ❌ **整块删除** |

### 结论：不是「渲染不了」，是「按钮点了没反应」

- **页面本身渲染正常**：配色、排版、按钮外观、文案全部都有
- **唯一失效的是「复制」按钮**：因为 iframe 用 `sandbox='allow-same-origin'`
  **不给 `allow-scripts`** → 浏览器**引擎级禁止** iframe 内任何脚本执行
- 这是 spec 046 的**刻意安全设计**：`allow-scripts` 会让用户提交的任意 JS 在
  页面里跑（能发网络请求、弹窗、占 CPU），是最大的攻击面

## 三、方案：保留沙箱（安全不动）+ 宿主侧「复制」兜底

### 核心思路

脚本禁不掉，但**「复制到剪贴板」这个动作可以在宿主页面做**——
不需要 iframe 内 JS。

1. **服务端**：净化时**先把 `data-copy` 的值抽出来**（现在是被连 `<script>` 一起删的），
   存到广告内容的一个旁路字段，或者直接在净化时保留 `data-copy` 属性
   （属性本身无害，只是数据）。
2. **前端**：`SandboxHtmlContent` 渲染前扫描 HTML 里的 `data-copy`，
   有则在 iframe **下方**渲染一行宿主侧工具条：
   `[复制 XXX] [复制 YYY]`，点击用 `navigator.clipboard` 复制。

### 为什么不做「注入脚本到 iframe」

`sandbox` 一旦给了 `allow-scripts` + `allow-same-origin` 的组合，
iframe 内的脚本就能拿到 `parent.document`（同源），等于**沙箱彻底失效**。
只给 `allow-scripts` 不给 `allow-same-origin` 虽然安全，
但那样 iframe 内的 `navigator.clipboard` 在多数浏览器会被拒（非安全上下文/无权限）。

→ **宿主侧兜底是唯一既安全又可达的方案。**

### 具体实现

**A. 前端 `ad-content.tsx`**

```tsx
// 从 HTML 里抽出所有 data-copy="xxx"，去重后返回
function extractCopyTargets(html: string): {label: string; value: string}[]

// SandboxHtmlContent 渲染时：
//   const copies = extractCopyTargets(content)
//   有则包一层，iframe 下面渲染 CopyBar
```

- 抽 `data-copy` 的值作为「复制什么」
- 抽按钮的**可见文本**（`>复制<` / `>加群咨询<`）作为「按钮标签」；
  拿不到就退回「复制」
- 宿主侧用一个 `<button>`，点击 `navigator.clipboard.writeText`，
  失败降级 `document.execCommand('copy')`
- 复制成功后按钮短暂变「已复制」（与广告自己设计的反馈一致）

**B. 服务端 `sanitize_ad_sandbox.go`**

现在 `data-copy` 之所以只剩 2 个，是因为另外 2 个在 `<script>` 里被连块删了。
`<body>` 里的 2 个是**保留的**（属性不在黑名单）—— 所以**服务端不用改**。

→ 但要在文档注释里写明：`data-copy` 这类「声明式交互」是刻意放行的，
  配套前端兜底。（避免后人"清理无用属性"时误删）

**C. 通用化（不只 data-copy）**

老板后面可能上传别的交互型广告（`data-href` 跳转、`data-tel` 拨号等）。
本轮**只做 `data-copy`**（YAGNI）—— 等真有第二种需求再加，
避免现在猜一堆没人用的属性。

## 四、验收标准

1. 贴入「公益中转」那段 HTML，**样式与文案渲染正常**（本来就有）
2. iframe **下方出现「复制」工具条**，含「复制 345994931」与
   「复制 https://gcmod.bond/register?aff=ZZ5c」
3. 点工具条按钮 → 剪贴板拿到正确内容 → 按钮短暂显示「已复制」
4. iframe **仍然不给 `allow-scripts`**（安全不降级，E2E 断言）
5. 无 `data-copy` 的普通 HTML 广告**不渲染工具条**（不干扰）
6. `go vet` / `tsgo` / `bun build` rc=0
7. ★ 先 `bun build` 再 `go build`；打镜像 `--no-cache`
8. ★ **生产 `new-official` 不动**

## 五、影响面

- 前端 1 个文件（`ad-content.tsx`）新增提取函数 + 工具条组件
- 服务端**零改动**（`data-copy` 本就保留）
- 无 DB 迁移、无 option 变更、无新接口
- 安全等级**不降级**（iframe 仍无 `allow-scripts`）
