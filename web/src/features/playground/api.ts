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
import {
  defaultGroupCategorySetting,
  parseGroupCategorySetting,
  type GroupCategorySetting,
} from '@/lib/group-categories'
import { requireServerSuccess } from '@/lib/server-error-message'

import { API_ENDPOINTS } from './constants'
import { normalizeVideoTaskResponse } from './lib/media/media-utils'
import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ModelOption,
  GroupOption,
} from './types'

/**
 * Send chat completion request (non-streaming)
 */
export async function sendChatCompletion(
  payload: ChatCompletionRequest,
  signal?: AbortSignal
): Promise<ChatCompletionResponse> {
  const res = await api.post(API_ENDPOINTS.CHAT_COMPLETIONS, payload, {
    signal,
    skipErrorHandler: true,
  } as Record<string, unknown>)
  return res.data
}

export type PlaygroundImageResult = {
  url?: string
  b64Json?: string
}

/**
 * 图像生成（spec 208）：走游乐场会话鉴权 /pg/images/generations。
 *
 * n > 1 时一次请求返回多张图，调用方按数组逐张落盘渲染。
 */
export async function generateImage(
  payload: {
    model: string
    group: string
    prompt: string
    size?: string
    n?: number
  },
  signal?: AbortSignal
): Promise<PlaygroundImageResult[]> {
  const count = Math.min(Math.max(payload.n ?? 1, 1), 4)
  const res = await api.post(
    API_ENDPOINTS.IMAGES_GENERATIONS,
    { ...payload, n: count },
    { signal, skipErrorHandler: true } as Record<string, unknown>
  )
  const items = Array.isArray(res.data?.data) ? res.data.data : []
  if (items.length === 0) {
    throw new Error('Empty image response')
  }
  return items.map((item: { url?: string; b64_json?: string }) => ({
    url: typeof item.url === 'string' ? item.url : undefined,
    b64Json: typeof item.b64_json === 'string' ? item.b64_json : undefined,
  }))
}

/**
 * 语音合成（spec 208）：/pg/audio/speech 返回音频二进制，交给 <audio> 播放。
 */
export async function generateSpeech(
  payload: {
    model: string
    group: string
    input: string
    voice: string
  },
  signal?: AbortSignal
): Promise<Blob> {
  const res = await api.post(API_ENDPOINTS.AUDIO_SPEECH, payload, {
    signal,
    responseType: 'blob',
    skipErrorHandler: true,
  } as Record<string, unknown>)
  if (!(res.data instanceof Blob) || res.data.size === 0) {
    throw new Error('Empty audio response')
  }
  return res.data
}

export type PlaygroundVideoTask = {
  id: string
  status: string
  progress?: number
  url?: string
  errorText?: string
}

/**
 * 视频生成提交（spec 208）：走 openai_video 协议 /pg/videos。
 */
export async function submitVideoTask(
  payload: {
    model: string
    group: string
    prompt: string
    seconds?: string
  },
  signal?: AbortSignal
): Promise<PlaygroundVideoTask> {
  const res = await api.post(API_ENDPOINTS.VIDEOS, payload, {
    signal,
    skipErrorHandler: true,
  } as Record<string, unknown>)
  const data = res.data ?? {}
  if (typeof data.id !== 'string' || !data.id) {
    throw new Error(res.data?.error?.message || 'Empty video task response')
  }
  return normalizeVideoTaskResponse(data)
}

/**
 * 视频任务进度查询（spec 208）：GET /pg/videos/:task_id。
 */
export async function getVideoTask(
  taskId: string,
  signal?: AbortSignal
): Promise<PlaygroundVideoTask> {
  const res = await api.get(`${API_ENDPOINTS.VIDEOS}/${taskId}`, {
    signal,
    skipErrorHandler: true,
  } as Record<string, unknown>)
  return normalizeVideoTaskResponse(res.data ?? {})
}

/**
 * Get user available models
 *
 * type=chat 时只取对话类模型：聊天模式的下拉不该出现音频/图像/视频模型。
 */
export async function getUserModels(
  group: string,
  type?: string
): Promise<ModelOption[]> {
  const res = await api.get(API_ENDPOINTS.USER_MODELS, {
    params: type ? { group, type } : { group },
  })
  const { data } = res
  requireServerSuccess(data)

  if (!data.success || !Array.isArray(data.data)) {
    return []
  }

  return data.data.map((model: string) => ({
    label: model,
    value: model,
  }))
}

export type PlaygroundGroupPayload = {
  groups: GroupOption[]
  groupCategories: GroupCategorySetting
}

/**
 * Get user groups together with the admin-defined group categories shown in
 * the vendor/category → group → model selection flow.
 */
export async function getUserGroups(): Promise<PlaygroundGroupPayload> {
  const res = await api.get(API_ENDPOINTS.USER_GROUPS)
  const { data } = res
  requireServerSuccess(data)

  const fallbackCategories = defaultGroupCategorySetting()
  if (!data.success || !data.data) {
    return { groups: [], groupCategories: fallbackCategories }
  }

  const groupData = data.data as Record<
    string,
    { desc: string; ratio: number | string }
  >

  // label is for button display (name only); desc is for dropdown content
  const groups = Object.entries(groupData).map(([group, info]) => ({
    label: group,
    value: group,
    ratio: info.ratio,
    desc: info.desc,
  }))
  const groupCategories = data.group_categories
    ? parseGroupCategorySetting(data.group_categories, fallbackCategories)
    : fallbackCategories
  return { groups, groupCategories }
}

export type PlaygroundWebSearchResult = {
  title: string
  url: string
  snippet: string
}

export async function searchPlaygroundWeb(
  query: string,
  signal?: AbortSignal
): Promise<PlaygroundWebSearchResult[]> {
  const res = await api.post(
    API_ENDPOINTS.WEB_SEARCH,
    { query, max_results: 6 },
    { signal, skipErrorHandler: true } as Record<string, unknown>
  )
  requireServerSuccess(res.data)
  const items = res.data?.data?.results
  if (!Array.isArray(items)) return []
  return items.filter(
    (item: unknown): item is PlaygroundWebSearchResult =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as PlaygroundWebSearchResult).title === 'string' &&
      typeof (item as PlaygroundWebSearchResult).url === 'string'
  )
}
