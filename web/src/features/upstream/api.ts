/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { api, type ApiRequestConfig } from '@/lib/api'

const requestConfig: ApiRequestConfig = {
  skipBusinessError: true,
  skipErrorHandler: true,
}

export type UpstreamAccountType = 'newapi' | 'oneapi' | 'sub2api' | 'aggregator'

export type UpstreamAccount = {
  id: number
  name: string
  upstream_type: UpstreamAccountType
  base_url: string
  last_checked_at: number
  last_error?: string
  created_at?: number
  updated_at?: number
}

export type UpstreamAuthType = 'password' | 'token' | 'cookie'

export type UpstreamAccountDetail = UpstreamAccount & {
  auth_type?: UpstreamAuthType
  username: string
  password: string
  access_token?: string
  session_cookie?: string
}

export type UpstreamLoginConfig = {
  upstream_type?: string
  turnstile_enabled: boolean
  turnstile_site_key?: string
  provider?: string
}

export type UpstreamAccountProfile = {
  username: string
  display_name?: string
  email?: string
  group?: string
  role?: unknown
  status?: unknown
  quota?: unknown
  balance?: unknown
  used_quota?: unknown
  frozen_balance?: unknown
  total_recharged?: unknown
  request_count?: unknown
  aff_code?: string
  aff_quota?: unknown
  aff_count?: unknown
  quota_unit?: number
  kind?: string
  flavor?: string
}

export type UpstreamKey = {
  id: string
  key: string
  name: string
  group_id?: unknown
  group_name?: string
  status: 'active' | 'inactive'
  ip_whitelist: string[]
  ip_blacklist: string[]
  quota?: unknown
  used_quota?: unknown
  expires_at?: unknown
  rate_limit_5h?: unknown
  rate_limit_1d?: unknown
  rate_limit_7d?: unknown
  model_limits?: string
  unlimited_quota?: boolean
  created_time?: unknown
}

export type UpstreamGroup = {
  id: unknown
  name: string
  description?: string
  rate_multiplier?: unknown
  custom_multiplier?: unknown
}

export type UpstreamModelEntry = {
  id: string
  name: string
  vendor?: string
  description?: string
  icon?: string
  tags?: string
  quota_type?: unknown
  model_ratio?: unknown
  completion_ratio?: unknown
  cache_ratio?: unknown
  model_price?: unknown
  enable_groups?: string[]
  supported_endpoint_types?: string[]
  owner_by?: string
}

export type UpstreamPricing = {
  models: UpstreamModelEntry[]
  group_ratio: Record<string, unknown>
  vendors?: Array<Record<string, unknown>>
  usable_groups?: Record<string, unknown>
  quota_unit?: number
}

export type UpstreamUsageStats = {
  period: string
  quota?: unknown
  cost?: unknown
  request_count?: unknown
  prompt_tokens?: unknown
  completion_tokens?: unknown
  total_tokens?: unknown
  rpm?: unknown
  tpm?: unknown
  qpm?: unknown
  balance?: unknown
  quota_unit?: number
}

export type UpstreamLogEntry = {
  id?: unknown
  created_at: number
  type?: unknown
  model_name?: string
  token_name?: string
  key_name?: string
  group?: string
  channel?: unknown
  prompt_tokens?: number
  completion_tokens?: number
  quota?: unknown
  cost?: unknown
  content?: string
  request_id?: string
  ip?: string
  is_stream?: boolean
  duration_ms?: unknown
  status?: unknown
}

export type UpstreamLogPage = {
  items: UpstreamLogEntry[]
  total: number
  page: number
  page_size: number
}

export type UpstreamLogParams = {
  page?: number
  page_size?: number
  model_name?: string
  token_name?: string
  group?: string
  type?: string
  start_timestamp?: number
  end_timestamp?: number
  api_key_id?: string
}

export type UpstreamAccountPayload = {
  name?: string
  upstream_type?: UpstreamAccountType
  base_url: string
  auth_type?: UpstreamAuthType
  username?: string
  password?: string
  access_token?: string
  session_cookie?: string
  refresh_token?: string
  session_expires_at?: number
  turnstile_token?: string
}

