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
}

export type UpstreamAccountDetail = UpstreamAccount & {
  username: string
  password: string
}

export type UpstreamAccountProfile = {
  username: string
  email: string
  group: string
  balance?: unknown
  used_quota?: unknown
  frozen_balance?: unknown
  total_recharged?: unknown
  request_count?: unknown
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
  rate_multiplier?: unknown
  custom_multiplier?: unknown
}

export type UpstreamModelEntry = {
  id: string
  name: string
  raw: Record<string, unknown>
}

export type UpstreamAccountPayload = {
  name?: string
  upstream_type?: UpstreamAccountType
  base_url: string
  username: string
  password: string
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

export async function getUpstreamModels(
  id: number
): Promise<Envelope<UpstreamModelEntry[]>> {
  const res = await api.get(`/api/upstream/accounts/${id}/models`, requestConfig)
  return res.data
}

export async function getUpstreamUsage(id: number): Promise<Envelope<unknown>> {
  const res = await api.get(`/api/upstream/accounts/${id}/usage`, requestConfig)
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
