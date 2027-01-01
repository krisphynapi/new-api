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
import type { TFunction } from 'i18next'
import { z } from 'zod'

import { parseQuotaFromDollars, quotaUnitsToDollars } from '@/lib/format'

import {
  parsePurchaseEligibilityRules,
  parsePurchaseEligibilityMatch,
  serializePurchaseEligibilityRules,
  WINDOWED_RULE_TYPES,
  type SubscriptionPlan,
  type PlanPayload,
  type PurchaseEligibilityRule,
} from '../types'

export function getPlanFormSchema(t: TFunction) {
  return z.object({
    title: z.string().min(1, t('Please enter plan title')),
    subtitle: z.string().optional(),
    price_amount: z.coerce.number().min(0, t('Please enter amount')),
    duration_unit: z.enum(['year', 'month', 'day', 'hour', 'custom']),
    duration_value: z.coerce.number().min(1),
    custom_seconds: z.coerce.number().min(0).optional(),
    quota_reset_period: z.enum([
      'never',
      'daily',
      'weekly',
      'monthly',
      'custom',
    ]),
    quota_reset_custom_seconds: z.coerce.number().min(0).optional(),
    enabled: z.boolean(),
    sort_order: z.coerce.number(),
    allow_balance_pay: z.boolean(),
    allow_wallet_overflow: z.boolean(),
    max_purchase_per_user: z.coerce.number().min(0),
    plan_type: z.enum([
      'standard',
      'priority_pass',
      'metered_token',
      'concurrency_day_pass',
    ]),
    meter_group: z.string().optional(),
    meter_models: z.string().optional(),
    meter_token_total: z.coerce.number().min(0).optional(),
    concurrency_group: z.string().optional(),
    concurrency_per_unit: z.coerce.number().min(1).optional(),
    max_quantity_per_order: z.coerce.number().min(1).optional(),
    priority_enabled: z.boolean(),
    total_amount: z.coerce.number().min(0),
    upgrade_group: z.string().optional(),
    downgrade_group: z.string().optional(),
    stripe_price_id: z.string().optional(),
    creem_product_id: z.string().optional(),
    waffo_pancake_product_id: z.string().optional(),
    purchase_eligibility_rules: z
      .array(
        z.object({
          type: z.enum([
            'group_quota',
            'registered_days',
            'paid_orders',
            'group_tokens',
            'group_requests',
            'total_quota',
            'total_tokens',
            'total_requests',
            'model_quota',
            'model_tokens',
            'model_requests',
            'quota_balance',
            'active_days',
            'token_count',
            'topup_amount',
            'invited_users',
          ]),
          group: z.string().optional(),
          model: z.string().optional(),
          window_hours: z.coerce.number().min(0).optional(),
          window_unit: z.enum(['hour', 'day']).optional(),
          range: z
            .enum(['all', 'recent', 'week', 'month', 'custom'])
            .optional(),
          range_start: z.coerce.number().min(0).optional(),
          range_end: z.coerce.number().min(0).optional(),
          op: z.enum(['gte', 'gt', 'eq', 'lte', 'lt']).optional(),
          min: z.coerce.number().min(0),
          max: z.coerce.number().min(0).optional(),
          not: z.boolean().optional(),
        })
      )
      .optional(),
    purchase_eligibility_match: z.enum(['all', 'any']).optional(),
  })
}

export type PlanFormValues = z.infer<ReturnType<typeof getPlanFormSchema>>

export const PLAN_FORM_DEFAULTS: PlanFormValues = {
  title: '',
  subtitle: '',
  price_amount: 0,
  duration_unit: 'month',
  duration_value: 1,
  custom_seconds: 0,
  quota_reset_period: 'never',
  quota_reset_custom_seconds: 0,
  enabled: true,
  sort_order: 0,
  allow_balance_pay: true,
  allow_wallet_overflow: true,
  max_purchase_per_user: 0,
  plan_type: 'standard',
  meter_group: '',
  meter_models: '',
  meter_token_total: 0,
  concurrency_group: '',
  concurrency_per_unit: 1,
  max_quantity_per_order: 1,
  priority_enabled: true,
  total_amount: 0,
  upgrade_group: '',
  downgrade_group: '',
  stripe_price_id: '',
  creem_product_id: '',
  waffo_pancake_product_id: '',
  purchase_eligibility_rules: [],
  purchase_eligibility_match: 'all',
}

