import { fetchTokenKeysBatch } from '@/features/keys/api'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { CreateImageTaskResponse, ImageTaskListResponse } from './types'

// ---------------------------------------------------------------------------
// 模型列表 — 通过 /v1/models 过滤 image-generation 模型。
// 离线任务的模型选择仍然来自当前可用生图模型（动态，非硬编码）。
// ---------------------------------------------------------------------------

export type ImageGenModelOption = {
  label: string
  value: string
}

type V1ModelEntry = {
  id: string
  object?: string
  supported_endpoint_types?: string[]
}

export async function getImageModels(
  token: string
): Promise<ImageGenModelOption[]> {
  const res = await fetch('/v1/models', {
    headers: { Authorization: `Bearer ${token}` },
  })

  let body: { data?: V1ModelEntry[] }
  try {
    body = await res.json()
  } catch {
    return []
  }

  if (!res.ok || !Array.isArray(body.data)) {
    return []
  }

  const options = (body.data as V1ModelEntry[])
    .filter((m) => {
      if (!m || typeof m.id !== 'string') return false
      const eps = m.supported_endpoint_types ?? []
      if (eps.length > 0) {
        return eps.includes('image-generation')
      }
      return /image|dall-?e|flux|seedream|imagen|sdxl|stable-diffusion|mj_|midjourney/i.test(
        m.id
      )
    })
    .map((m) => ({ label: m.id, value: m.id }))

  const seen = new Set<string>()
  return options
    .filter((o) => {
      if (seen.has(o.value)) return false
      seen.add(o.value)
      return true
    })
    .sort((a, b) => a.label.localeCompare(b.label))
}

// ---------------------------------------------------------------------------
// 用户密钥（token）列表
// ---------------------------------------------------------------------------

export type UserTokenOption = {
  id: number
  name: string
  group: string
  /** Groups an auto token may pick; empty for a fixed-group token. */
  autoGroups: string[]
  status: number
  key?: string
}

type TokenApiResponse = {
  success: boolean
  data?: {
    items?: Array<{
      id?: number
      name?: string
      group?: string
      auto_groups?: string[] | null
      status?: number
      [k: string]: unknown
    }>
    [k: string]: unknown
  }
  [k: string]: unknown
}

