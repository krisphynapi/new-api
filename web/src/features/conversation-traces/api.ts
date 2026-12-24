import type { AxiosResponse } from 'axios'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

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
  return requireServerSuccess(response.data).data
}

type TraceSettingsResponse = Omit<
  ConversationTraceSettings,
  'groups' | 'allowed_users' | 'excluded_users'
> & {
  groups?: string[] | null
  allowed_users?: number[] | null
  excluded_users?: number[] | null
}

function normalizeTraceSettings(
  settings: TraceSettingsResponse
): ConversationTraceSettings {
  return {
    ...settings,
    groups: settings.groups ?? [],
    allowed_users: settings.allowed_users ?? [],
    excluded_users: settings.excluded_users ?? [],
  }
}

export async function getTraceSettings(): Promise<ConversationTraceSettings> {
  const response = await api.get<ApiEnvelope<TraceSettingsResponse>>(
    '/api/conversation-traces/settings'
  )
  return normalizeTraceSettings(value(response))
}

export async function saveTraceSettings(
  settings: ConversationTraceSettings
): Promise<ConversationTraceSettings> {
  const response = await api.put<ApiEnvelope<TraceSettingsResponse>>(
    '/api/conversation-traces/settings',
    settings
  )
  return normalizeTraceSettings(value(response))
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

export async function getConversationTrace(
  id: string
): Promise<ConversationTrace> {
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
