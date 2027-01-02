import { isAxiosError, type AxiosResponse } from 'axios'

import { api } from '@/lib/api'
import { getFreshAuthHeaders } from '@/lib/auth-session'
import { requireServerSuccess } from '@/lib/server-error-message'

const TRACE_API = '/api/conversation-traces'
const TRACE_REQUEST = { skipAuthRefresh: true }
export const TRACE_PAGE_SIZE = 50

export const traceSettingsQueryKey = ['conversation-trace-settings'] as const
export const traceListQueryKey = ['conversation-traces'] as const

export type TraceMode = 'conversation' | 'rawdata' | 'both'

export type ConversationTraceSettings = {
  enabled: boolean
  mode: TraceMode
  all_groups: boolean
  groups: string[]
  models: string[]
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
  counted?: boolean
  turns?: number
  tool_calls?: number
  messages: number
  size: number
}

export type RawTraceSummary = {
  id: string
  request_id?: string
  upstream_request_id?: string
  response_id?: string
  request_started_at: string
  created_at: string
  duration_ms: number
  username?: string
  protocol?: string
  upstream_protocol?: string
  model?: string
  upstream_model?: string
  response_model?: string
  channel_id?: number
  channel_name?: string
  channel_type?: number
  retry_index?: number
  stream: boolean
  status_code: number
  usage?: unknown
  session_id?: string
  prompt_cache_key?: string
  size: number
  truncated?: boolean
  error?: string
  upload_chunk?: string
  uploaded_at?: string
  uploaded_file?: string
}

export type RawTraceRecord = RawTraceSummary & {
  version: number
  content_type?: string
  request_content_encoding?: string
  response_content_encoding?: string
  usage?: unknown
  usage_events?: unknown[]
  request_method?: string
  upstream_url?: string
  request_headers?: Record<string, string[]>
  response_headers?: Record<string, string[]>
  request?: unknown
  response?: unknown
  stream_events?: string[]
  request_encoding?: string
  response_encoding?: string
}

export type RawTraceFilters = {
  model?: string
  protocol?: string
  channel?: string
  status_code?: string
}

export type TraceFilters = {
  model?: string
  group?: string
  user_id?: string
  protocol?: string
  min_turns?: string
  max_turns?: string
  min_tool_calls?: string
  max_tool_calls?: string
}

export type TraceFilterOptions = {
  models: string[]
  groups: string[]
  protocols: string[]
  users: { id: number; username: string }[]
}

export const traceFilterOptionsKey = [...traceListQueryKey, 'filters'] as const

export async function getTraceFilterOptions(): Promise<TraceFilterOptions> {
  await getFreshAuthHeaders()
  return value(await api.get(`${TRACE_API}/filters`, TRACE_REQUEST))
}

export type CleanupPreview = { count: number; size: number; token: string }
type CleanupResult = {
  deleted: number
  failed: number
  skipped: number
  size: number
}

export async function previewTraceCleanup(): Promise<CleanupPreview> {
  await getFreshAuthHeaders()
  return value(
    await api.post(`${TRACE_API}/cleanup/preview`, {}, TRACE_REQUEST)
  )
}

export async function cleanupConversationTraces(
  token: string
): Promise<CleanupResult> {
  await getFreshAuthHeaders()
  return value(
    await api.post(
      `${TRACE_API}/cleanup`,
      { token },
      { ...TRACE_REQUEST, singleUseAuthorization: true }
    )
  )
}

export type TraceStats = {
  conversations: number
  events: number
  turns: number
  messages: number
  tool_calls: number
  size: number
  pending: number
}

type ReconcileResult = {
  scanned: number
  merged: number
  failed: number
  remaining: number
}

type TraceListData = {
  stats?: TraceStats
  filtered_stats?: TraceStats
  items: ConversationTraceSummary[] | null
  total: number
  page: number
  page_size: number
}
type TraceDeleteResult = { deleted: string[] | null; failed: string[] | null }
type ApiEnvelope<T> = { success: boolean; data: T; message?: string }

function value<T>(response: AxiosResponse<ApiEnvelope<T>>): T {
  return requireServerSuccess(response.data).data
}

type TraceSettingsResponse = Omit<
  ConversationTraceSettings,
  'mode' | 'groups' | 'models' | 'allowed_users' | 'excluded_users'