export function planToFormValues(plan: SubscriptionPlan): PlanFormValues {
  return {
    title: plan.title || '',
    subtitle: plan.subtitle || '',
    price_amount: Number(plan.price_amount || 0),
    duration_unit: plan.duration_unit || 'month',
    duration_value: Number(plan.duration_value || 1),
    custom_seconds: Number(plan.custom_seconds || 0),
    quota_reset_period: plan.quota_reset_period || 'never',
    quota_reset_custom_seconds: Number(plan.quota_reset_custom_seconds || 0),
    enabled: plan.enabled !== false,
    sort_order: Number(plan.sort_order || 0),
    allow_balance_pay: plan.allow_balance_pay !== false,
    allow_wallet_overflow: plan.allow_wallet_overflow !== false,
    max_purchase_per_user: Number(plan.max_purchase_per_user || 0),
    plan_type:
      plan.plan_type === 'priority_pass' ||
      plan.plan_type === 'metered_token' ||
      plan.plan_type === 'concurrency_day_pass'
        ? plan.plan_type
        : 'standard',
    meter_group: plan.meter_group || '',
    meter_models: plan.meter_models || '',
    meter_token_total: Number(plan.meter_token_total || 0),
    concurrency_group: plan.concurrency_group || '',
    concurrency_per_unit: Number(plan.concurrency_per_unit || 1),
    max_quantity_per_order: Number(plan.max_quantity_per_order || 1),
    priority_enabled: plan.priority_enabled !== false,
    total_amount: quotaUnitsToDollars(Number(plan.total_amount || 0)),
    upgrade_group: plan.upgrade_group || '',
    downgrade_group: plan.downgrade_group || '',
    stripe_price_id: plan.stripe_price_id || '',
    creem_product_id: plan.creem_product_id || '',
    waffo_pancake_product_id: plan.waffo_pancake_product_id || '',
    purchase_eligibility_rules: parsePurchaseEligibilityRules(
      plan.purchase_eligibility
    ).map((rule) => {
      if (
        !rule.range &&
        WINDOWED_RULE_TYPES.includes(rule.type) &&
        (rule.window_hours ?? 0) > 0
      ) {
        return { ...rule, range: 'recent', window_unit: 'hour' }
      }
      return rule
    }),
    purchase_eligibility_match: parsePurchaseEligibilityMatch(
      plan.purchase_eligibility
    ),
  }
}

export function formValuesToPlanPayload(values: PlanFormValues): PlanPayload {
  return {
    plan: {
      ...values,
      price_amount: Number(values.price_amount || 0),
      currency: 'USD',
      duration_value: Number(values.duration_value || 0),
      custom_seconds: Number(values.custom_seconds || 0),
      quota_reset_period: values.quota_reset_period || 'never',
      quota_reset_custom_seconds:
        values.quota_reset_period === 'custom'
          ? Number(values.quota_reset_custom_seconds || 0)
          : 0,
      sort_order: Number(values.sort_order || 0),
      max_purchase_per_user: Number(values.max_purchase_per_user || 0),
      plan_type: values.plan_type || 'standard',
      meter_group:
        values.plan_type === 'concurrency_day_pass'
          ? ''
          : values.meter_group || '',
      meter_models:
        values.plan_type === 'concurrency_day_pass'
          ? ''
          : values.meter_models || '',
      meter_token_total:
        values.plan_type === 'concurrency_day_pass'
          ? 0
          : Number(values.meter_token_total || 0),
      concurrency_group:
        values.plan_type === 'concurrency_day_pass'
          ? values.concurrency_group || ''
          : '',
      concurrency_per_unit:
        values.plan_type === 'concurrency_day_pass'
          ? Math.max(1, Number(values.concurrency_per_unit || 1))
          : 1,
      max_quantity_per_order:
        values.plan_type === 'concurrency_day_pass'
          ? Math.max(1, Number(values.max_quantity_per_order || 1))
          : 1,
      priority_enabled: values.priority_enabled !== false,
      // 并发日卡不按 token 计费，total_amount 固定为 0；其余套餐沿用额度口径（0=不限）。
      total_amount:
        values.plan_type === 'concurrency_day_pass'
          ? 0
          : parseQuotaFromDollars(Number(values.total_amount || 0)),
      // 通行证、按量、日卡套餐不升级/降级分组：前端也强制清空，避免隐藏字段残留值触发后端校验。
      upgrade_group:
        values.plan_type === 'priority_pass' ||
        values.plan_type === 'metered_token' ||
        values.plan_type === 'concurrency_day_pass'
          ? ''
          : values.upgrade_group || '',
      downgrade_group:
        values.plan_type === 'priority_pass' ||
        values.plan_type === 'metered_token' ||
        values.plan_type === 'concurrency_day_pass'
          ? ''
          : values.downgrade_group || '',
      purchase_eligibility: serializePurchaseEligibilityRules(
        values.purchase_eligibility_rules as PurchaseEligibilityRule[],
        values.purchase_eligibility_match ?? 'all'
      ),
    },
  }
}
