# spec 073 · 访问令牌打通用户统计页

> 状态：**已实施** · 2026-10-14

## 一、老板需求（原文）
> 「这个页面呢，我希望我的**令牌也可以调用**，就是我的访问令牌」
> 「我们之前访问令牌什么的，**要支持我们最新加的东西**，包括我们渠道嘛……
>   包括**审计日志**的话，也需要有」

## 二、查清的机制（先看源码再动手）

访问令牌（PAT）对 dashboard 路由的规则表在
`middleware/access_token_routes.go::accessTokenRouteRules`：
- **Casbin 守卫的路由自动声明**（`router/channel-router.go::handlePermissionRoute`
  → `middleware.DeclareAccessTokenPermissionRoute`），scope = `"<resource>:<action>"`。
- **未声明的路由 = 直接拒绝**：`middleware/auth.go::enforceAccessTokenRoute`
  → `403 ACCESS_TOKEN_ROUTE_UNDECLARED`（fail-closed）。

**实测结论**：
| 老板要的 | 现状 |
|---|---|
| 渠道 | ✅ **已经通了** —— `/api/channel/*` 全走 `handlePermissionRoute`，scope 形如 `channel:sensitive_write`、`channel:secret_view` |
| 审计日志 | ✅ **已经通了** —— `GET /api/audit` 是 `handlePermissionRoute(..., authz.AuditRead, ...)` → `audit:read` |
| 用户统计页 | ❌ **不通** —— `GET /api/user/stats` 挂的是 `RootAuth()`（不走 Casbin），**没进规则表** → PAT 调必 403 |

更讽刺的是：`service/access_token_scope.go:130` 里**早就挂了一个 `user_stats` 资源**
（system 组、仅 root），但**全仓库只有它自己引用** —— 目录里能勾，路由却没接线，属于孤儿。

## 三、改动

`middleware/access_token_routes.go` 的静态规则表新增一行：

```go
"GET /api/user/stats": accessTokenScopeRule("user_stats:read"),
```

→ 从此：**root 创建的、带 `user_stats:read` 的访问令牌可以直接拉用户统计页**，
与浏览器会话行为一致（路由上的 `RootAuth` 仍然生效，所以只有 root 的令牌能拿到）。

## 四、验证
- 规则已入库（`grep user/stats` 命中）。
- 线上：匿名 `GET /api/user/stats` 仍 401（路由鉴权未放宽）；
  有 root 令牌时不再返回 `ACCESS_TOKEN_ROUTE_UNDECLARED`。
