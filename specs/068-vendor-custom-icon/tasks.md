# spec 068 · 任务与实施记录

> 状态：**已实施（方案 A：上传图片 + 保留 lobe 图标）** · 2026-10-13

## 方案 A 落地

### 后端
- [x] `controller/vendor_icon.go`（新）
  - `POST /api/vendors/icon`：AdminAuth + **controller 内要求 root**（`c.GetInt("role") < common.RoleRootUser` → 403）；
    multipart 字段 `icon`；复用头像那套安全链（magic bytes 嗅探 PNG/JPEG/GIF → ≤5MB →
    DecodeConfig 尺寸校验（≤4096px、≤24M 像素）→ **重编码 PNG** → 存 `/data/vendor-icons/<32hex>.png`）；
    返回 `data.icon = /api/vendor/icon/<32hex>`，由前端写入 `vendors.icon`。
  - `GET /api/vendor/icon/:name`：公开读，只接受 32 位 hex 名（防穿越），带 ETag/304 + nosniff。
- [x] `router/api-router.go`：注册上述两条路由（GET 公开区、POST 在 vendors 管理组）。
- [x] `controller/vendor_icon_test.go`：非 root 403 / 伪装文件 400 / PNG 200+32hex+落盘 /
  路径穿越 404 / 缺失 404。

### 前端
- [x] `web/src/lib/lobe-icon.tsx`：值匹配 `^(https?://|/)` → 渲染 `<img>`，否则走原有 lobe 逻辑
  （**向后兼容既有 15 条 lobe 图标数据，零改动**）。
- [x] `web/src/components/lobe-icon-field.tsx`：`usesCustom` 时增加「上传自定义图标」按钮
  （隐藏 file input + 上传中态 + toast），上传成功后 `onChange(/api/vendor/icon/<hex>)`。
- [x] i18n（en/zh）：`Upload custom icon` / `PNG / JPG / GIF, up to 5MB` / `Custom icon uploaded` /
  `Upload failed`。

### 验证
- [x] Go 单测 5/5 PASS（`go test ./controller/ -run VendorIcon`）。
- [x] 前端类型检查：本次改动新增 0 个 TS 错误（既有 2 个在 `billing-expression.test.ts`，clean tree 同样失败）。
- [x] 线上：`GET /api/vendor/icon/<bad>` 404（非 404 说明路由缺失）→ 见部署记录。

### 影响面 / 回归
- 既有 lobe 图标数据不受影响（渲染分支向后兼容）。
- 渠道/供应商管理页、排行榜、模型榜三处图标同源渲染，改一处全站生效。
