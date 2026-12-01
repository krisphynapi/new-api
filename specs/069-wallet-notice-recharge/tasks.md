# spec 069 · 任务与实施记录

> 状态：**已实施（公告与 3 秒确认合并到同一弹窗）** · 2026-10-13

## 配置项（`console_setting.*`，在「系统设置 → 控制台内容 → 充值提醒」里配置）
| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `recharge_notice` | string | `""` | 充值确认弹窗顶部提醒正文（空则不显示该块） |
| `recharge_notice_enabled` | bool | `true` | 总开关 |
| `recharge_countdown_seconds` | int | `3` | 确认按钮倒计时秒数（0 = 不等待） |

## 后端
- [x] `setting/console_setting/config.go`：加 3 个字段 + 默认值 + `GetRechargeNotice()`。
- [x] `controller/misc.go`（`/api/status`）：常驻返回 `recharge_notice_enabled` /
  `recharge_countdown_seconds`；`recharge_notice` **仅在启用时注入**（避免空占位）。
- [x] `controller/spec069_recharge_test.go`：默认值断言（倒计时 3、默认启用、正文空）。

## 前端
- [x] `payment-confirm-dialog.tsx`：新增 `notice` / `countdownSeconds` props；
  打开即倒计时、归零前 `AlertDialogAction` 禁用并显示「请阅读提醒（N）」；
  顶部渲染 `notice`（空则不渲染）。
- [x] `wallet/index.tsx`：从 `useStatus()` 读 `recharge_notice[_enabled]` /
  `recharge_countdown_seconds` 传入弹窗（**落点 = 用户点金额 → 去充值 → 选支付方式弹出的那个弹窗**）。
- [x] `features/auth/types.ts`：`SystemStatus` 补 3 个字段（data + 顶层）。
- [x] `system-settings`：`ContentSettings` 类型 / 默认值 / 新增 `recharge-section.tsx` 并注册到
  「控制台内容」分区导航。
- [x] i18n（en/zh）：`Please read the notice ({{count}})` / `Recharge Notice` 等 7 条。
- [x] 组件测试 `payment-confirm-dialog.test.tsx`：公告渲染 / 倒计时禁用→启用 / 0 秒不阻塞（3/3 PASS）。

## 验证
- [x] Go 单测 PASS；前端 vitest 3/3 PASS；类型检查新增 0 错误。
- [x] 只在「主动充值」路径生效，订阅/Creem 等其它弹窗不动（避免扩大范围）。
