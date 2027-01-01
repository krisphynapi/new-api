import { api } from '@/lib/http-client'

export type TelegramBindStatus = {
  bound: boolean
  telegram_mask: string
}

export type TelegramBindCode = {
  code: string
  expires_at: number
  command: string
  deep_link: string
  bot_username: string
}

export async function getTelegramBindStatus(): Promise<TelegramBindStatus> {
  const res = await api.get('/api/user/telegram/status')
  return res.data.data
}

export async function createTelegramBindCode(): Promise<TelegramBindCode> {
  const res = await api.post('/api/user/telegram/bind-code', {})
  return res.data.data
}

export type TelegramAdminItem = {
  id: number
  username: string
  email: string
  telegram_id: string
  group: string
  status: number
}

export type TelegramAdminStats = {
  bound_total: number
  today_checked_in: number
  today_checkin_rate: number
}

export async function adminListTelegramBind(params: {
  keyword?: string
  p?: number
  page_size?: number
  include_unbound?: boolean
}): Promise<{
  items: TelegramAdminItem[]
  total: number
  page: number
  page_size: number
  stats: TelegramAdminStats
}> {
  const q = new URLSearchParams()
  if (params.keyword) q.set('keyword', params.keyword)
  q.set('p', String(params.p ?? 1))
  q.set('page_size', String(params.page_size ?? 20))
  if (params.include_unbound) q.set('include_unbound', 'true')
  const res = await api.get(`/api/user/telegram/list?${q.toString()}`)
  return res.data.data
}

export async function adminSetTelegramBind(userId: number, telegramId: string) {
  const res = await api.post('/api/user/telegram/set', {
    user_id: userId,
    telegram_id: telegramId,
  })
  return res.data
}

export async function adminClearTelegramBind(userId: number) {
  const res = await api.post('/api/user/telegram/clear', { user_id: userId })
  return res.data
}
