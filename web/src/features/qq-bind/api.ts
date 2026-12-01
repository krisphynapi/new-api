import { api } from '@/lib/http-client'

export type QQBindStatus = {
  bound: boolean
  qq_mask: string
}

export type QQBindCode = {
  code: string
  expires_at: number
  command: string
}

export async function getQQBindStatus(): Promise<QQBindStatus> {
  const res = await api.get('/api/user/qq/status')
  return res.data.data
}

export async function createQQBindCode(): Promise<QQBindCode> {
  const res = await api.post('/api/user/qq/bind-code', {})
  return res.data.data
}

// -------- 管理员 --------
export type QQAdminItem = {
  id: number
  username: string
  email: string
  qq_id: string
  group: string
  status: number
}

export type QQAdminStats = {
  bound_total: number
  today_checked_in: number
  today_checkin_rate: number
}

export async function adminListQQBind(params: {
  keyword?: string
  p?: number
  page_size?: number
  include_unbound?: boolean
}): Promise<{ items: QQAdminItem[]; total: number; page: number; page_size: number; stats: QQAdminStats }> {
  const q = new URLSearchParams()
  if (params.keyword) q.set('keyword', params.keyword)
  q.set('p', String(params.p ?? 1))
  q.set('page_size', String(params.page_size ?? 20))
  if (params.include_unbound) q.set('include_unbound', 'true')
  const res = await api.get(`/api/user/qq/list?${q.toString()}`)
  return res.data.data
}

export async function adminSetQQBind(userId: number, qqId: string) {
  const res = await api.post('/api/user/qq/set', { user_id: userId, qq_id: qqId })
  return res.data
}

export async function adminClearQQBind(userId: number) {
  const res = await api.post('/api/user/qq/clear', { user_id: userId })
  return res.data
}
