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

import dayjs from '@/lib/dayjs'

import type { SubscriptionPlan } from '../types'

export function formatDuration(
  plan: Partial<SubscriptionPlan>,
  t: TFunction
): string {
  const unit = plan?.duration_unit || 'month'
  const value = plan?.duration_value || 1
  const unitLabels: Record<string, string> = {
    year: t('years'),
    month: t('months'),
    day: t('days'),
    hour: t('hours'),
    custom: t('Custom (seconds)'),
  }
  if (unit === 'custom') {
    const seconds = plan?.custom_seconds || 0
    if (seconds >= 86400) return `${Math.floor(seconds / 86400)} ${t('days')}`
    if (seconds >= 3600) return `${Math.floor(seconds / 3600)} ${t('hours')}`
    return `${seconds} ${t('seconds')}`
  }
  return `${value} ${unitLabels[unit] || unit}`
}

export function formatResetPeriod(
  plan: Partial<SubscriptionPlan>,
  t: TFunction
): string {
  const period = plan?.quota_reset_period || 'never'
  if (period === 'daily') return t('Daily')
  if (period === 'weekly') return t('Weekly')
  if (period === 'monthly') return t('Monthly')
  if (period === 'custom') {
    const seconds = Number(plan?.quota_reset_custom_seconds || 0)
    if (seconds >= 86400) return `${Math.floor(seconds / 86400)} ${t('days')}`
    if (seconds >= 3600) return `${Math.floor(seconds / 3600)} ${t('hours')}`
    if (seconds >= 60) return `${Math.floor(seconds / 60)} ${t('minutes')}`
    return `${seconds} ${t('seconds')}`
  }
  return t('No Reset')
}

export function formatTimestamp(ts: number): string {
  if (!ts) return '-'
  return dayjs(ts * 1000).format('YYYY-MM-DD HH:mm:ss')
}

/** 解析套餐的「按支付方式定价」（spec 260）。键为小写支付方式标识。 */
export function parsePlanPaymentPrices(
  plan: { payment_prices?: string } | null | undefined
): Record<string, number> {
  if (!plan?.payment_prices) return {}
  try {
    const parsed = JSON.parse(plan.payment_prices)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    const result: Record<string, number> = {}
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      const method = String(key).trim().toLowerCase()
      const price = Number(value)
      if (
        !method ||
        method === 'balance' ||
        !Number.isFinite(price) ||
        price < 0
      ) {
        continue
      }
      result[method] = price
    }
    return result
  } catch {
    return {}
  }
}

/** 某支付方式的实际价格：优先取按方式配置，未配置回退基准价。 */
export function planPriceForMethod(
  plan: { price_amount?: number; payment_prices?: string } | null | undefined,
  method: string
): number {
  const base = Number(plan?.price_amount ?? 0)
  const normalized = method.trim().toLowerCase()
  if (!normalized || normalized === 'balance') return base
  const prices = parsePlanPaymentPrices(plan)
  return prices[normalized] ?? base
}

/** 展示用最低价（含各在线方式），让同一套餐只露一个价格。 */
export function planLowestPrice(
  plan: { price_amount?: number; payment_prices?: string } | null | undefined
): number {
  const base = Number(plan?.price_amount ?? 0)
  const prices = parsePlanPaymentPrices(plan)
  let lowest = base
  for (const price of Object.values(prices)) {
    if (price > 0 && price < lowest) lowest = price
  }
  return lowest
}
