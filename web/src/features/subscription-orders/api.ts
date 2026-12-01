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

export interface SubscriptionOrderItem {
  id: number
  user_id: number
  plan_id: number
  money: number
  trade_no: string
  payment_method: string
  payment_provider: string
  status: string
  create_time: number
  complete_time: number
  username: string
  plan_title: string
}

export interface SubscriptionOrderListResponse {
  success: boolean
  message?: string
  data?: {
    items: SubscriptionOrderItem[]
    total: number
    page: number
    page_size: number
  }
}

export interface SubscriptionOrderFilters {
  page: number
  page_size: number
  status?: string
  provider?: string
  keyword?: string
}

/** 后台订单列表（spec 261，仅 root）。 */
export async function getSubscriptionOrders(
  filters: SubscriptionOrderFilters
): Promise<SubscriptionOrderListResponse> {
  const res = await api.get<SubscriptionOrderListResponse>(
    '/api/subscription/admin/orders',
    {
      params: {
        page: filters.page,
        page_size: filters.page_size,
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.provider ? { provider: filters.provider } : {}),
        ...(filters.keyword ? { keyword: filters.keyword } : {}),
      },
    }
  )
  return res.data
}

/** 订单列表查询（带缓存与轮询，便于观察新订单）。 */
export function useSubscriptionOrders(filters: SubscriptionOrderFilters) {
  return useQuery({
    queryKey: ['subscription-orders', filters],
    queryFn: () => getSubscriptionOrders(filters),
    staleTime: 15_000,
    refetchInterval: 30_000,
  })
}
