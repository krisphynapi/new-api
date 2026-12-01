/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { api } from '@/lib/api'

export interface WildMonkeyChannelView {
  id: number
  name: string
  upstream: string
  key_hint: string
  access_key: string
  strip_mode: string
  /** 自定义注入词 */
  inject_prompt: string
  /** 注入方式：none / append / separate / replace */
  inject_mode: string
  /** 选用的运营内置提示词（0 = 不用） */
  preset_id: number
  /** 调试模式：抓请求体/响应体存库供自查 */
  debug_capture: boolean
  enabled: boolean
  requests: number
  traffic_in: number
  traffic_out: number
  quota_used: number
  last_used_at: number
  created_at: number
}

export interface WildMonkeySummary {
  requests: number
  bytes_in: number
  bytes_out: number
  quota: number
  channels: number
}

export interface WildMonkeyPricing {
  price_per_gb: number
  price_text: string
  currency: string
  max_channels: number
  description: string
}

export interface WildMonkeyStripMode {
  value: string
  label: string
  desc: string
}

export interface WildMonkeyInfo {
  has_space: boolean
  channels: WildMonkeyChannelView[]
  summary: WildMonkeySummary
  pricing: WildMonkeyPricing
  strip_modes: WildMonkeyStripMode[]
}

export interface WildMonkeyConnectionChannel {
  id: number
  name: string
  base_url: string
  access_key: string
  upstream: string
  strip_mode: string
  curl: { openai: string }
}

export interface WildMonkeyConnection {
  base_url: string
  channels: WildMonkeyConnectionChannel[]
}

export interface WildMonkeyUsageItem {
  id: number
  channel_id: number
  request_id: string
  bytes_in: number
  bytes_out: number
  quota: number
  pre_consumed: number
  status: string
  error: string
  created_at: number
}

export async function getWildMonkeyInfo(): Promise<WildMonkeyInfo> {
  const res = await api.get<{ success: boolean; data: WildMonkeyInfo }>(
    '/api/inject-center/info'
  )
  return res.data.data
}

export async function createWildMonkeySpace(password: string) {
  const res = await api.post<{ success: boolean; message?: string }>(
    '/api/inject-center/space',
    { password }
  )
  return res.data
}

export async function createWildMonkeyChannel(payload: {
  name: string
  upstream: string
  upstream_key: string
  strip_mode: string
  /** 自定义注入词（多段用空行分隔） */
  inject_prompt?: string
  /** 注入方式：none / append / separate / replace */
  inject_mode?: string
  /** 选用的运营内置提示词（0 = 不用，用它替代自己的注入词） */
  preset_id?: number
  /** 调试模式：把请求体/响应体存库供自查 */
  debug_capture?: boolean
  allow_private_upstream: boolean
}) {
  const res = await api.post<{
    success: boolean
    message?: string
    data?: { channel: WildMonkeyChannelView; access_key: string }
  }>('/api/inject-center/channels', payload)
  return res.data
}

export async function updateWildMonkeyChannel(
  id: number,
  payload: Record<string, unknown>
) {
  const res = await api.put<{
    success: boolean
    message?: string
    data?: { channel: WildMonkeyChannelView }
  }>(`/api/inject-center/channels/${id}`, payload)
  return res.data
}

export async function deleteWildMonkeyChannel(id: number) {
  const res = await api.delete<{ success: boolean; message?: string }>(
    `/api/inject-center/channels/${id}`
  )
  return res.data
}

export async function rotateWildMonkeyKey(id: number) {
  const res = await api.post<{
    success: boolean
    message?: string
    data?: { access_key: string }
  }>(`/api/inject-center/channels/${id}/rotate-key`)
  return res.data
}

/** 用量明细的一页结果。 */
export interface WildMonkeyUsagePage {
  items: WildMonkeyUsageItem[]
  summary: WildMonkeySummary
  total: number
  page: number
  page_size: number
}

/** 用量明细的查询条件。 */
export interface WildMonkeyUsageParams {
  /** 页码，从 1 开始 */
  page?: number
  /** 每页条数，默认 20 */
  pageSize?: number
  /** 空 = 全部；not_success = 只看失败（含 upstream_error / rejected） */
  status?: string
}

