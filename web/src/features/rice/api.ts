import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type RiceMyStats = {
  enabled: boolean
  checked_in_today: boolean
  checkin_required: boolean
  today: { remaining_tokens: number; limit_tokens: number; used_tokens: number }
  permanent: { remaining_tokens: number; used_tokens: number }
  invite: {
    count: number
    today_joined: number
    recent_joined: number
    total_reward_tokens: number
    reward_per_user_tokens: number
  }
  settings: {
    daily_base_tokens: number
    daily_max_tokens: number
    invite_reward_tokens: number
    site_total_cap_tokens: number
    groups: string[]
    require_checkin: boolean
  }
}

export type RiceGlobalStats = {
  used_tokens: number
  remaining_tokens: number
  total_tokens: number
}

export type RiceAdminConfig = {
  enabled: boolean
  daily_base_e: number
  daily_max_e: number
  invite_reward_e: number
  site_total_cap_e: number
  groups: string[]
  require_checkin: boolean
}

export type RiceModelUsageRow = {
  model_name: string
  tokens: number
  requests: number
  user_limit_tokens: number
  global_limit_tokens: number
}

/** 用户面板行：在用量基础上带本人/全站额度与剩余（-1 = 该维度不限）。 */
export type RiceModelQuotaRow = RiceModelUsageRow & {
  my_tokens: number
  user_remaining_tokens: number
  global_remaining_tokens: number
}

export async function getRiceMyStats(): Promise<RiceMyStats> {
  const res = await api.get('/api/user/rice/stats')
  return requireServerSuccess(res.data).data
}

export async function getRiceGlobalStats(): Promise<RiceGlobalStats> {
  const res = await api.get('/api/user/rice/global')
  return requireServerSuccess(res.data).data
}

export type RiceLeaderboardItem = {
  rank: number
  name: string
  used_tokens: number
  is_me: boolean
}

export type RiceLeaderboard = {
  items: RiceLeaderboardItem[]
  me: RiceLeaderboardItem | null
}

export async function getRiceLeaderboard(
  limit = 12
): Promise<RiceLeaderboard> {
  const res = await api.get(`/api/user/rice/leaderboard?limit=${limit}`)
  const data = requireServerSuccess(res.data).data
  return {
    items: data?.items ?? [],
    me: data?.me ?? null,
  }
}

export async function getRiceModelUsage(): Promise<RiceModelQuotaRow[]> {
  const res = await api.get('/api/user/rice/models')
  return requireServerSuccess(res.data).data.items ?? []
}

export async function getRiceAdminConfig(): Promise<RiceAdminConfig> {
  const res = await api.get('/api/option/rice')
  return requireServerSuccess(res.data).data
}

export async function saveRiceAdminConfig(
  cfg: RiceAdminConfig
): Promise<RiceAdminConfig> {
  const res = await api.put('/api/option/rice', cfg)
  return requireServerSuccess(res.data).data
}

export type RiceAdminOverview = {
  users: number
  active_today: number
  daily_limit_tokens: number
  daily_used_tokens: number
  daily_total_used_tokens: number
  permanent_tokens: number
  invite_reward_tokens: number
  site_cap_tokens: number
}

export type RiceAdminUser = {
  user_id: number
  username: string
  email: string
  status: number
  daily_limit_tokens: number
  daily_used_tokens: number
  daily_total_used_tokens: number
  permanent_tokens: number
  permanent_used_tokens: number
  invite_reward_tokens: number
  updated_at: number
}

export async function getRiceAdminOverview(): Promise<RiceAdminOverview> {
  const res = await api.get('/api/rice/admin/overview')
  return requireServerSuccess(res.data).data
}

export async function listRiceAdminUsers(params: {
  keyword?: string
  p?: number
  page_size?: number
}): Promise<{
  items: RiceAdminUser[]
  total: number
  page: number
  page_size: number
}> {
  const q = new URLSearchParams()
  if (params.keyword) q.set('keyword', params.keyword)
  q.set('p', String(params.p ?? 1))
  q.set('page_size', String(params.page_size ?? 20))
  const res = await api.get(`/api/rice/admin/users?${q.toString()}`)
  return requireServerSuccess(res.data).data
}

export async function adjustRiceAdminUser(
  userId: number,
  body: {
    daily_limit_delta?: number
    permanent_delta?: number
    daily_used_delta?: number
  }
): Promise<RiceAdminUser> {
  const res = await api.post(`/api/rice/admin/users/${userId}/adjust`, body)
  return requireServerSuccess(res.data).data
}

export async function listRiceModelLimits(): Promise<RiceModelUsageRow[]> {
  const res = await api.get('/api/rice/admin/model-limits')
  return requireServerSuccess(res.data).data.items ?? []
}

export async function saveRiceModelLimit(body: {
  model_name: string
  user_limit_tokens: number
  global_limit_tokens: number
}): Promise<void> {
  const res = await api.post('/api/rice/admin/model-limits', body)
  requireServerSuccess(res.data)
}

export type RiceTask = {
  key: string
  reward_tokens: number
  completed: boolean
  claimed: boolean
  claimed_at: number
}

export async function getRiceTasks(): Promise<RiceTask[]> {
  const res = await api.get('/api/user/rice/tasks')
  return requireServerSuccess(res.data).data.items ?? []
}

export async function claimRiceTask(key: string): Promise<{
  key: string
  reward_tokens: number
  permanent_tokens: number
}> {
  const res = await api.post(`/api/user/rice/tasks/${key}/claim`)
  return requireServerSuccess(res.data).data
}
