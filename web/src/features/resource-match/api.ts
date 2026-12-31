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

export type ResourceMatchRole = 'upstream' | 'downstream' | 'passerby'
export type ResourceMatchStatus = 'new' | 'followed' | 'archived'

export interface ResourceMatchRecord {
  id: number
  user_id: number
  role: ResourceMatchRole
  region: string
  resource_url: string
  content: string
  anonymous: boolean
  status: ResourceMatchStatus
  created_at: number
  updated_at: number
  username?: string
  display_name?: string
  /** 提交者一侧的未读会话消息数 */
  user_unread?: number
  /** 管理员一侧的未读会话消息数 */
  admin_unread?: number
  last_message_at?: number
  message_count?: number
}

export type ResourceMatchAuthorRole = 'user' | 'admin'

export interface ResourceMatchMessage {
  id: number
  match_id: number
  author_id: number
  author_name: string
  author_role: ResourceMatchAuthorRole
  content: string
  created_at: number
}

export interface ResourceMatchThread {
  match: ResourceMatchRecord
  messages: ResourceMatchMessage[]
}

export interface ResourceMatchUnreadSummary {
  user: number
  admin: number
  total: number
}

export interface ResourceMatchCreatePayload {
  role: ResourceMatchRole
  region: string
  resource_url: string
  content: string
  anonymous: boolean
}

export interface ResourceMatchAdminResult {
  items: ResourceMatchRecord[]
  total: number
  page: number
  page_size: number
  counts: Record<string, number>
}

export async function createResourceMatch(payload: ResourceMatchCreatePayload) {
  const res = await api.post('/api/resource-match/submissions', payload)
  return res.data as {
    success: boolean
    data?: ResourceMatchRecord
    message?: string
  }
}

export async function getMyResourceMatches(): Promise<ResourceMatchRecord[]> {
  const res = await api.get<{
    success: boolean
    data?: { items?: ResourceMatchRecord[] }
  }>('/api/resource-match/mine')
  return res.data?.data?.items ?? []
}

export async function getAdminResourceMatches(params: {
  status?: string
  keyword?: string
  page?: number
  pageSize?: number
}): Promise<ResourceMatchAdminResult> {
  const search = new URLSearchParams()
  if (params.status) search.set('status', params.status)
  if (params.keyword) search.set('keyword', params.keyword)
  search.set('page', String(params.page ?? 1))
  search.set('page_size', String(params.pageSize ?? 50))
  const res = await api.get<{
    success: boolean
    data?: Partial<ResourceMatchAdminResult>
  }>(`/api/resource-match/admin/submissions?${search.toString()}`)
  const data = res.data?.data
  return {
    items: data?.items ?? [],
    total: data?.total ?? 0,
    page: data?.page ?? 1,
    page_size: data?.page_size ?? 50,
    counts: data?.counts ?? {},
  }
}

export async function updateResourceMatchStatus(
  id: number,
  status: ResourceMatchStatus
) {
  const res = await api.patch(
    `/api/resource-match/admin/submissions/${id}/status`,
    { status }
  )
  return res.data as {
    success: boolean
    data?: ResourceMatchRecord
    message?: string
  }
}

export async function getResourceMatchThread(
  id: number
): Promise<ResourceMatchThread> {
  const res = await api.get<{
    success: boolean
    data?: { match?: ResourceMatchRecord; messages?: ResourceMatchMessage[] }
  }>(`/api/resource-match/submissions/${id}/messages`)
  return {
    match: res.data?.data?.match as ResourceMatchRecord,
    messages: res.data?.data?.messages ?? [],
  }
}

export async function postResourceMatchMessage(id: number, content: string) {
  const res = await api.post(`/api/resource-match/submissions/${id}/messages`, {
    content,
  })
  return res.data as {
    success: boolean
    data?: { message?: ResourceMatchMessage }
    message?: string
  }
}

export async function getResourceMatchUnread(): Promise<ResourceMatchUnreadSummary> {
  const res = await api.get<{
    success: boolean
    data?: Partial<ResourceMatchUnreadSummary>
  }>('/api/resource-match/unread')
  const data = res.data?.data
  return {
    user: data?.user ?? 0,
    admin: data?.admin ?? 0,
    total: data?.total ?? 0,
  }
}

/** 资源对接未读汇总（驱动侧边栏红点与页签计数）。 */
export function useResourceMatchUnread(enabled = true) {
  return useQuery({
    queryKey: ['resource-match', 'unread'],
    queryFn: getResourceMatchUnread,
    enabled,
    staleTime: 15_000,
    refetchInterval: 30_000,
  })
}