> & {
  mode?: TraceMode | null
  groups?: string[] | null
  models?: string[] | null
  allowed_users?: number[] | null
  excluded_users?: number[] | null
}

function normalizeTraceSettings(
  settings: TraceSettingsResponse
): ConversationTraceSettings {
  return {
    ...settings,
    mode:
      settings.mode === 'rawdata' || settings.mode === 'both'
        ? settings.mode
        : 'conversation',
    groups: settings.groups ?? [],
    models: settings.models ?? [],
    allowed_users: settings.allowed_users ?? [],
    excluded_users: settings.excluded_users ?? [],
  }
}

export async function getTraceSettings(): Promise<ConversationTraceSettings> {
  // Access denials are concealed as 404s, so renew before sending the request.
  await getFreshAuthHeaders()
  const response = await api.get<ApiEnvelope<TraceSettingsResponse>>(
    `${TRACE_API}/settings`,
    TRACE_REQUEST
  )
  return normalizeTraceSettings(value(response))
}

export async function saveTraceSettings(
  settings: ConversationTraceSettings
): Promise<ConversationTraceSettings> {
  await getFreshAuthHeaders()
  const response = await api.put<ApiEnvelope<TraceSettingsResponse>>(
    `${TRACE_API}/settings`,
    settings,
    TRACE_REQUEST
  )
  return normalizeTraceSettings(value(response))
}

export async function getConversationTraces(
  page: number,
  filters: TraceFilters = {},
  pageSize = 20
): Promise<TraceListData> {
  await getFreshAuthHeaders()
  return value(
    await api.get(`${TRACE_API}/`, {
      ...TRACE_REQUEST,
      params: { page, page_size: pageSize, ...filters },
    })
  )
}

export async function reconcileConversationTraces(): Promise<ReconcileResult> {
  await getFreshAuthHeaders()
  return value(await api.post(`${TRACE_API}/reconcile`, {}, TRACE_REQUEST))
}

async function traceDownload(
  request: () => Promise<AxiosResponse<Blob>>
): Promise<Blob> {
  await getFreshAuthHeaders()
  try {
    const response = await request()
    if (
      !response.headers?.['content-disposition'] &&
      response.data.type.includes('json')
    ) {
      requireServerSuccess(await response.data.text().then(JSON.parse))
    }
    return response.data
  } catch (error) {
    if (isAxiosError(error)) {
      const body = error.response?.data
      if (body instanceof Blob && body.type.includes('json')) {
        const message: unknown = await body
          .text()
          .then(JSON.parse)
          .catch(() => null)
        requireServerSuccess(message)
      }
    }
    throw error
  }
}

export function downloadConversationTrace(id: string): Promise<Blob> {
  return traceDownload(() =>
    api.get(`${TRACE_API}/${encodeURIComponent(id)}/export`, {
      ...TRACE_REQUEST,
      responseType: 'blob',
    })
  )
}

function validateBatch(ids: string[]): void {
  if (ids.length === 0) {
    requireServerSuccess({
      success: false,
      message_key: 'Select at least 1 conversation',
    })
  }
}

export type TraceSelection =
  | { ids: string[] }
  | { all: true; filters: TraceFilters }

export async function exportConversationTraces(
  selection: TraceSelection
): Promise<Blob> {
  if ('ids' in selection) validateBatch(selection.ids)
  return traceDownload(() =>
    api.post(`${TRACE_API}/export`, selection, {
      ...TRACE_REQUEST,
      responseType: 'blob',
    })
  )
}

export async function deleteConversationTraces(
  selection: TraceSelection
): Promise<TraceDeleteResult> {
  if ('ids' in selection) validateBatch(selection.ids)
  await getFreshAuthHeaders()
  return value(await api.post(`${TRACE_API}/delete`, selection, TRACE_REQUEST))
}

export type RawModelStats = {
  model: string
  calls: number
  size: number
  success: number
  failed: number
  streaming: number
  truncated: number
  duration_ms: number
  input_tokens: number
  output_tokens: number
  total_tokens: number
  usage_calls: number
  uploaded_records?: number
  uploaded_size?: number
  unexported_records?: number
  unexported_size?: number
}

export type RawTraceStats = {
  calls: number
  size: number
  success: number
  failed: number
  streaming: number
  truncated: number
  duration_ms: number
  input_tokens: number
  output_tokens: number
  total_tokens: number
  usage_calls: number
  by_model?: RawModelStats[]
}

