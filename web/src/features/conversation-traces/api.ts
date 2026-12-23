import type { AxiosResponse } from 'axios'

import { api } from '@/lib/api'

type ApiEnvelope<T> = { success: boolean; data: T; message?: string }

export type ConversationTraceSettings = {
  enabled: boolean
  all_groups: boolean
  groups: string[]
  allowed_users: number[]
  excluded_users: number[]
  retention_days: number
  max_size_mb: number
}

export type ConversationTraceSummary = {
  id: string
  user_id: number
  username?: string
  group?: string
  protocol: string
  model?: string
  created_at: string
  updated_at: string
  events: number
  messages: number
  size: number
}

export type ConversationTrace = {
  id: string
  user_id: number
  username?: string
  group?: string
  protocol: string
  model?: string
  created_at: string
  updated_at: string
  messages?: unknown[]
  events: Array<{
    id: string
    created_at: string
    request_id?: string
    request?: unknown
    added_messages?: unknown[]
    response?: unknown
    response_events?: Array<{ event?: string; data?: unknown; raw?: string }>
    status_code?: number
    content_type?: string
    error?: string
  }>
}

type TraceListData = { items: ConversationTraceSummary[]; total: number }

function value<T>(response: AxiosResponse<ApiEnvelope<T>>): T {
  if (!response.data.success) throw new Error(response.data.message || 'Request failed')
  return response.data.data
}

export async function getTraceSettings(): Promise<ConversationTraceSettings> {
  return value(await api.get('/api/conversation-traces/settings'))
}

export async function saveTraceSettings(
  settings: ConversationTraceSettings
): Promise<ConversationTraceSettings> {
  return value(await api.put('/api/conversation-traces/settings', settings))
}

export async function getConversationTraces(
  page: number
): Promise<TraceListData & { page: number; page_size: number }> {
  return value(
    await api.get('/api/conversation-traces/', {
      params: { page, page_size: 20 },
    })
  )
}

export async function getConversationTrace(id: string): Promise<ConversationTrace> {
  return value(await api.get(`/api/conversation-traces/${id}`))
}

export async function downloadConversationTrace(id: string): Promise<Blob> {
  const response = await api.get(`/api/conversation-traces/${id}/export`, {
    responseType: 'blob',
  })
  return response.data as Blob
}

export async function getTraceGroups(): Promise<string[]> {
  return value(await api.get('/api/group/'))
}
