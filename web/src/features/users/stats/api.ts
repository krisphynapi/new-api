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
/**
 * spec 065 · 用户统计 API
 *
 * 把「时间段」与「粒度」拆成两个独立维度：
 *   range       —— 看多久（1d / 1w / 1m / 1y），决定 new_users 的口径
 *   granularity —— 按什么分桶（hour / day / week / month）
 *
 * 旧版只有 granularity，窗口长度硬编码（day=30 天），导致「一天增加 200 多个用户」
 * 的误读 —— 后端已同步改为两个维度。
 */
import { api } from '@/lib/api'

/** 时间段：一天 / 一周 / 一个月 / 一年 */
export type UserStatsRange = '1d' | '1w' | '1m' | '1y'

/** 粒度：按小时 / 按天 / 按周 / 按月 */
export type UserStatsGranularity = 'hour' | 'day' | 'week' | 'month'

export interface UserStatsOverview {
  total_users: number
  enabled: number
  disabled: number
  never_login: number
  new_users: number
  active_users: number
  active_rate: number
  avg_hourly_active: number
  avg_daily_active: number
  active_rate_30d: number
  window_hours: number
  /** 预删除标记账号数 */
  pre_deleted: number
  /** 封禁（禁用）账号数 */
  banned: number
}

/** 邀请关系图节点（支持多层邀请链 A→B→C） */
export interface UserStatsInviteNode {
  id: number
  username: string
  inviter_id: number
  status: number
  pre_deleted: number
  created_at: number
  last_login_at: number
}

/** 预删除 / 封禁账号及其邀请者（关系图数据） */
export interface UserStatsFlaggedUser {
  id: number
  username: string
  inviter_id: number
  inviter_username: string
  status: number
  pre_deleted: number
  invitee_quota_at_signup: number
  pre_delete_at: number
}

export interface UserStatsSeriesPoint {
  label: string
  ts: number
  new_users: number
  active_users: number
  /** spec 072：该桶内的签到次数 */
  checkins: number
}

/**
 * spec 072 · 签到统计。
 *
 * ★ 口径：`checkins` 有唯一索引 (user_id, checkin_date) → 一人一天最多一条，
 * 所以「今日签到人数」与「今日签到次数」在**同一天内**相等；
 * 跨天累计的**次数**会大于**人数**（同一人天天签会被计多次）。
 */
export interface UserStatsCheckin {
  enabled: boolean
  today_users: number
  today_count: number
  month_users: number
  month_count: number
  total_count: number
}

export interface UserStatsGroupRow {
  group: string
  count: number
}

export interface UserStatsRoleRow {
  role: number
  count: number
}

export interface UserStatsResponse {
  overview: UserStatsOverview
  /** spec 072：签到统计 */
  checkin: UserStatsCheckin
  /** 实际生效的时间段 */
  range: UserStatsRange
  /**
   * 实际生效的粒度。
   *
   * 可能因「桶数兜底」与请求值不同（例：1d × month 只有 1 个点 → 自动降到 hour；
   * 1y × hour 有 8760 个点 → 自动升到 week）。与 `requested_granularity`
   * 不一致时前端要给出「已自动调整」提示。
   */
  granularity: UserStatsGranularity
  requested_granularity: UserStatsGranularity
  buckets: number
  series: UserStatsSeriesPoint[]
  by_group: UserStatsGroupRow[]
  by_role: UserStatsRoleRow[]
  pre_deleted_users: UserStatsFlaggedUser[]
  risk_accounts: UserStatsFlaggedUser[]
  invite_graph: UserStatsInviteNode[]
  generated_at: number
}

/** 一次性返回全部「时间段 × 粒度」组合（all=1） */
export interface AllUserStatsResponse {
  variants: Record<string, UserStatsResponse>
  generated_at: number
}

type ApiResponse<T = unknown> = {
  success: boolean
  message?: string
  data?: T
}

type UserGrowth = {
  overview: Pick<
    UserStatsOverview,
    'total_users' | 'new_users' | 'active_users' | 'active_rate'
  >
  series: Pick<UserStatsSeriesPoint, 'label' | 'new_users' | 'active_users'>[]
  granularity: UserStatsGranularity
}

export async function getUserGrowth(
  range: UserStatsRange,
  granularity: UserStatsGranularity
): Promise<ApiResponse<UserGrowth>> {
  const res = await api.get('/api/user/stats', {
    params: { range, granularity, summary: 1 },
  })
  return res.data
}

/** 用户统计（仅 root）。只读接口，无副作用。 */
export async function getUserStats(
  range: UserStatsRange,
  granularity: UserStatsGranularity
): Promise<ApiResponse<UserStatsResponse>> {
  const res = await api.get('/api/user/stats', {
    params: { range, granularity },
  })
  return res.data
}

/**
 * 一次性拉取全部「时间段 × 粒度」组合。
 * 页面只在首次进入/手动刷新时请求一次，之后切换维度全部走本地缓存，
 * 不再出现 loading 闪烁。
 */
export async function getAllUserStats(): Promise<
  ApiResponse<AllUserStatsResponse>
> {
  const res = await api.get('/api/user/stats', { params: { all: 1 } })
  return res.data
}
