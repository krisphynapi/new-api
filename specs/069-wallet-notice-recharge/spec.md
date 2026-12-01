# spec 069 · 钱包页公告位 + 充值前 3 秒确认提醒

> 状态：**待开工**（方案已定，落盘备查）

## 一、老板需求（原文）

> 「我希望在**钱包页面**能够有个地方**专门给我放公告**，我可以在**系统设置里面的那个什么控制台内容**那里设置」
> 「如果用户要充值，希望能**弹出一个弹窗，等待 3 秒之后才能确认**。那个确认的信息，我也能够调，
> 也是在**控制台内容**那里可以设置，就相当于是做一个小提醒」

## 二、已查清：落点

**「控制台内容」= `setting/console_setting/config.go` 的 `ConsoleSetting`**（配置键 `console_setting.*`）：

```go
ApiInfo / UptimeKumaGroups / Announcements / FAQ            (string, JSON 数组字符串)
ApiInfoEnabled / UptimeKumaEnabled / AnnouncementsEnabled / FAQEnabled  (bool)
```
→ **新配置项加在这里**，管理页会跟着出现（该设置走 `config.GlobalConfig` 通用机制）。

**充值确认弹窗已存在**：`web/src/features/wallet/components/dialogs/payment-confirm-dialog.tsx`
（Radix `AlertDialog`，两栏费用明细 + 确认/取消）→ **只需加倒计时与提醒文案**，不用新造弹窗。

**钱包页**：`web/src/features/wallet/`（`wallet-stats-card` / `recharge-form-card` /
`subscription-plans-card` / `affiliate-rewards-card` …）；另有可参考的公告面板
`features/dashboard/components/overview/announcements-panel.tsx`。

## 三、方案

### A. 钱包页「专门」公告位

**新增两个配置字段**（而不是复用现有 `Announcements`）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `wallet_notice` | string | 钱包页专属公告（支持多行文本） |
| `wallet_notice_enabled` | bool | 开关（默认 true，但内容为空时不渲染） |

**为什么新增而不是复用 `Announcements`**：老板说的是「**专门**给我放公告」——
即钱包页要能放**与首页系统公告不同**的内容（例如"充值前请确认收款方"这类钱包专属提示）。
复用的话两处只能同一份内容，表达不了这个意图。

**前端**：钱包页顶部加一张卡片（沿用项目 `bg-card rounded-lg border` 风格），
`wallet_notice` 为空或开关关闭 → **不渲染**（绝不出现空占位）。

### B. 充值前 3 秒确认提醒

**新增字段**：

| 字段 | 类型 | 说明 |
|---|---|---|
| `recharge_notice` | string | 弹窗里的提醒正文（可配） |
| `recharge_notice_enabled` | bool | 开关（默认 true） |
| `recharge_countdown_seconds` | int | 倒计时秒数，**默认 3**（可调成 0 表示不等待） |

**前端**（改 `payment-confirm-dialog.tsx`）：
1. 打开时启动倒计时，**确认按钮禁用**并显示「请阅读提醒（N）」这类文案
2. 倒计时归零才可点确认
3. 提醒正文取自 `recharge_notice`（空则不显示该块）
4. **只在"用户主动充值"路径加**（订阅购买等其它弹窗不动，避免扩大范围）

### C. 兜底口径（待老板确认）

- 倒计时秒数：**默认 3 秒**，做成可配（老板说"等待 3 秒"，但留可调余地）
- 提醒文案：**默认空**（不填就不显示），不硬编码文案

## 四、影响面

| 风险 | 处置 |
|---|---|
| 新增字段导致老配置反序列化异常 | 只加字段、不改既有字段；默认值安全（空/true） |
| 倒计时挡住用户 | 默认 3 秒；可配成 0 关闭 |
| 钱包页出现空占位 | 内容为空或开关关闭 → `return null` |

## 五、任务拆分

- T1 后端：`console_setting` 加 5 个字段 + 默认值
- T2 前端：钱包页公告卡片（空则不渲染）
- T3 前端：`payment-confirm-dialog` 倒计时 + 提醒文案
- T4 验证：Go 单测（配置读写）+ 组件测试（倒计时禁用/启用、空公告不渲染）
- T5 构建 + 上线 test → 生产 + 提交

---

# ★ 老板细化（2026-10-13 21:21）—— 需求 A 的落点改了

> 「关于钱包，我的需求是：**当用户输入或点击了一个金额，然后点击去充值，
> 选择微信或任何其他渠道时，能够跳出这个公告就可以**」

## 修正：公告不是"钱包页顶部的常驻卡片"，而是**充值流程里的一步**

### 原理解（作废）
~~钱包页顶部加一张常驻公告卡片~~

### 正确落点（实测流程）
```
钱包页 → 输入/点选金额 → 点「去充值」
      → 选择支付方式（微信 / 其它渠道）   ← ★ 就在这一步弹公告
      → 确认支付
```

**这正好与需求 B（充值前 3 秒确认）落在同一个弹窗** ——
也就是既有的 `web/src/features/wallet/components/dialogs/payment-confirm-dialog.tsx`。

### ★ 因此两个需求合并实现（比原先各做一套更简单、体验也更自然）

在 `payment-confirm-dialog.tsx` 里：

1. **顶部显示 `recharge_notice`**（老板在「控制台内容」里配的提醒正文）——
   这就是老板要的"跳出这个公告"
2. **确认按钮 3 秒倒计时**（`recharge_countdown_seconds`，默认 3，可配 0 关闭）
3. 倒计时期间按钮禁用，文案提示"请阅读提醒（N）"

**配置项因此简化为**（不再需要单独的 `wallet_notice` 常驻位）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `recharge_notice` | string | 充值弹窗里的公告/提醒正文（可配，空则不显示该块） |
| `recharge_notice_enabled` | bool | 开关（默认 true） |
| `recharge_countdown_seconds` | int | 倒计时秒数，**默认 3**（0 = 不等待） |

> 若老板日后仍想要"钱包页顶部常驻公告"，可再单独加 —— 但按本次表述，**只需弹窗这一处**。
