# spec 046 —— 广告 HTML 沙箱渲染 + 敏感词库 + 到期通知/清理 + 广告位容量

> 状态：已批准（老板「继续」= 采纳三项推荐默认）
> 基线：`/projects/new-api` @ `krisphyn`，HEAD `dc35f9870`
> 验证：S2 `test` 容器（3013）；生产 `new-official` 不动

## 老板需求

1. **复杂/动态 HTML 渲染不出来**（例：纯 CSS 动画的「彩虹律动」页面）
2. **敏感词库**：每行一个；审核时命中任一条 → 直接拒绝
3. **快到期通知用户**；不续期则**自动删除**；说明信息**可调**
4. **广告位容量上限**：达上限后不再接收
5. 相关说明文案要能调整

## 老板拍板（三项默认）

| # | 决策 |
|---|---|
| 1 | HTML 渲染 = **iframe 沙箱**（无 `allow-scripts`，CSS 全放行） |
| 2 | 到期默认**仅下架**，可配置切换为真删 |
| 3 | 敏感词**提交即拦**，审核再兜一层 |

## 一、M1 HTML 沙箱渲染（核心）

### 根因
`common/sanitize_html.go` 把 `atom.Style` 列入 `adHTMLDropTags`（连内容丢弃），
且属性过滤里 `name == "style"` 直接 `continue`。纯 CSS 广告被清成空壳。

### 改法
| 层 | 变更 |
|---|---|
| 服务端 | 新增 `common.SanitizeAdHTMLForSandbox`：**黑名单式**——只剥离 `<script>`/`on*`/`javascript:`/`@import`/`expression(`/`-moz-binding`/危险 `url()` 协议；**保留 `<style>`、`style`、`class`、`svg`、`@keyframes`、`@media`** |
| 前端 | `ad-content.tsx` 的 html 分支改为 `<iframe sandbox="allow-same-origin" srcdoc>`；高度自适应 |
| 配置 | `ad_setting.html_render_mode`：`sandbox`（默认）/ `strict`（旧白名单）；可回退 |
| 兼容 | 旧数据（已被严格净化过的）在 sandbox 模式下正常显示 |

### 安全论证（写进代码注释）
- `sandbox` **不含 `allow-scripts`** → iframe 内 JS 一律不执行（浏览器强制）。
- `allow-same-origin` 仅让 iframe 能读自身 `document` 高度做自适应；**没有 `allow-scripts` 时
  无法与父页通信**（`postMessage` 也需要脚本），因此不构成逃逸面。
- CSS 不能执行脚本。`url(javascript:...)` 现代浏览器已忽略，仍在黑名单里显式剥离。
- `@import` 会导致外链请求（信息泄露 / 打点）→ 剥离。
- `expression(`（老 IE）、`-moz-binding`（老 FF）→ 剥离。

## 二、M2 敏感词库

| 项 | 内容 |
|---|---|
| 配置 | `ad_setting.sensitive_words`（多行文本，每行一个词） |
| 归一 | 全角→半角、去零宽字符、转小写 |
| 通配 | `*` 前缀/后缀/中缀（如 `*赌博*`、`发票*`） |
| 范围 | 标题 + 正文（HTML 先剥标签取纯文本）+ 标签 |
| 时机 | `SubmitAdvertisement` 命中 → 直接返回错误并指出命中词；`AdminReviewAd` 通过前兜底复查 |
| 审计 | `ad.reject_sensitive`（记录命中词） |
| 接口 | `PUT /api/ad/admin/sensitive-words`；`GET /api/ad/admin/sensitive-words` |

## 三、M3 到期通知

| 项 | 内容 |
|---|---|
| 配置 | `ad_setting.expire_notice_days`（默认 `3,1`，逗号分隔多档） |
| 字段 | `advertisements.notified_days`（varchar，记录已通知档位，如 `3`） |
| 任务 | 新 `service/ad_maintenance.go`，每小时（`StartAdMaintenance`），仅主节点 |
| 动作 | 扫未过期、`expire_at` 落在某档窗口内、该档未通知过 → 站内信 + 邮件 |
| 文案 | `ad_setting.expire_notice_subject` / `expire_notice_body`（支持 `{{title}}` `{{days}}` `{{expire_at}}`） |

## 四、M4 逾期清理

| 项 | 内容 |
|---|---|
| 配置 | `ad_setting.expire_action` = `offline`（默认）/ `delete`；`ad_setting.expire_grace_days`（默认 0） |
| 动作 | `expire_at + grace < now` → 按配置置 `AdStatusOffline` 或删除（连带清封面图） |
| 通知 | 宽限期 >0 时，进入宽限期先发「即将删除」通知（复用 M3 机制） |
| 审计 | `ad.expired_offline` / `ad.expired_removed` |

## 五、M5 广告位容量

| 项 | 内容 |
|---|---|
| 配置 | `AdPlacement.Capacity`（int，0=不限；默认游乐场 3 / 概况 3 / 看板 2 / 广告页 2 / 密钥 2 / 钱包 2） |
| 判定 | `CountActiveAdsByPlacement` 统计「已通过 + 未过期」条数 |
| 拦截 | 提交时任一选中位置已满 → 拒绝，提示「<位置名> 已满（n/m）」 |
| 前端 | 提交表单里已满的位置**灰掉不可选**并显示 `n/m`；`GET /api/ad/placements` 返回 `used` / `capacity` |
| 说明文案 | `AdPlacement.Note` 已存在 → 改为可在广告位配置卡编辑（原来只读展示） |

## 六、验证计划

1. `go build` / `go vet` rc=0
2. **XSS 载荷单测**（M1 关键）：`<script>`、`<img onerror>`、`javascript:` href、
   `@import`、`expression()`、`<svg/onload>`、`<iframe>` 全部应被剥离；
   `<style>` + `@keyframes` + 内联 `style` 应**保留**
3. 敏感词单测：全角/零宽/通配/大小写
4. `tsgo -b` / `bun run build` rc=0
5. API E2E：敏感词拦截、容量拦截、位置 used/capacity、到期任务（用改数据方式触发）
6. 无头浏览器：**上传老板那段「彩虹律动」HTML → 断言 iframe 渲染 + 动画元素存在**
7. commit + push GitCode
