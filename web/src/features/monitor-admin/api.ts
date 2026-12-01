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
// ----------------------------------------------------------------------------
// 并发与优先级（spec 191）接口
// ----------------------------------------------------------------------------
import { api } from '@/lib/api'

export interface PriorityGroupRule {
  concurrency: number
  /** 通行证用户预留并发（spec 224）：不受分组/全站上限约束，<=0 回退到 concurrency */
  pass_concurrency?: number
  priority: number
  queue_timeout_ms: number
}

export interface PriorityQueueConfig {
  enabled: boolean
  global_concurrency: number
  default_concurrency: number
  default_queue_timeout_ms: number
  groups: Record<string, PriorityGroupRule>
}

export interface PriorityQueueStatus {
  in_flight: number
  waiting: number
  global_cap: number
  granted_total: number
  rejected_total: number
  timed_out_total: number
  max_wait_ms: number
  per_group: Record<string, number>
  waiting_by_group: Record<string, number>
}

export const DEFAULT_PRIORITY_CONFIG: PriorityQueueConfig = {
  enabled: false,
  global_concurrency: 0,
  default_concurrency: 0,
  default_queue_timeout_ms: 0,
  groups: {},
}

export async function fetchPriorityQueueConfig(): Promise<PriorityQueueConfig> {
  try {
    const res = await api.get<{ success: boolean; data?: PriorityQueueConfig }>(
      '/api/priority-queue/config'
    )
    return res.data?.data ?? DEFAULT_PRIORITY_CONFIG
  } catch {
    return DEFAULT_PRIORITY_CONFIG
  }
}

export async function savePriorityQueueConfig(
  config: PriorityQueueConfig
): Promise<PriorityQueueConfig | null> {
  try {
    const res = await api.put<{
      success: boolean
      data?: PriorityQueueConfig
    }>('/api/priority-queue/config', { config: JSON.stringify(config) })
    if (res.data?.success === false) return null
    return res.data?.data ?? null
  } catch {
    return null
  }
}

export async function fetchPriorityQueueStatus(): Promise<{
  enabled: boolean
  status: PriorityQueueStatus
} | null> {
  try {
    const res = await api.get<{
      success: boolean
      enabled: boolean
      status: PriorityQueueStatus
    }>('/api/priority-queue/status')
    return { enabled: res.data?.enabled ?? false, status: res.data?.status }
  } catch {
    return null
  }
}

/** 站点全部分组（用于挑选要配置的分组）。 */
export async function fetchPricingGroups(): Promise<string[]> {
  try {
    const res = await api.get<{ group_ratio?: Record<string, number> }>(
      '/api/pricing'
    )
    const map = res.data?.group_ratio
    return map && typeof map === 'object' ? Object.keys(map).sort() : []
  } catch {
    return []
  }
}