export async function getUserTokens(): Promise<UserTokenOption[]> {
  try {
    const items: NonNullable<NonNullable<TokenApiResponse['data']>['items']> =
      []
    for (let page = 1; ; page += 1) {
      const res = await api.get<TokenApiResponse>(
        `/api/token/?p=${page}&size=100`
      )
      const body = res.data
      // /api/token/ 返回分页对象 {page,page_size,total,items:[]}
      if (
        !body ||
        !body.success ||
        !body.data ||
        !Array.isArray(body.data.items)
      ) {
        break
      }
      items.push(...body.data.items)
      const total = Number(body.data.total)
      if (
        body.data.items.length === 0 ||
        (Number.isFinite(total) && items.length >= total) ||
        (!Number.isFinite(total) && body.data.items.length < 100)
      ) {
        break
      }
    }
    return items
      .filter((t) => t && typeof t.id === 'number')
      .map((t) => ({
        id: t.id as number,
        name: (t.name as string) || `#${t.id}`,
        group: (t.group as string) || 'default',
        autoGroups: Array.isArray(t.auto_groups) ? t.auto_groups : [],
        status: (t.status as number) ?? 1,
      }))
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------
// 离线任务 CRUD
// ---------------------------------------------------------------------------

export type VoiceOption = {
  id: string
  name?: string
  language?: string
  gender?: string
  model?: string
}

/** 代理上游音色列表（媒体页音频处理用）。 */
export async function getGroupVoices(
  group: string,
  model: string
): Promise<VoiceOption[]> {
  try {
    const res = await api.get<{ success: boolean; data?: VoiceOption[] }>(
      '/api/image-tasks/voices',
      { params: { group, model } }
    )
    return Array.isArray(res.data?.data) ? res.data.data : []
  } catch {
    return []
  }
}

export type MediaType = 'image' | 'audio' | 'video'

/** Load every enabled model in the selected group; submission validates task type. */
export async function getGroupMediaModels(
  group: string,
  type: MediaType
): Promise<ImageGenModelOption[]> {
  const res = await api.get<{ success: boolean; data?: string[] }>(
    '/api/image-tasks/models',
    { params: { group, type } }
  )
  const list = requireServerSuccess(res.data).data
  if (!Array.isArray(list)) return []
  return list.map((id) => ({ label: id, value: id }))
}

/** All configured groups, or an empty list when the user has no key. */
export async function getMediaGroups(type: MediaType): Promise<string[]> {
  const res = await api.get<{ success: boolean; data?: string[] }>(
    '/api/image-tasks/groups',
    { params: { type } }
  )
  const data = requireServerSuccess(res.data).data
  return Array.isArray(data) ? data : []
}

// 批量取明文 key 后，用第一个可用 key 查生图模型
export async function getImageModelsForTokenIds(
  tokenIds: number[]
): Promise<ImageGenModelOption[]> {
  if (tokenIds.length === 0) return []
  let key = ''
  try {
    const res = await fetchTokenKeysBatch(tokenIds)
    const keys = res?.data?.keys
    for (const id of tokenIds) {
      const k = keys?.[id]
      if (k) {
        key = k
        break
      }
    }
  } catch {
    key = ''
  }
  if (!key) return []
  return getImageModels(key)
}

// 音频（TTS）模型：从 /v1/models 过滤出音频相关模型（tts/audio/speech/voice）。
export async function getAudioModels(
  token: string
): Promise<ImageGenModelOption[]> {
  const res = await fetch('/v1/models', {
    headers: { Authorization: `Bearer ${token}` },
  })
  let body: { data?: V1ModelEntry[] }
  try {
    body = await res.json()
  } catch {
    return []
  }
  if (!res.ok || !Array.isArray(body.data)) return []
  const seen = new Set<string>()
  return (body.data as V1ModelEntry[])
    .filter(
      (m) =>
        m &&
        typeof m.id === 'string' &&
        /(^|[-_])(tts|audio|speech|voice)/i.test(m.id)
    )
    .map((m) => m.id)
    .filter((id) => {
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    .sort((a, b) => a.localeCompare(b))
    .map((id) => ({ label: id, value: id }))
}

export async function getAudioModelsForTokenIds(
  tokenIds: number[]
): Promise<ImageGenModelOption[]> {
  if (tokenIds.length === 0) return []
  let key = ''
  try {
    const res = await fetchTokenKeysBatch(tokenIds)
    const keys = res?.data?.keys
    for (const id of tokenIds) {
      const k = keys?.[id]
      if (k) {
        key = k
        break
      }
    }
  } catch {
    key = ''
  }
  if (!key) return []
  return getAudioModels(key)
}

export async function createImageTask(payload: {
  group: string
  token_id: number
  task_type: string
  model: string
  prompt: string
  size: string
  quality: string
  n: number
}): Promise<CreateImageTaskResponse> {
  const res = await api.post<CreateImageTaskResponse>(
    '/api/image-tasks/',
    payload
  )
  return res.data
}

/** 上传一张参考图/蒙版，返回自托管 URL（spec 258）。 */
export async function uploadImageReference(
  file: File
): Promise<{ url: string; name: string; size: number }> {
  const form = new FormData()
  form.append('file', file)
  const res = await api.post<{
    success: boolean
    message?: string
    data?: { url: string; name: string; size: number }
  }>('/api/image-tasks/reference', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  })
  const data = res.data?.data
  if (!res.data?.success || !data?.url) {
    throw new Error(res.data?.message || 'upload failed')
  }
  return data
}

export async function getImageTasks(params?: {
  start?: number
  num?: number
}): Promise<ImageTaskListResponse> {
  const res = await api.get<ImageTaskListResponse>('/api/image-tasks/', {
    params,
  })
  return res.data
}

// 音频（TTS）离线任务：与图像任务共用 /api/image-tasks，通过 media_type=audio 区分。
export async function createAudioTask(payload: {
  group: string
  token_id: number
  model: string
  text: string
  voice: string
  format: string
}): Promise<CreateImageTaskResponse> {
  const res = await api.post<CreateImageTaskResponse>('/api/image-tasks/', {
    media_type: 'audio',
    task_type: 'generate',
    ...payload,
  })
  return res.data
}

// 视频离线任务（spec 174）：与图像/音频任务共用 /api/image-tasks，media_type=video。
export async function createVideoTask(payload: {
  group: string
  token_id: number
  model: string
  prompt: string
  seconds: number
  size?: string
  resolution?: string
}): Promise<CreateImageTaskResponse> {
  const res = await api.post<CreateImageTaskResponse>('/api/image-tasks/', {
    media_type: 'video',
    task_type: 'generate',
    ...payload,
  })
  return res.data
}

export async function deleteImageTask(
  id: number
): Promise<{ success: boolean }> {
  const res = await api.delete<{ success: boolean }>('/api/image-tasks/', {
    data: { id },
  })
  return res.data
}

export type ImageQuotaInfo = {
  quota_bytes: number
  used_bytes: number
}

export async function getImageQuota(): Promise<ImageQuotaInfo | null> {
  try {
    const res = await api.get<{ success: boolean; data?: ImageQuotaInfo }>(
      '/api/image-tasks/quota'
    )
    return res.data?.data ?? null
  } catch {
    return null
  }
}