/**
 * 取用量明细（分页 + 状态筛选）。
 *
 * 失败记录与成功记录一视同仁地返回，前端默认不过滤 —— 只有在用户主动
 * 选「仅失败」时才筛。这样「请求为什么没成」不会再被成功记录淹没。
 */
export async function getWildMonkeyUsage(
  params: WildMonkeyUsageParams = {}
): Promise<WildMonkeyUsagePage> {
  const res = await api.get<{ success: boolean; data: WildMonkeyUsagePage }>(
    '/api/inject-center/usage',
    {
      params: {
        page: params.page ?? 1,
        page_size: params.pageSize ?? 20,
        ...(params.status ? { status: params.status } : {}),
      },
    }
  )
  return res.data.data
}

export async function getWildMonkeyConnection(): Promise<WildMonkeyConnection> {
  const res = await api.get<{
    success: boolean
    data: WildMonkeyConnection
  }>('/api/inject-center/connection')
  return res.data.data
}

// ============================================================================
// 运营看板（root / 管理员）
// ============================================================================

export interface WildMonkeyOpsOverview {
  channels: number
  enabled_channels: number
  spaces: number
  active_users: number
  requests: number
  failed_requests: number
  bytes_in: number
  bytes_out: number
  quota: number
  total_quota: number
  total_bytes: number
}

export interface WildMonkeyOpsUser {
  user_id: number
  username: string
  channels: number
  requests: number
  bytes_in: number
  bytes_out: number
  quota: number
  failed_requests: number
  last_used_at: number
}

export interface WildMonkeyOpsChannel {
  id: number
  user_id: number
  username: string
  name: string
  upstream: string
  strip_mode: string
  enabled: boolean
  requests: number
  bytes_in: number
  bytes_out: number
  quota: number
  last_used_at: number
  created_at: number
  failed_requests: number
  total_requests: number
}

export interface WildMonkeyOpsFailure {
  error: string
  status: string
  count: number
}

export interface WildMonkeyOpsUpstream {
  upstream: string
  channels: number
  users: number
  requests: number
  bytes: number
  quota: number
  failed_requests: number
  total_requests: number
  last_used_at: number
}

export interface WildMonkeyOps {
  overview: WildMonkeyOpsOverview
  users: WildMonkeyOpsUser[]
  channels: WildMonkeyOpsChannel[]
  failures: WildMonkeyOpsFailure[]
  upstreams: WildMonkeyOpsUpstream[]
}

/**
 * getWildMonkeyOps 取运营看板数据。
 *
 * window_hours=0 表示只看累计值；否则统计最近 N 小时的窗口数据。
 */
export async function getWildMonkeyOps(params: {
  window_hours?: number
  limit?: number
} = {}): Promise<WildMonkeyOps> {
  const res = await api.get<{
    success: boolean
    data: WildMonkeyOps
  }>('/api/inject-center/admin/ops', { params })
  return res.data.data
}

/**
 * blockWildMonkeyUpstream 封禁某个上游上的全部野生猴子渠道。
 *
 * 停用所有指向该上游的渠道，并转掉它们的调用密钥 —— 客户端手里的旧 key
 * 立刻失效。
 */
export async function blockWildMonkeyUpstream(upstream: string): Promise<{
  success: boolean
  message?: string
  data?: { channels_disabled: number; users_affected: number }
}> {
  const res = await api.post('/api/inject-center/admin/ops/block-upstream', {
    upstream,
  })
  return res.data
}

// ============================================================================
// 请求级参数映射
// ============================================================================

/** 参数映射支持的操作。 */
export type WildMonkeyRuleOp = 'set' | 'delete' | 'append' | 'trim_replace'

export interface WildMonkeyRule {
  id: number
  channel_id: number
  sort: number
  /** 路径：a.b / a[0].b / a[*].b */
  path: string
  op: WildMonkeyRuleOp
  value: string
  enabled: boolean
  created_at: number
  updated_at: number
}

export async function getWildMonkeyRules(
  channelId: number
): Promise<WildMonkeyRule[]> {
  const res = await api.get<{ success: boolean; data: { items: WildMonkeyRule[] } }>(
    `/api/inject-center/channels/${channelId}/rules`
  )
  return res.data.data.items ?? []
}

