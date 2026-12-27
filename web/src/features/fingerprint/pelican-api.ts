import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type PelicanDrawing = {
  id: number
  group: string
  model: string
  model_display: string
  prompt_id: number
  prompt_title: string
  prompt: string
  effort: string
  max_tokens: number
  duration_ms: number
  status?: 'queued' | 'running' | 'done' | 'failed'
  error?: string
  progress?: string
  trigger?: string
  review_status?: 'pending' | 'approved' | 'rejected' | 'auto' | ''
  reviewed_at?: number
  created_at: number
  started_at?: number
  finished_at?: number
}

export type PelicanDrawingDetail = PelicanDrawing & { image: string }

export type PelicanGroupSummary = {
  group: string
  total: number
  updated_at: number
  drawings: PelicanDrawing[]
}

export type PelicanDrawingPage = {
  drawings: PelicanDrawing[]
  total: number
  has_more: boolean
}

export type PelicanPrompt = {
  id: number
  title: string
  prompt: string
  enabled: boolean
  sort: number
  last_used_at: number
  created_at: number
  updated_at: number
}

export type PelicanPoolCategory = 'subject' | 'style' | 'scene'

export type PelicanPoolItem = {
  id: number
  category: PelicanPoolCategory
  name: string
  hint: string
  unit: string
  enabled: boolean
  sort: number
  is_builtin: boolean
  last_used_at: number
  created_at: number
  updated_at: number
}

export type PelicanRandomPrompt = {
  title: string
  prompt: string
}

export type PelicanTarget = {
  group: string
  model: string
  model_display?: string
}

export type PelicanSettings = {
  enabled: boolean
  interval_minutes: number
  max_tokens: number
  effort: string
  targets: PelicanTarget[]
  updated_at?: number
}

export async function getPelicanGroups(): Promise<PelicanGroupSummary[]> {
  const res = await api.get('/api/pelican/groups', { skipErrorHandler: true })
  return (
    requireServerSuccess(res.data) as {
      data: { groups: PelicanGroupSummary[] }
    }
  ).data.groups
}

export async function getPelicanGroupDrawings(params: {
  group: string
  limit?: number
  offset?: number
}): Promise<PelicanDrawingPage> {
  const res = await api.get('/api/pelican/drawings', {
    params,
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: PelicanDrawingPage }).data
}

export async function getPelicanDrawing(
  id: number
): Promise<PelicanDrawingDetail> {
  const res = await api.get(`/api/pelican/drawings/${id}`, {
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as {
      data: { drawing: PelicanDrawingDetail }
    }
  ).data.drawing
}

export async function listPelicanPrompts(): Promise<PelicanPrompt[]> {
  const res = await api.get('/api/pelican/admin/prompts', {
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as { data: { prompts: PelicanPrompt[] } }
  ).data.prompts
}

export async function createPelicanPrompt(payload: {
  title: string
  prompt: string
  enabled: boolean
}): Promise<PelicanPrompt> {
  const res = await api.post('/api/pelican/admin/prompts', payload, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { prompt: PelicanPrompt } })
    .data.prompt
}

export async function updatePelicanPrompt(
  id: number,
  payload: Partial<{
    title: string
    prompt: string
    enabled: boolean
    sort: number
  }>
): Promise<PelicanPrompt> {
  const res = await api.put(`/api/pelican/admin/prompts/${id}`, payload, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { prompt: PelicanPrompt } })
    .data.prompt
}

export async function deletePelicanPrompt(id: number): Promise<number> {
  const res = await api.delete(`/api/pelican/admin/prompts/${id}`, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { deleted: number } }).data
    .deleted
}

export async function listPelicanPoolItems(): Promise<PelicanPoolItem[]> {
  const res = await api.get('/api/pelican/admin/pool', {
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as {
      data: { items: PelicanPoolItem[] }
    }
  ).data.items
}

export async function createPelicanPoolItem(payload: {
  category: PelicanPoolCategory
  name: string
  hint: string
  unit?: string
  enabled?: boolean
}): Promise<PelicanPoolItem> {
  const res = await api.post('/api/pelican/admin/pool', payload, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { item: PelicanPoolItem } })
    .data.item
}

export async function updatePelicanPoolItem(
  id: number,
  payload: Partial<{
    name: string
    hint: string
    unit: string
    enabled: boolean
    sort: number
  }>
): Promise<PelicanPoolItem> {
  const res = await api.put(`/api/pelican/admin/pool/${id}`, payload, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { item: PelicanPoolItem } })
    .data.item
}

export async function deletePelicanPoolItem(id: number): Promise<number> {
  const res = await api.delete(`/api/pelican/admin/pool/${id}`, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { deleted: number } }).data
    .deleted
}

export async function getPelicanSettings(): Promise<PelicanSettings> {
  const res = await api.get('/api/pelican/admin/settings', {
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as { data: { settings: PelicanSettings } }
  ).data.settings
}

export async function savePelicanSettings(
  payload: PelicanSettings
): Promise<PelicanSettings> {
  const res = await api.put('/api/pelican/admin/settings', payload, {
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as { data: { settings: PelicanSettings } }
  ).data.settings
}

export async function pickPelicanRandomPrompt(): Promise<PelicanRandomPrompt> {
  const res = await api.post(
    '/api/pelican/admin/pool/random',
    {},
    { skipErrorHandler: true }
  )
  return (
    requireServerSuccess(res.data) as { data: { prompt: PelicanRandomPrompt } }
  ).data.prompt
}

export async function uploadPelicanDrawing(payload: {
  group: string
  model: string
  model_display?: string
  prompt_title?: string
  prompt?: string
  svg: string
}): Promise<PelicanDrawing> {
  const res = await api.post('/api/pelican/admin/upload-drawing', payload, {
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as { data: { drawing: PelicanDrawing } }
  ).data.drawing
}

export async function runPelicanGeneration(payload: {
  prompt_id?: number
  group: string
  model: string
}): Promise<number> {
  const res = await api.post('/api/pelican/admin/run', payload, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { queued: number } }).data
    .queued
}

export async function listPelicanAdminDrawings(
  limit = 50
): Promise<PelicanDrawing[]> {
  const res = await api.get('/api/pelican/admin/drawings', {
    params: { limit },
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as { data: { drawings: PelicanDrawing[] } }
  ).data.drawings
}

export async function getPelicanAdminDrawing(
  id: number
): Promise<PelicanDrawingDetail> {
  const res = await api.get(`/api/pelican/admin/drawings/${id}`, {
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as {
      data: { drawing: PelicanDrawingDetail }
    }
  ).data.drawing
}

export async function reviewPelicanDrawing(
  id: number,
  decision: 'approve' | 'reject'
): Promise<PelicanDrawing> {
  const res = await api.post(
    `/api/pelican/admin/drawings/${id}/review`,
    { decision },
    { skipErrorHandler: true }
  )
  return (
    requireServerSuccess(res.data) as { data: { drawing: PelicanDrawing } }
  ).data.drawing
}

export async function retryPelicanDrawing(id: number): Promise<number> {
  const res = await api.post(
    `/api/pelican/admin/drawings/${id}/retry`,
    {},
    { skipErrorHandler: true }
  )
  return (requireServerSuccess(res.data) as { data: { id: number } }).data.id
}

export async function deletePelicanDrawing(id: number): Promise<number> {
  const res = await api.delete(`/api/pelican/admin/drawings/${id}`, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { deleted: number } }).data
    .deleted
}
