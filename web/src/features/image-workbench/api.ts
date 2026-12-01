import type { ImageTask } from '@/features/image-generator/types'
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
import { api } from '@/lib/api'

// ---------------------------------------------------------------------------
// 提示词库（spec 244）
// ---------------------------------------------------------------------------

export interface PromptAsset {
  id: number
  title: string
  content: string
  category: string
  tags: string
  usage_count: number
  created_at: number
  updated_at: number
}

export interface PromptAssetListResponse {
  assets: PromptAsset[]
  categories: Record<string, number>
}

export async function getPromptAssets(params?: {
  category?: string
  keyword?: string
}): Promise<PromptAssetListResponse> {
  const res = await api.get<{
    success: boolean
    data?: PromptAssetListResponse
  }>('/api/image-tasks/prompt-assets', { params })
  return res.data?.data ?? { assets: [], categories: {} }
}

export async function savePromptAsset(payload: {
  id?: number
  title: string
  content: string
  category?: string
  tags?: string
}): Promise<{ success: boolean; message?: string }> {
  const res = payload.id
    ? await api.put(`/api/image-tasks/prompt-assets/${payload.id}`, payload)
    : await api.post('/api/image-tasks/prompt-assets', payload)
  return res.data
}

export async function deletePromptAsset(id: number) {
  const res = await api.delete(`/api/image-tasks/prompt-assets/${id}`)
  return res.data
}

export async function markPromptAssetUsed(id: number) {
  const res = await api.post(`/api/image-tasks/prompt-assets/${id}/use`)
  return res.data
}

// ---------------------------------------------------------------------------
// 生图统计（spec 245）
// ---------------------------------------------------------------------------

export interface ImageTaskGroupStat {
  key: string
  total: number
  success: number
  failed: number
  avg_seconds: number
  success_rate: number
}

export interface ImageTaskDayStat {
  day: string
  total: number
  success: number
  failed: number
  avg_seconds: number
  success_rate: number
}

export interface ImageTaskStats {
  total: number
  success: number
  failed: number
  running: number
  avg_seconds: number
  total_seconds: number
  success_rate: number
  by_model: ImageTaskGroupStat[]
  by_group: ImageTaskGroupStat[]
  by_day: ImageTaskDayStat[]
}

export async function getImageTaskStats(days = 7) {
  const res = await api.get<{ success: boolean; data?: ImageTaskStats }>(
    '/api/image-tasks/stats',
    { params: { days } }
  )
  return res.data?.data ?? null
}

// ---------------------------------------------------------------------------
// 提交带参考图的任务（spec 246）
// ---------------------------------------------------------------------------

export async function createImageTaskWithReferences(payload: {
  group: string
  token_id: number
  task_type: string
  model: string
  prompt: string
  size: string
  quality: string
  n: number
  reference_images?: string[]
  mask_image?: string
}): Promise<{ success: boolean; id?: number; message?: string }> {
  const res = await api.post('/api/image-tasks/', payload)
  return res.data
}

export type { ImageTask }
