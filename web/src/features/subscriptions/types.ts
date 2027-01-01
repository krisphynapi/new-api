/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { z } from 'zod'

// ============================================================================
// Subscription Plan Schema & Types
// ============================================================================

export const subscriptionPlanSchema = z.object({
  id: z.number(),
  title: z.string(),
  subtitle: z.string().optional(),
  price_amount: z.number(),
  currency: z.string().default('USD'),
  duration_unit: z.enum(['year', 'month', 'day', 'hour', 'custom']),
  duration_value: z.number(),
  custom_seconds: z.number().optional(),
  quota_reset_period: z.enum(['never', 'daily', 'weekly', 'monthly', 'custom']),
  quota_reset_custom_seconds: z.number().optional(),
  enabled: z.boolean(),
  sort_order: z.number(),
  allow_balance_pay: z.boolean().optional().default(true),
  allow_wallet_overflow: z.boolean().optional().default(true),
  max_purchase_per_user: z.number(),
  // spec 221：standard = 按量套餐；priority_pass = 优先通行证（只给排队优先级）
  plan_type: z
    .enum([
      'standard',
      'priority_pass',
      'metered_token',
      'concurrency_day_pass',
    ])
    .optional()
    .default('standard'),
  meter_group: z.string().optional(),
  meter_models: z.string().optional(),
  meter_token_total: z.number().optional(),
  concurrency_group: z.string().optional(),
  concurrency_per_unit: z.number().optional(),
  max_quantity_per_order: z.number().optional(),
  priority_enabled: z.boolean().optional().default(true),
  priority_value: z.number().optional().default(100),
  total_amount: z.number(),
  upgrade_group: z.string().optional(),
  downgrade_group: z.string().optional(),
  stripe_price_id: z.string().optional(),
  creem_product_id: z.string().optional(),
  waffo_pancake_product_id: z.string().optional(),
  // spec 260：按支付方式覆盖价格（JSON 字符串，余额支付仍用 price_amount）
  payment_prices: z.string().optional(),
  // spec 313：购买资格门槛规则（JSON 字符串，空 = 不限制）
  purchase_eligibility: z.string().optional(),
})

export type SubscriptionPlan = z.infer<typeof subscriptionPlanSchema>

// spec 313 购买资格规则；Krisphyn spec 331 扩展为「指标 × 范围 × 时间窗口」组合。
export type PurchaseEligibilityRuleType =
  | 'group_quota'
  | 'registered_days'
  | 'paid_orders'
  | 'group_tokens'
  | 'group_requests'
  | 'total_quota'
  | 'total_tokens'
  | 'total_requests'
  | 'model_quota'
  | 'model_tokens'
  | 'model_requests'
  | 'quota_balance'
  | 'active_days'
  | 'token_count'
  | 'topup_amount'
  | 'invited_users'

export type PurchaseEligibilityMatch = 'all' | 'any'

/** 需要选分组的规则类型。 */
export const GROUP_SCOPED_RULE_TYPES: PurchaseEligibilityRuleType[] = [
  'group_quota',
  'group_tokens',
  'group_requests',
]

/** 需要填模型名的规则类型。 */
export const MODEL_SCOPED_RULE_TYPES: PurchaseEligibilityRuleType[] = [
  'model_quota',
  'model_tokens',
  'model_requests',
]

/** 属于「用量」类、支持时间窗口的规则类型。 */
export const USAGE_RULE_TYPES: PurchaseEligibilityRuleType[] = [
  ...GROUP_SCOPED_RULE_TYPES,
  'total_quota',
  'total_tokens',
  'total_requests',
  ...MODEL_SCOPED_RULE_TYPES,
]

/** 支持时间窗口（window_hours）的规则类型：用量类 + 充值金额 + 邀请人数。 */
export const WINDOWED_RULE_TYPES: PurchaseEligibilityRuleType[] = [
  ...USAGE_RULE_TYPES,
  'topup_amount',
  'invited_users',
]

export type EligibilityRangeType =
  | 'all'
  | 'recent'
  | 'week'
  | 'month'
  | 'custom'