export type RawTraceListData = {
  stats?: RawTraceStats
  filtered_stats?: RawTraceStats
  items: RawTraceSummary[] | null
  total: number
  page: number
  page_size: number
}

export async function getRawTraces(
  page: number,
  filters: RawTraceFilters = {},
  pageSize = 20
): Promise<RawTraceListData> {
  await getFreshAuthHeaders()
  return value(
    await api.get(`${TRACE_API}/raw`, {
      ...TRACE_REQUEST,
      params: { page, page_size: pageSize, ...filters },
    })
  )
}

export type RawReconcileResult = {
  scanned: number
  updated: number
  failed: number
  skipped: number
  remaining: number
}

export async function reconcileRawTraces(): Promise<RawReconcileResult> {
  await getFreshAuthHeaders()
  return value(await api.post(`${TRACE_API}/raw/reconcile`, {}, TRACE_REQUEST))
}

export type RawTraceFilterOptions = {
  models: string[]
  protocols: string[]
  channels: string[]
}

export async function getRawTraceFilterOptions(): Promise<RawTraceFilterOptions> {
  await getFreshAuthHeaders()
  return value(await api.get(`${TRACE_API}/raw/filters`, TRACE_REQUEST))
}

export async function getRawTrace(id: string): Promise<RawTraceRecord> {
  await getFreshAuthHeaders()
  return value(
    await api.get(`${TRACE_API}/raw/${encodeURIComponent(id)}`, TRACE_REQUEST)
  )
}

export function downloadRawTrace(id: string): Promise<Blob> {
  return traceDownload(() =>
    api.get(`${TRACE_API}/raw/${encodeURIComponent(id)}/export`, {
      ...TRACE_REQUEST,
      responseType: 'blob',
    })
  )
}

export type RawTraceSelection =
  | { ids: string[] }
  | { all: true; filters: RawTraceFilters }

export async function exportRawTraces(
  selection: RawTraceSelection
): Promise<Blob> {
  if ('ids' in selection) validateBatch(selection.ids)
  return traceDownload(() =>
    api.post(`${TRACE_API}/raw/export`, selection, {
      ...TRACE_REQUEST,
      responseType: 'blob',
    })
  )
}

export async function deleteRawTraces(
  selection: RawTraceSelection
): Promise<TraceDeleteResult> {
  if ('ids' in selection) validateBatch(selection.ids)
  await getFreshAuthHeaders()
  return value(
    await api.post(`${TRACE_API}/raw/delete`, selection, TRACE_REQUEST)
  )
}

export type RawUploadSettings = {
  endpoint: string
  bucket: string
  region: string
  prefix: string
  access_key: string
  secret_key?: string
  proxy: string
}

export type RawUploadSettingsView = {
  endpoint: string
  bucket: string
  region: string
  prefix: string
  access_key: string
  secret_configured: boolean
  configured: boolean
  proxy: string
}

export type RawUploadChunkStatus =
  | 'ready'
  | 'uploading'
  | 'uploaded'
  | 'error'
  | 'deleted'

export type RawUploadChunk = {
  id: string
  date: string
  model: string
  file_name: string
  s3_key: string
  s3_uri: string
  size: number
  records: number
  status: RawUploadChunkStatus
  created_at: string
  uploaded_at?: string
  uploaded_bytes?: number
  error?: string
  archive_status?: string
  archive_path?: string
  archive_size?: number
  archive_sha256?: string
  archive_error?: string
}

export type RawUploadSummary = {
  unexported_records: number
  unexported_size: number
  uploaded_records: number
  uploaded_size: number
  ready_chunks: number
  uploaded_chunks: number
}

export type RawUploadPrepareStatus = {
  running: boolean
  started_at?: string
  finished_at?: string
  total_records: number
  processed_records: number
  total_bytes: number
  processed_bytes: number
  created: number
  missing_records?: number
  error?: string
}

export type RawUploadArchiveRecord = {
  time: string
  chunk_id: string
  file_name: string
  size: number
  records: number
  s3_uri: string
  archive_size: number
  archive_sha256: string
  remote_path: string
  status: string
  error?: string
}

