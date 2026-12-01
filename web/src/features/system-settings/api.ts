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

import type {
  ConfirmPaymentComplianceResponse,
  FetchUpstreamRatiosRequest,
  LogCleanupTask,
  SystemOptionsResponse,
  SystemTaskListResponse,
  SystemTaskFilters,
  SystemTaskResponse,
  UpdateOptionRequest,
  UpdateOptionResponse,
  UpdatePasskeyDomainsRequest,
  UpdatePasskeyDomainsResponse,
  UpstreamChannelsResponse,
  UpstreamRatiosResponse,
} from './types'

export async function getSystemOptions() {
  const res = await api.get<SystemOptionsResponse>('/api/option/')
  return res.data
}

export async function updateSystemOption(request: UpdateOptionRequest) {
  const res = await api.put<UpdateOptionResponse>('/api/option/', request)
  return res.data
}

/**
 * 上传公告配图：multipart 字段 image。
 * 服务端校验格式/尺寸并重编码，落盘到共享的 avatars/announcements，返回可写进 Markdown 的相对 URL。
 */
export async function uploadAnnouncementImage(file: File) {
  const form = new FormData()
  form.append('image', file)
  // 不显式设置 Content-Type，交给 axios 自动带 multipart boundary
  const res = await api.post<{
    success: boolean
    message?: string
    data?: { url: string; name: string }
  }>('/api/option/announcement-image', form)
  return res.data
}

export async function updatePasskeyDomains(
  request: UpdatePasskeyDomainsRequest
) {
  const res = await api.put<UpdatePasskeyDomainsResponse>(
    '/api/option/passkey/domains',
    request,
    {
      validateStatus: (status) =>
        (status >= 200 && status < 300) || status === 409,
    }
  )
  return res.data
}

export async function confirmPaymentCompliance() {
  const res = await api.post<ConfirmPaymentComplianceResponse>(
    '/api/option/payment_compliance',
    { confirmed: true }
  )
  return res.data
}

export async function startLogCleanupTask(targetTimestamp: number) {
  const res = await api.post<SystemTaskResponse<LogCleanupTask>>(
    '/api/system-task/log-cleanup',
    null,
    {
      params: { target_timestamp: targetTimestamp },
    }
  )
  return res.data
}

export async function getCurrentLogCleanupTask() {
  const res = await api.get<SystemTaskResponse<LogCleanupTask | null>>(
    '/api/system-task/current',
    {
      params: { type: 'log_cleanup' },
    }
  )
  return res.data
}

export async function getSystemTask(taskId: string) {
  const res = await api.get<SystemTaskResponse<LogCleanupTask>>(
    `/api/system-task/${taskId}`
  )
  return res.data
}

export async function listSystemTasks(
  limit = 20,
  filters: SystemTaskFilters = {}
) {
  const res = await api.get<SystemTaskListResponse>('/api/system-task/list', {
    params: { limit, ...filters },
  })
  return res.data
}

export async function resetModelRatios() {
  const res = await api.post<UpdateOptionResponse>(
    '/api/option/rest_model_ratio'
  )
  return res.data
}

export async function getUpstreamChannels() {
  const res = await api.get<UpstreamChannelsResponse>(
    '/api/ratio_sync/channels'
  )
  return res.data
}

export async function fetchUpstreamRatios(request: FetchUpstreamRatiosRequest) {
  const res = await api.post<UpstreamRatiosResponse>(
    '/api/ratio_sync/fetch',
    request
  )
  return res.data
}

// ---------------------------------------------------------------------------
// 邮件模板测试（spec 047，仅 root）
// ---------------------------------------------------------------------------

/** 测试发送请求参数 */
export type EmailTestRequest = {
  /** 收件邮箱 */
  to: string
  /** 场景：verification / password_reset / email_bind / email_change / security */
  scenario?: string
  /** 覆盖示例变量（可选，用于测边界值） */
  vars?: Record<string, string>
  /** true = 只渲染不发送（预览用） */
  preview_only?: boolean
}

/** 测试发送结果 */
export type EmailTestResult = {
  subject: string
  /** 渲染后的完整 HTML 邮件文档 */
  html: string
  /** 是否真的发出去了（preview_only=true 时为 false） */
  sent: boolean
  scenario: string
  to: string
}

/** 发送/预览一封测试邮件（仅 root）。 */
export async function sendTestEmail(payload: EmailTestRequest): Promise<{
  success: boolean
  message?: string
  data?: EmailTestResult
}> {
  const res = await api.post('/api/option/email_test/send', payload)
  return res.data
}