export type EligibilityOperator = 'gte' | 'gt' | 'eq' | 'lte' | 'lt'

export const ELIGIBILITY_OPERATORS: EligibilityOperator[] = [
  'gte',
  'gt',
  'eq',
  'lte',
  'lt',
]

export const ELIGIBILITY_RANGE_TYPES: EligibilityRangeType[] = [
  'all',
  'recent',
  'week',
  'month',
  'custom',
]

export interface PurchaseEligibilityRule {
  type: PurchaseEligibilityRuleType
  group?: string
  model?: string
  window_hours?: number
  range?: EligibilityRangeType
  window_unit?: 'hour' | 'day'
  range_start?: number
  range_end?: number
  op?: EligibilityOperator
  min: number
  max?: number
  not?: boolean
}

export interface PurchaseEligibilityFailure {
  type: PurchaseEligibilityRuleType
  group?: string
  model?: string
  min: number
  max?: number
  current: number
  message: string
}

export interface PurchaseEligibilityResult {
  eligible: boolean
  failures: PurchaseEligibilityFailure[]
}

export interface PurchaseEligibilityConfig {
  match: PurchaseEligibilityMatch
  rules: PurchaseEligibilityRule[]
}

/** 把套餐上的资格 JSON 解析成规则数组；非法内容按「无规则」处理。 */
export function parsePurchaseEligibilityRules(
  raw?: string | null
): PurchaseEligibilityRule[] {
  if (!raw || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as { rules?: unknown }
    if (!Array.isArray(parsed.rules)) return []
    return parsed.rules
      .filter(
        (item): item is Record<string, unknown> =>
          !!item && typeof item === 'object'
      )
      .map((item) => {
        // 旧版形状必须原样保留（含 group: ''），否则既有单测与表单默认值会对不上。
        const rule: PurchaseEligibilityRule = {
          type: (item.type as PurchaseEligibilityRuleType) ?? 'registered_days',
          group: typeof item.group === 'string' ? item.group : '',
          min: Number(item.min) || 0,
        }
        if (typeof item.model === 'string') rule.model = item.model
        if (item.window_hours !== undefined) {
          rule.window_hours = Number(item.window_hours) || 0
        }
        if (typeof item.range === 'string') {
          rule.range = item.range as EligibilityRangeType
        }
        if (item.window_unit === 'hour' || item.window_unit === 'day') {
          rule.window_unit = item.window_unit
        }
        if (item.range_start !== undefined) {
          rule.range_start = Number(item.range_start) || 0
        }
        if (item.range_end !== undefined) {
          rule.range_end = Number(item.range_end) || 0
        }
        if (typeof item.op === 'string') {
          rule.op = item.op as EligibilityOperator
        }
        if (item.max !== undefined) rule.max = Number(item.max) || 0
        if (item.not === true) rule.not = true
        return rule
      })
  } catch {
    return []
  }
}

/** 读取顶层匹配方式，非法值按 all 处理。 */
export function parsePurchaseEligibilityMatch(
  raw?: string | null
): PurchaseEligibilityMatch {
  if (!raw || !raw.trim()) return 'all'
  try {
    const parsed = JSON.parse(raw) as { match?: unknown }
    return parsed.match === 'any' ? 'any' : 'all'
  } catch {
    return 'all'
  }
}