export type RawUploadArchiveStatus = {
  configured: boolean
  auto_delete: boolean
  running: boolean
  stage?: string
  chunk_id?: string
  file_name?: string
  archive_size?: number
  archive_sha256?: string
  remote_path?: string
  error?: string
  stage_started_at?: string
  progress_bytes?: number
  progress_total_bytes?: number
  progress_percent?: number
  updated_at?: string
  history?: RawUploadArchiveRecord[]
}

export type RawTransferMetrics = {
  s3_upload_bytes_per_second: number
  archive_bytes_per_second: number
  prepare_bytes_per_second: number
  sampled_at?: string
  s3_uploaded_files_total: number
  s3_uploaded_bytes_total: number
  archive_transferred_files_total: number
  archive_transferred_bytes_total: number
}

export type RawUploadStatus = {
  settings: RawUploadSettingsView
  chunks: RawUploadChunk[]
  summary: RawUploadSummary
  prepare?: RawUploadPrepareStatus
  archive?: RawUploadArchiveStatus
  metrics?: RawTransferMetrics
}

export type RawUploadDeleteResult = {
  deleted: number
  size: number
  deleted_chunks: number
  failed: number
}

export type RawUploadDeleteGeneratedResult = {
  deleted_chunks: number
  records: number
  size: number
  failed: number
}

export const rawUploadQueryKey = ['raw-upload-status'] as const

export async function getRawUploadStatus(): Promise<RawUploadStatus> {
  await getFreshAuthHeaders()
  return value(await api.get(`${TRACE_API}/raw/upload`, TRACE_REQUEST))
}

export async function saveRawUploadSettings(
  settings: RawUploadSettings
): Promise<RawUploadSettingsView> {
  await getFreshAuthHeaders()
  return value(
    await api.put(`${TRACE_API}/raw/upload/settings`, settings, TRACE_REQUEST)
  )
}

export async function saveRawUploadArchiveSettings(
  autoDelete: boolean
): Promise<RawUploadArchiveStatus> {
  await getFreshAuthHeaders()
  return value(
    await api.put(
      `${TRACE_API}/raw/upload/archive/settings`,
      { auto_delete: autoDelete },
      TRACE_REQUEST
    )
  )
}

export async function prepareRawUpload(): Promise<RawUploadPrepareStatus> {
  await getFreshAuthHeaders()
  return value(
    await api.post(`${TRACE_API}/raw/upload/prepare`, {}, TRACE_REQUEST)
  )
}

export type RawUploadDownloadToken = {
  token: string
  url: string
  expires_at: string
}

export async function createRawUploadDownloadToken(
  id: string
): Promise<RawUploadDownloadToken> {
  await getFreshAuthHeaders()
  return value(
    await api.post(
      `${TRACE_API}/raw/upload/chunks/${encodeURIComponent(id)}/download-token`,
      {},
      TRACE_REQUEST
    )
  )
}

export async function uploadRawChunk(id: string): Promise<RawUploadChunk> {
  await getFreshAuthHeaders()
  return value(
    await api.post(
      `${TRACE_API}/raw/upload/chunks/${encodeURIComponent(id)}/upload`,
      { confirm: true },
      TRACE_REQUEST
    )
  )
}

export async function deleteUploadedRawData(): Promise<RawUploadDeleteResult> {
  await getFreshAuthHeaders()
  return value(
    await api.post(`${TRACE_API}/raw/upload/delete-uploaded`, {}, TRACE_REQUEST)
  )
}

export async function deleteGeneratedRawUpload(): Promise<RawUploadDeleteGeneratedResult> {
  await getFreshAuthHeaders()
  return value(
    await api.post(
      `${TRACE_API}/raw/upload/delete-generated`,
      {},
      TRACE_REQUEST
    )
  )
}

export async function deleteRawUploadChunk(
  id: string
): Promise<RawUploadDeleteGeneratedResult> {
  await getFreshAuthHeaders()
  return value(
    await api.post(
      `${TRACE_API}/raw/upload/chunks/${encodeURIComponent(id)}/delete`,
      {},
      TRACE_REQUEST
    )
  )
}

export type RawStorageStatus = {
  path: string
  disk_total_bytes: number
  disk_used_bytes: number
  disk_free_bytes: number
  trajectory_total_bytes: number
  raw_records_bytes: number
  jsonl_files_bytes: number
  archive_staging_bytes: number
  raw_record_count: number
  jsonl_file_count: number
  updated_at: string
}