export async function createWildMonkeyRule(
  channelId: number,
  payload: { path: string; op: WildMonkeyRuleOp; value: string; sort?: number; enabled?: boolean }
) {
  const res = await api.post(`/api/inject-center/channels/${channelId}/rules`, payload)
  return res.data
}

export async function updateWildMonkeyRule(
  channelId: number,
  ruleId: number,
  payload: { path: string; op: WildMonkeyRuleOp; value: string; sort?: number; enabled?: boolean }
) {
  const res = await api.put(
    `/api/inject-center/channels/${channelId}/rules/${ruleId}`,
    payload
  )
  return res.data
}

export async function deleteWildMonkeyRule(channelId: number, ruleId: number) {
  const res = await api.delete(
    `/api/inject-center/channels/${channelId}/rules/${ruleId}`
  )
  return res.data
}

// ============================================================================
// 调试抓包
// ============================================================================

export interface WildMonkeyCapture {
  id: number
  channel_id: number
  request_id: string
  /** 客户端原始请求体（列表接口里为空，详情才有） */
  body_in: string
  /** 改写后真正发往上游的请求体 */
  body_out: string
  /** 上游响应体（流式只存开头一段） */
  resp_body: string
  body_in_bytes: number
  body_out_bytes: number
  resp_bytes: number
  stream: boolean
  truncated: boolean
  stripped: string
  status: string
  http_code: number
  expires_at: number
  created_at: number
}

export interface WildMonkeyCapturePage {
  items: WildMonkeyCapture[]
  total: number
  page: number
  page_size: number
}

export async function getWildMonkeyCaptures(
  params: { channelId?: number; page?: number; pageSize?: number } = {}
): Promise<WildMonkeyCapturePage> {
  const res = await api.get<{ success: boolean; data: WildMonkeyCapturePage }>(
    '/api/inject-center/captures',
    {
      params: {
        channel_id: params.channelId ?? 0,
        page: params.page ?? 1,
        page_size: params.pageSize ?? 20,
      },
    }
  )
  return res.data.data
}

export async function getWildMonkeyCapture(
  captureId: number
): Promise<WildMonkeyCapture> {
  const res = await api.get<{ success: boolean; data: WildMonkeyCapture }>(
    `/api/inject-center/captures/${captureId}`
  )
  return res.data.data
}

export async function deleteWildMonkeyCapture(captureId: number) {
  const res = await api.delete(`/api/inject-center/captures/${captureId}`)
  return res.data
}

export async function clearWildMonkeyCaptures(channelId?: number) {
  const res = await api.delete('/api/inject-center/captures', {
    params: { channel_id: channelId ?? 0 },
  })
  return res.data
}

// ============================================================================
// 内置提示词
// ============================================================================

export interface WildMonkeyPreset {
  id: number
  name: string
  summary: string
  prompt: string
  sort: number
  enabled: boolean
  created_by: number
  created_at: number
  updated_at: number
}

/** 用户端：只取启用中的预设（单选使用）。 */
export async function getWildMonkeyPresets(): Promise<WildMonkeyPreset[]> {
  const res = await api.get<{ success: boolean; data: { items: WildMonkeyPreset[] } }>(
    '/api/inject-center/presets'
  )
  return res.data.data.items ?? []
}

/** 运营端：列出全部预设（含停用）。 */
export async function adminListWildMonkeyPresets(): Promise<WildMonkeyPreset[]> {
  const res = await api.get<{ success: boolean; data: { items: WildMonkeyPreset[] } }>(
    '/api/inject-center/admin/presets'
  )
  return res.data.data.items ?? []
}

export async function adminCreateWildMonkeyPreset(payload: {
  name: string
  summary?: string
  prompt: string
  sort?: number
  enabled?: boolean
}) {
  const res = await api.post('/api/inject-center/admin/presets', payload)
  return res.data
}

export async function adminUpdateWildMonkeyPreset(
  id: number,
  payload: { name: string; summary?: string; prompt: string; sort?: number; enabled?: boolean }
) {
  const res = await api.put(`/api/inject-center/admin/presets/${id}`, payload)
  return res.data
}

export async function adminDeleteWildMonkeyPreset(id: number) {
  const res = await api.delete(`/api/inject-center/admin/presets/${id}`)
  return res.data
}