/** 把规则数组序列化成套餐上的资格 JSON；空规则返回空字符串。 */
export function serializePurchaseEligibilityRules(
  rules?: PurchaseEligibilityRule[] | null,
  match: PurchaseEligibilityMatch = 'all'
): string {
  const cleaned = (rules ?? [])
    .filter((rule) => rule && rule.type)
    .map((rule) => {
      const out: Record<string, unknown> = {
        type: rule.type,
        min: Number(rule.min) || 0,
      }
      const isGroup = GROUP_SCOPED_RULE_TYPES.includes(rule.type)
      const isModel = MODEL_SCOPED_RULE_TYPES.includes(rule.type)
      // 旧行为：仅 group_quota 带 group；registered_days / paid_orders 不带。
      // 新规则里同样只有分组类带 group，其余保持干净。
      if (isGroup) {
        out.group = rule.group ?? ''
      }
      if (isModel) out.model = rule.model ?? ''
      // 时间范围：新版 range/window_unit/window_hours/自定义区间，所有「支持窗口」的规则都带。
      if (WINDOWED_RULE_TYPES.includes(rule.type)) {
        const range = rule.range
        if (range && range !== 'all') out.range = range
        if (!range && (rule.window_hours ?? 0) > 0) {
          // Legacy rules without a range count the last N hours.
          out.window_hours = rule.window_hours
        } else if (range === 'recent') {
          out.window_hours = Number(rule.window_hours) || 0
          out.window_unit = rule.window_unit === 'day' ? 'day' : 'hour'
        } else if (range === 'custom') {
          if (rule.range_start) out.range_start = Number(rule.range_start) || 0
          if (rule.range_end) out.range_end = Number(rule.range_end) || 0
        }
      }
      // 比较运算符（非默认 gte 才带）
      if (rule.op && rule.op !== 'gte') out.op = rule.op
      if (rule.max) out.max = Number(rule.max) || 0
      if (rule.not) out.not = true
      return out
    })
  if (cleaned.length === 0) return ''
  return JSON.stringify({
    ...(match === 'any' ? { match: 'any' } : {}),
    rules: cleaned,
  })
}

export interface PlanRecord {
  plan: SubscriptionPlan
}

// ============================================================================
// User Subscription Schema & Types
// ============================================================================

export const userSubscriptionSchema = z.object({
  id: z.number(),
  user_id: z.number(),
  plan_id: z.number(),
  status: z.string(),
  source: z.string().optional(),
  start_time: z.number(),
  end_time: z.number(),
  amount_total: z.number(),
  amount_used: z.number(),
  meter_token_used: z.number().optional(),
  next_reset_time: z.number().optional(),
})

export type UserSubscription = z.infer<typeof userSubscriptionSchema>

export interface UserSubscriptionRecord {
  subscription: UserSubscription
  plan_title?: string
  plan_subtitle?: string
  plan_type?:
    | 'standard'
    | 'priority_pass'
    | 'metered_token'
    | 'concurrency_day_pass'
  meter_group?: string
  meter_models?: string
  meter_token_total?: number
  concurrency_group?: string
  concurrency_per_unit?: number
  max_quantity_per_order?: number
  priority_enabled?: boolean
  priority_value?: number
}

// ============================================================================
// API Request/Response Types
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export interface PlanPayload {
  plan: Partial<SubscriptionPlan>
}

export interface SubscriptionPayRequest {
  plan_id: number
  quantity?: number
  payment_method?: string
}

export interface SubscriptionPayResponse {
  success: boolean
  message?: string
  data?: {
    // Stripe-style hosted checkout link.
    pay_link?: string
    // Waffo Pancake / Creem hosted checkout URL.
    checkout_url?: string
    // Pancake-only: order metadata + self-service buyer session token,
    // surfaced for future flows (refund / cancel from new-api's own UI).
    session_id?: string
    expires_at?: number | string
    order_id?: string
    token?: string
    token_expires_at?: number | string
  }
  url?: string
}

export interface CreateUserSubscriptionRequest {
  plan_id: number
}

export interface ResetUserSubscriptionsRequest {
  plan_id: number
  advance_reset_time: boolean
}

export interface ResetPlanSubscriptionsRequest {
  advance_reset_time: boolean
}

export interface SubscriptionResetResult {
  plan_id: number
  matched_count: number
  reset_count: number
  user_count: number
  advance_reset_time: boolean
}

// ============================================================================
// Self Subscription Data (user-facing)
// ============================================================================

export interface SelfSubscriptionData {
  billing_preference: string
  subscriptions: UserSubscriptionRecord[]
  all_subscriptions: UserSubscriptionRecord[]
}

// ============================================================================
// Dialog Types
// ============================================================================

export type SubscriptionsDialogType =
  | 'create'
  | 'update'
  | 'toggle-status'
  | 'reset-subscriptions'