export type UpstreamKeyPayload = {
  name: string
  group_id?: unknown
  ip_whitelist?: string[]
  ip_blacklist?: string[]
  quota?: unknown
  expires_at?: unknown
  expires_in_days?: unknown
  rate_limit_5h?: unknown
  rate_limit_1d?: unknown
  rate_limit_7d?: unknown
  model_limits?: string
  unlimited_quota?: boolean
  custom_key?: string
}

export type UpstreamKeyPatch = {
  name?: string
  group_id?: unknown
  status?: 'active' | 'inactive'
  ip_whitelist?: string[]
  ip_blacklist?: string[]
  quota?: unknown
  expires_at?: unknown
  model_limits?: string
  rate_limit_5h?: unknown
  rate_limit_1d?: unknown
  rate_limit_7d?: unknown
}

type Envelope<T> = {
  success: boolean
  message?: string
  data?: T
}

export async function listUpstreamAccounts(): Promise<Envelope<UpstreamAccount[]>> {
  const res = await api.get('/api/upstream/accounts', requestConfig)
  return res.data
}

export async function getUpstreamAccount(
  id: number
): Promise<Envelope<UpstreamAccountDetail>> {
  const res = await api.get(`/api/upstream/accounts/${id}`, requestConfig)
  return res.data
}

export async function getUpstreamLoginConfig(payload: {
  base_url: string
  upstream_type?: UpstreamAccountType
}): Promise<Envelope<UpstreamLoginConfig>> {
  const res = await api.post('/api/upstream/login-config', payload, requestConfig)
  return res.data
}

export async function createUpstreamAccount(
  payload: UpstreamAccountPayload
): Promise<Envelope<{ id: number }>> {
  const res = await api.post('/api/upstream/accounts', payload, requestConfig)
  return res.data
}

export async function updateUpstreamAccount(
  id: number,
  payload: UpstreamAccountPayload
): Promise<Envelope<unknown>> {
  const res = await api.put(`/api/upstream/accounts/${id}`, payload, requestConfig)
  return res.data
}

export async function deleteUpstreamAccount(id: number): Promise<Envelope<unknown>> {
  const res = await api.delete(`/api/upstream/accounts/${id}`, requestConfig)
  return res.data
}

export async function getUpstreamProfile(
  id: number
): Promise<Envelope<UpstreamAccountProfile>> {
  const res = await api.get(`/api/upstream/accounts/${id}/profile`, requestConfig)
  return res.data
}

export async function listUpstreamKeys(id: number): Promise<Envelope<UpstreamKey[]>> {
  const res = await api.get(`/api/upstream/accounts/${id}/keys`, requestConfig)
  return res.data
}

export async function createUpstreamKey(
  id: number,
  payload: UpstreamKeyPayload
): Promise<Envelope<UpstreamKey>> {
  const res = await api.post(`/api/upstream/accounts/${id}/keys`, payload, requestConfig)
  return res.data
}

export async function updateUpstreamKey(
  id: number,
  keyId: string,
  payload: UpstreamKeyPatch
): Promise<Envelope<UpstreamKey>> {
  const res = await api.put(
    `/api/upstream/accounts/${id}/keys/${keyId}`,
    payload,
    requestConfig
  )
  return res.data
}

export async function deleteUpstreamKey(
  id: number,
  keyId: string
): Promise<Envelope<unknown>> {
  const res = await api.delete(
    `/api/upstream/accounts/${id}/keys/${keyId}`,
    requestConfig
  )
  return res.data
}

export async function getUpstreamGroups(id: number): Promise<Envelope<UpstreamGroup[]>> {
  const res = await api.get(`/api/upstream/accounts/${id}/groups`, requestConfig)
  return res.data
}

export async function getUpstreamModels(id: number): Promise<Envelope<UpstreamPricing>> {
  const res = await api.get(`/api/upstream/accounts/${id}/models`, requestConfig)
  return res.data
}