export type RawS3Folder = {
  prefix: string
  name: string
  objects: number
  bytes: number
  latest_modified?: string
}

export type RawS3File = {
  key: string
  name: string
  size: number
  modified?: string
  etag?: string
  storage_class?: string
}

export type RawS3Browse = {
  configured: boolean
  reachable: boolean
  error?: string
  bucket: string
  root_prefix: string
  prefix: string
  folders: RawS3Folder[]
  files: RawS3File[]
  total_objects: number
  total_bytes: number
  history_objects: number
  history_bytes: number
  latest_modified?: string
  scanned_at: string
}

export type RawS3ReconcileResult = {
  scanned: number
  imported: number
  updated: number
  skipped: number
  failed: number
}

export type RawArchiveFile = {
  name: string
  path: string
  size: number
  modified?: string
}

export type RawArchiveBrowse = {
  configured: boolean
  reachable: boolean
  error?: string
  remote_path: string
  files: RawArchiveFile[]
  total_files: number
  total_bytes: number
  disk_total_bytes: number
  disk_used_bytes: number
  disk_free_bytes: number
  transferred_files: number
  transferred_bytes: number
  latest_modified?: string
  scanned_at: string
}

export const rawStorageQueryKey = ['raw-storage-status'] as const
export const rawS3BrowseQueryKey = ['raw-s3-browse'] as const
export const rawArchiveBrowseQueryKey = ['raw-archive-browse'] as const

export async function getRawStorageStatus(): Promise<RawStorageStatus> {
  await getFreshAuthHeaders()
  return value(await api.get(`${TRACE_API}/raw/storage`, TRACE_REQUEST))
}

export async function getRawS3Browser(
  prefix?: string,
  refresh?: boolean
): Promise<RawS3Browse> {
  await getFreshAuthHeaders()
  return value(
    await api.get(`${TRACE_API}/raw/s3/browse`, {
      ...TRACE_REQUEST,
      params: { prefix: prefix || undefined, refresh: refresh || undefined },
    })
  )
}

export async function reconcileRawS3(): Promise<RawS3ReconcileResult> {
  await getFreshAuthHeaders()
  return value(
    await api.post(`${TRACE_API}/raw/s3/reconcile`, {}, TRACE_REQUEST)
  )
}

export async function getRawArchiveBrowser(
  refresh?: boolean
): Promise<RawArchiveBrowse> {
  await getFreshAuthHeaders()
  return value(
    await api.get(`${TRACE_API}/raw/archive/browse`, {
      ...TRACE_REQUEST,
      params: { refresh: refresh || undefined },
    })
  )
}

export const rawAnalyticsQueryKey = ['raw-analytics'] as const

export type RawAnalyticsMetrics = {
  collected_records: number
  collected_bytes: number
  current_records: number
  current_bytes: number
  unexported_records: number
  unexported_bytes: number
  pending_files: number
  pending_bytes: number
  pending_records: number
  s3_files: number
  s3_bytes: number
  s3_records: number
  s3_unknown_record_files: number
  archive_files: number
  archive_bytes: number
  archive_records: number
  archive_unknown_record_files: number
  share: number
}

export type RawModelAnalytics = { model: string } & RawAnalyticsMetrics

export type RawAnalyticsDay = {
  date: string
  collected_records: number
  collected_bytes: number
  s3_files: number
  s3_bytes: number
  archive_files: number
  archive_bytes: number
}

export type RawAnalyticsSources = {
  s3_configured: boolean
  s3_reachable: boolean
  s3_error?: string
  archive_configured: boolean
  archive_reachable: boolean
  archive_error?: string
}

export type RawAnalyticsResponse = {
  models: RawModelAnalytics[]
  totals: RawAnalyticsMetrics
  timeline: RawAnalyticsDay[]
  sources: RawAnalyticsSources
  archive_disk_total_bytes: number
  archive_disk_used_bytes: number
  archive_disk_free_bytes: number
  generated_at: string
}

export async function getRawAnalytics(
  refresh = false
): Promise<RawAnalyticsResponse> {
  await getFreshAuthHeaders()
  return value(
    await api.get(`${TRACE_API}/raw/analytics`, {
      ...TRACE_REQUEST,
      params: refresh ? { refresh: 1 } : undefined,
    })
  )
}

export async function getTraceGroups(): Promise<string[]> {
  return value(await api.get('/api/group/'))
}
