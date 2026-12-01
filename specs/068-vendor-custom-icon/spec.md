# spec 068 · 供应商图标自定义

> 状态：**待老板确认口径**

## 一、老板需求

> 「我希望我们供应商的图标可以自定义」

## 二、现状（已查清）

- `vendors` 表**已有 `icon` 字段**（`varchar`），存的是 **lobe-icons 的图标名**：
  `DeepSeek.Color` / `Zhipu.Color` / `AgnesAI` / `Grok` / `XiaomiMiMo` …
- 前端 `web/src/lib/lobe-icon.tsx` → `getLobeIcon(name, size)`
  - 走 `@lobehub/icons` 动态加载
  - **已经内置了几个"自定义"图标**的写法：`assets/brand-icons/sglang.svg`、
    `assets/custom/icon-sub2api`（说明「非 lobe 图标」这条路已经趟通过）
- `web/src/components/lobe-icon-field.tsx` 是图标选择器：
  - 基于 `Combobox`，**已开 `allowCustomValue`**（可以手输一个自定义 key）
  - 选项来自 `getLobeIconNames()`

**所以现在能做的**：从内置列表里挑，或手输一个**已内置的自定义 key**（如 `sglang`）。
**做不到的**：上传**自己的图片**（我们供应商的真实 logo），或用**外链 URL**。

## 三、待老板确认的口径（二选一或都要）

| 方案 | 说明 | 优劣 |
|---|---|---|
| **A · 上传图片**（推荐） | 后台传图 → 服务端安全处理（magic bytes + 尺寸 + 重编码 PNG + 随机文件名）→ 存 `/data/new-api-data/vendor-icons/` | ✅ 不依赖外部；可复用广告图片/头像那套安全链；❌ 要加接口+存储 |
| **B · 填外链 URL** | `icon` 字段直接存 `https://…/logo.png`，前端 `<img>` | ✅ 零存储；❌ 有 SSRF/隐私（会向第三方发起请求）、图挂了裂图 |

**我建议 A**（与既有图片安全链一致），并且**保留 lobe 图标**：`icon` 值若是 URL/文件名 → 渲染图片，
否则当 lobe 名 → 走 `getLobeIcon`（**向后兼容现有 15 条数据**，一个字都不用改）。

## 四、方案（按 A 设计）

### 后端
1. `vendors.icon` 语义扩展：`lobe:<name>` / 裸名 = lobe 图标；`/api/vendor/icon/<file>` = 自定义图片
2. 新增 `POST /api/vendor/icon`（root only）：复用广告图片的校验链
   （magic bytes 白名单 + ≤2MB + 尺寸上限 + **重编码为 PNG** + 随机 32hex 文件名）
3. 新增 `GET /api/vendor/icon/:name` 静态出口（带回 referrer-policy）

### 前端
1. `lobe-icon.tsx`：加「值像图片路径 → 渲染 `<img>`」分支
2. `lobe-icon-field.tsx`：加「上传自定义图标」按钮 + 预览 + 清除
3. i18n 文案（中英）

### 验证
- 上传 PNG/JPG 成功、伪装文件（改扩展名的 exe）被拒、>2MB 被拒
- 上传后：排行榜/模型榜/供应商管理页 三处图标都换成新图
- **回归**：现有 15 条 lobe 图标全部不受影响