export async function getUpstreamUsage(
  id: number,
  period = 'today'
): Promise<Envelope<UpstreamUsageStats>> {
  const config: ApiRequestConfig = {
    ...requestConfig,
    params: { period },
  }
  const res = await api.get(`/api/upstream/accounts/${id}/usage`, config)
  return res.data
}

export async function getUpstreamLogs(
  id: number,
  params: UpstreamLogParams = {}
): Promise<Envelope<UpstreamLogPage>> {
  const config: ApiRequestConfig = {
    ...requestConfig,
    params,
  }
  const res = await api.get(`/api/upstream/accounts/${id}/logs`, config)
  return res.data
}

export async function changeUpstreamPassword(
  id: number,
  payload: { old_password: string; new_password: string }
): Promise<Envelope<unknown>> {
  const res = await api.post(
    `/api/upstream/accounts/${id}/password`,
    payload,
    requestConfig
  )
  return res.data
}

export type UpstreamModelEvent = {
  id: number
  account_id: number
  account_name?: string
  event_type:
    | 'model_added'
    | 'model_removed'
    | 'price_increased'
    | 'price_decreased'
  model_name: string
  group_name: string
  field: string
  old_value: number
  new_value: number
  details?: string
  detected_at: number
}

export type UpstreamModelChangeCounts = {
  added: number
  removed: number
  price_up: number
  price_down: number
}

export type UpstreamModelChangesPage = {
  items: UpstreamModelEvent[]
  total: number
  page: number
  page_size: number
  counts: UpstreamModelChangeCounts
}

export type UpstreamModelChangesParams = {
  page?: number
  page_size?: number
  days?: number
  event_type?: string
}

export type UpstreamAccountStat = {
  account_id: number
  quota?: number
  balance?: number
  used_quota?: number
  quota_usd?: number
  used_quota_usd?: number
  request_count?: number
  usage_quota?: number
  usage_quota_usd?: number
  usage_requests?: number
  models_count?: number
  catalog_initialized?: boolean
  last_synced_at?: number
}

export type UpstreamDashboardAccount = UpstreamAccountStat & {
  name: string
  upstream_type: UpstreamAccountType
  last_checked_at?: number
  last_error?: string
}

export type UpstreamDashboard = {
  accounts_total: number
  connected_count: number
  issue_count: number
  quota_total: number
  balance_total: number
  used_quota_total: number
  usage_quota_total: number
  quota_usd_total: number
  used_quota_usd_total: number
  usage_quota_usd_total: number
  request_count_total: number
  usage_request_total: number
  models_tracked: number
  changes_7d: UpstreamModelChangeCounts
  recent_events: UpstreamModelEvent[]
  accounts: UpstreamDashboardAccount[]
}

export type UpstreamCatalogSyncResult = {
  account_id: number
  baseline: boolean
  models_count: number
  added: string[]
  removed: string[]
  events: UpstreamModelEvent[]
}

export type UpstreamAccountSyncResult = {
  account_id: number
  ok: boolean
  error?: string
  models: number
  events: number
}

export async function getUpstreamModelChanges(
  id: number,
  params: UpstreamModelChangesParams = {}
): Promise<Envelope<UpstreamModelChangesPage>> {
  const config: ApiRequestConfig = { ...requestConfig, params }
  const res = await api.get(`/api/upstream/accounts/${id}/model-changes`, config)
  return res.data
}

export async function checkUpstreamModelChanges(
  id: number
): Promise<Envelope<UpstreamCatalogSyncResult>> {
  const res = await api.post(
    `/api/upstream/accounts/${id}/model-changes/check`,
    {},
    requestConfig
  )
  return res.data
}

export async function getUpstreamDashboard(): Promise<Envelope<UpstreamDashboard>> {
  const res = await api.get('/api/upstream/dashboard', requestConfig)
  return res.data
}

export async function syncAllUpstreamAccounts(): Promise<
  Envelope<UpstreamAccountSyncResult[]>
> {
  const res = await api.post('/api/upstream/sync', {}, requestConfig)
  return res.data
}
