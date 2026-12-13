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
import { useQuery } from '@tanstack/react-query'

import { api } from '@/lib/api'

export interface CommerceOrderStatusCount {
  status: string
  count: number
  money: number
}

export interface CommerceProviderRow {
  provider: string
  count: number
  success_count: number
  success_amount: number
}

export interface CommercePlanRow {
  plan_id: number
  title: string
  count: number
  success_count: number
  success_amount: number
}

export interface CommerceTrendPoint {
  date: string
  count: number
  success_count: number
  success_amount: number
}

export interface CommerceTypeRow {
  type: string
  total_orders: number
  success_orders: number
  success_amount: number
  pending_amount: number
}

export interface CommerceStats {
  receipts: { amount_fen: number; count: number; can_write: boolean }
  range_days: number
  start: number
  end: number
  overview: {
    total_orders: number
    success_orders: number
    pending_orders: number
    failed_orders: number
    expired_orders: number
    other_orders?: number
    total_amount: number
    success_amount: number
    pending_amount: number
  }
  by_status: CommerceOrderStatusCount[]
  by_provider: CommerceProviderRow[]
  by_plan: CommercePlanRow[]
  trend: CommerceTrendPoint[]
  redemption: {
    total: number
    enabled: number
    used: number
    disabled: number
    expired: number
    total_quota: number
    redeemed_quota: number
    usage_rate: number
  }
  subscription: {
    active_total: number
    by_plan: CommercePlanRow[]
  }
  topup: {
    overview: {
      total_orders: number
      success_orders: number
      pending_orders: number
      failed_orders: number
      other_orders?: number
      success_amount: number
      pending_amount: number
    }
    by_provider: CommerceProviderRow[]
    trend: CommerceTrendPoint[]
  }
  by_type: CommerceTypeRow[]
  generated_at: number
}

export interface CommerceStatsParams {
  /** 近 N 天（与 start/end 二选一） */
  rangeDays?: number
  /** 自定义区间（unix 秒） */
  start?: number
  end?: number
}

export async function getCommerceStats(
  params: CommerceStatsParams
): Promise<CommerceStats | null> {
  const query: Record<string, number> = {}
  if (params.start && params.end) {
    query.start = params.start
    query.end = params.end
  } else if (params.rangeDays) {
    query.range = params.rangeDays
  }
  const res = await api.get<{ success: boolean; data?: CommerceStats }>(
    '/api/subscription/admin/commerce-stats',
    { params: query }
  )
  return res.data?.data ?? null
}

export function useCommerceStats(params: CommerceStatsParams) {
  return useQuery({
    queryKey: ['commerce-stats', params],
    queryFn: () => getCommerceStats(params),
    staleTime: 30_000,
  })
}

/** 利润核算的一行：一个渠道或一个分组。 */
export interface CommerceProfitRow {
  key: string
  label: string
  channel_id?: number
  group?: string
  requests: number
  tokens: number
  /** 挂牌价：卖价 ÷ 分组倍率，即不含分组加价的模型标准价 */
  base: number
  /** 实际卖价：日志实际扣费额度（含缓存折扣） */
  revenue: number
  /** 上游成本：挂牌价 × 渠道上游成本倍率 */
  cost: number
  profit: number
  margin: number
  sell_ratio: number
  /** 渠道上游成本倍率是否已配置：false 表示未填写，成本按 0 计入 */
  cost_configured: boolean
  /** 实际使用的成本倍率（未配置时为 0） */
  cost_ratio: number
}

export interface CommerceProfitStats {
  start: number
  end: number
  totals: CommerceProfitRow
  by_channel: CommerceProfitRow[]
  by_group: CommerceProfitRow[]
  /** 渠道 × 分组交叉明细：同一渠道服务多个分组时利润分别计算 */
  by_channel_group: CommerceProfitRow[]
  /** 未填写上游成本倍率的渠道：按 0 成本参与合计，但需要管理员补配置 */
  unconfigured: {
    totals: CommerceProfitRow
    by_channel: CommerceProfitRow[]
  }
  /** 模型倍率未配置、按默认倍率计价的模型名 */
  pricing_missing: string[]
  quota_per_unit: number
}

export interface CommerceProfitParams {
  /** unix 秒 */
  start: number
  end: number
}

export async function getCommerceProfit(
  params: CommerceProfitParams
): Promise<CommerceProfitStats | null> {
  const res = await api.get<{ success: boolean; data?: CommerceProfitStats }>(
    '/api/subscription/admin/commerce-profit',
    {
      params: {
        start_timestamp: params.start,
        end_timestamp: params.end,
      },
    }
  )
  return res.data?.data ?? null
}

export function useCommerceProfit(params: CommerceProfitParams) {
  return useQuery({
    queryKey: ['commerce-profit', params],
    queryFn: () => getCommerceProfit(params),
    staleTime: 30_000,
  })
}

/** 订单流水合并视图的一行：订阅订单或钱包充值。 */
export interface UnifiedOrderItem {
  kind: 'subscription' | 'topup'
  id: number
  trade_no: string
  user_id: number
  username: string
  plan_id: number
  plan_title: string
  money: number
  /** 仅充值记录：增加的额度 */
  amount?: number
  payment_method: string
  payment_provider: string
  status: string
  create_time: number
  complete_time: number
}

export interface UnifiedOrdersParams {
  page: number
  pageSize: number
  kind?: 'all' | 'subscription' | 'topup'
  status?: string
  keyword?: string
}

export async function getUnifiedOrders(
  params: UnifiedOrdersParams
): Promise<{ items: UnifiedOrderItem[]; total: number }> {
  const query: Record<string, string | number> = {
    p: params.page,
    page_size: params.pageSize,
  }
  if (params.kind) query.kind = params.kind
  if (params.status) query.status = params.status
  if (params.keyword) query.keyword = params.keyword

  const res = await api.get<{
    success: boolean
    data?: { items?: UnifiedOrderItem[]; total?: number }
  }>('/api/subscription/admin/orders/unified', { params: query })

  return {
    items: res.data?.data?.items ?? [],
    total: res.data?.data?.total ?? 0,
  }
}

export function useUnifiedOrders(params: UnifiedOrdersParams) {
  return useQuery({
    queryKey: ['commerce-unified-orders', params],
    queryFn: () => getUnifiedOrders(params),
    staleTime: 15_000,
  })
}
