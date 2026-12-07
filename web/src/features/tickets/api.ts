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

export type TicketStatus = 'open' | 'processing' | 'resolved' | 'closed'
export type TicketCategory =
  | 'billing'
  | 'account'
  | 'api'
  | 'model'
  | 'feature'
  | 'bug'
  | 'complaint'
  | 'other'
export type TicketAuthorKind = 'author' | 'bot'

export interface TicketSummary {
  id: number
  /** 提交工单的用户名（管理端列表展示用）。 */
  username: string
  subject: string
  category: TicketCategory
  status: TicketStatus
  request_id: string
  occurred_at: number
  images: string[]
  created_at: number
  updated_at: number
}

export interface TicketMessage {
  id: number
  author_kind: TicketAuthorKind
  author_id: number
  author_name: string
  content: string
  bot_matched: number
  created_at: number
}

export interface TicketDetail extends TicketSummary {
  messages: TicketMessage[]
}

export interface TicketListResult {
  items: TicketSummary[]
  total: number
  page: number
  size: number
}

export interface BotAnswer {
  content: string
  matched: number
  sources: string[]
  from_knowledge: boolean
}

export interface TicketCreateInput {
  subject: string
  category: TicketCategory
  content: string
  request_id?: string
  occurred_at?: number
  images?: string[]
  ask_bot?: boolean
}

// 后端统一返回 { success, message, data } 信封；此文件的函数一律对外吐出 data 本体。
// 之前直接返回 res.data 导致调用方拿到的是信封对象：
//   - 知识库列表 listQuery.data ?? [] 变成对象 → 渲染时 entries.map is not a function
//   - 工单列表 listQuery.data?.items 恒为 undefined → 列表静默为空
type ApiEnvelope<T> = { success?: boolean; message?: string; data?: T }

function unwrap<T>(body: unknown): T {
  if (body && typeof body === 'object' && 'success' in (body as Record<string, unknown>)) {
    const envelope = body as ApiEnvelope<T>
    if (envelope.success === false) {
      throw new Error(envelope.message || 'Request failed')
    }
    return envelope.data as T
  }
  return body as T
}


export interface KnowledgeEntry {
  id: number
  title: string
  content: string
  keywords: string
  category: TicketCategory
  enabled: boolean
  hit_count: number
}

export async function listTickets(
  params: { status?: TicketStatus; page?: number; size?: number } = {}
): Promise<TicketListResult> {
  const res = await api.get<ApiEnvelope<TicketListResult>>('/api/ticket', { params })
  return unwrap<TicketListResult>(res.data)
}

export async function getTicketUnread(): Promise<number> {
  const res = await api.get<ApiEnvelope<{ count: number }>>('/api/ticket/unread')
  return unwrap<{ count: number }>(res.data)?.count ?? 0
}

export async function adminGetTicketUnread(): Promise<number> {
  const res = await api.get<ApiEnvelope<{ count: number }>>('/api/ticket/admin/unread')
  return unwrap<{ count: number }>(res.data)?.count ?? 0
}

export async function getTicket(id: number): Promise<TicketDetail> {
  const res = await api.get<ApiEnvelope<TicketDetail>>(`/api/ticket/${id}`)
  return unwrap<TicketDetail>(res.data)
}

export async function createTicket(
  input: TicketCreateInput
): Promise<TicketDetail> {
  const res = await api.post<ApiEnvelope<TicketDetail>>('/api/ticket', input)
  return unwrap<TicketDetail>(res.data)
}

export async function replyTicket(
  id: number,
  content: string
): Promise<void> {
  await api.post(`/api/ticket/${id}/reply`, { content })
}

export async function closeTicket(id: number): Promise<TicketSummary> {
  const res = await api.post<ApiEnvelope<TicketSummary>>(`/api/ticket/${id}/close`)
  return unwrap<TicketSummary>(res.data)
}

export async function askBot(content: string): Promise<BotAnswer> {
  const res = await api.get<ApiEnvelope<BotAnswer>>('/api/ticket/bot/ask', {
    params: { content },
  })
  return unwrap<BotAnswer>(res.data)
}

/** 上传单张工单附件（multipart 字段 image），返回可直接提交的相对 URL。 */
export async function uploadTicketImage(file: File): Promise<{ url: string; name: string }> {
  const form = new FormData()
  form.append('image', file)
  const res = await api.post<{ success?: boolean; message?: string; data?: { url: string; name: string } }>(
    '/api/ticket/upload',
    form
  )
  const body = res.data
  if (!body?.success || !body.data?.url) {
    throw new Error(body?.message || 'Failed to upload image')
  }
  return body.data
}

// ---- 管理端 ----

export async function adminListTickets(
  params: { status?: TicketStatus; keyword?: string; page?: number; size?: number } = {}
): Promise<TicketListResult> {
  const res = await api.get<ApiEnvelope<TicketListResult>>('/api/ticket/admin/tickets', { params })
  return unwrap<TicketListResult>(res.data)
}

export async function adminGetTicket(id: number): Promise<TicketDetail> {
  const res = await api.get<ApiEnvelope<TicketDetail>>(`/api/ticket/admin/tickets/${id}`)
  return unwrap<TicketDetail>(res.data)
}

export async function adminReplyTicket(
  id: number,
  content: string
): Promise<void> {
  await api.post(`/api/ticket/admin/tickets/${id}/reply`, { content })
}

export async function adminUpdateTicketStatus(
  id: number,
  status: TicketStatus
): Promise<TicketSummary> {
  const res = await api.put<ApiEnvelope<TicketSummary>>(
    `/api/ticket/admin/tickets/${id}/status`,
    { status }
  )
  return unwrap<TicketSummary>(res.data)
}

export async function adminListKnowledge(
  category?: TicketCategory
): Promise<KnowledgeEntry[]> {
  const res = await api.get<ApiEnvelope<KnowledgeEntry[]>>(
    '/api/ticket/admin/knowledge',
    { params: category ? { category } : undefined }
  )
  const list = unwrap<KnowledgeEntry[]>(res.data)
  return Array.isArray(list) ? list : []
}

export async function adminCreateKnowledge(
  input: Omit<KnowledgeEntry, 'id' | 'hit_count'>
): Promise<KnowledgeEntry> {
  const res = await api.post<ApiEnvelope<KnowledgeEntry>>(
    '/api/ticket/admin/knowledge',
    input
  )
  return unwrap<KnowledgeEntry>(res.data)
}

export async function adminUpdateKnowledge(
  id: number,
  input: Omit<KnowledgeEntry, 'id' | 'hit_count'>
): Promise<KnowledgeEntry> {
  const res = await api.put<ApiEnvelope<KnowledgeEntry>>(
    `/api/ticket/admin/knowledge/${id}`,
    input
  )
  return unwrap<KnowledgeEntry>(res.data)
}

export async function adminDeleteKnowledge(id: number): Promise<void> {
  await api.delete(`/api/ticket/admin/knowledge/${id}`)
}

export async function adminSearchKnowledge(
  query: string
): Promise<KnowledgeEntry[]> {
  const res = await api.get<ApiEnvelope<KnowledgeEntry[]>>(
    '/api/ticket/admin/knowledge/search',
    { params: { query } }
  )
  const list = unwrap<KnowledgeEntry[]>(res.data)
  return Array.isArray(list) ? list : []
}
