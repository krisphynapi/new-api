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
  RankedSponsor,
  RankingMetric,
  RankingPeriod,
  RankingsSnapshot,
} from './types'

type RankingsResponse = {
  success: boolean
  message?: string
  data: RankingsSnapshot
}

export async function getRankings(
  period: RankingPeriod,
  metric: RankingMetric = 'token'
): Promise<RankingsResponse> {
  const res = await api.get('/api/rankings', { params: { period, metric } })
  return res.data
}

export type SponsorListResponse = {
  success: boolean
  message?: string
  data: {
    items: RankedSponsor[]
    total: number
    period_start: number
    period_end: number
  }
}

/**
 * 赞助榜（spec 039）：支持按时间段筛选统计。
 *
 * start / end 为 unix 秒，传 0 或不传表示该侧不限制。
 * 统计口径 = 真实充值（top_ups 成功单）+ 手动调账（sponsor_adjustments）。
 */
export async function getSponsors(
  start?: number,
  end?: number
): Promise<SponsorListResponse> {
  const res = await api.get('/api/rankings/sponsors', {
    params: { start: start || undefined, end: end || undefined },
  })
  return res.data
}

// ---------------------------------------------------------------------------
// 赞助榜手动调账（spec 039，仅 root）
// ---------------------------------------------------------------------------

export type SponsorUser = {
  id: number
  username: string
  display_name?: string
  email?: string
  avatar?: string
  github_id?: string
}

export type SponsorAdjustMode = 'add' | 'subtract' | 'set'

export type SponsorAdjustment = {
  id: number
  user_id: number
  amount: number
  period_start: number
  period_end: number
  note: string
  operator_id: number
  operator_name: string
  created_at: number
}

export type SponsorAdjustResult = {
  changed: boolean
  id?: number
  delta?: number
  real_total: number
  adjust_total: number
  total: number
}

/** 调账「选择账号」搜索（用户名 / ID / 邮箱）。 */
export async function searchSponsorUsers(
  q: string
): Promise<{ success: boolean; data: { items: SponsorUser[] } }> {
  const res = await api.get('/api/rankings/sponsor/search_user', {
    params: { q },
  })
  return res.data
}

/** 提交调账：增加 / 减少 / 覆盖（spec 075 起管理台只用「覆盖」）。 */
export async function adjustSponsor(payload: {
  user_id: number
  mode: SponsorAdjustMode
  amount: number
  /** 仅 mode='set' 有效：覆盖后的赞助次数（spec 075） */
  count?: number
  period_start?: number
  period_end?: number
  note?: string
}): Promise<{
  success: boolean
  message?: string
  data?: SponsorAdjustResult
}> {
  const res = await api.post('/api/rankings/sponsor/adjust', payload)
  return res.data
}

/** 某用户的调账明细。 */
export async function listSponsorAdjustments(
  userId: number
): Promise<{ success: boolean; data: { items: SponsorAdjustment[] } }> {
  const res = await api.get('/api/rankings/sponsor/adjustments', {
    params: { user_id: userId },
  })
  return res.data
}

/** 撤销某条调账记录。 */
export async function deleteSponsorAdjustment(
  id: number
): Promise<{ success: boolean; message?: string }> {
  const res = await api.delete(`/api/rankings/sponsor/adjustment/${id}`)
  return res.data
}

// ---------------------------------------------------------------------------
// 全量赞助总览（spec 045，仅 root）
// ---------------------------------------------------------------------------

/**
 * 赞助总览的一行：把「真实充值」与「手动调账」拆开列，并分别给出笔数。
 *
 * 老板需求：赞助管理要把所有赞助都列出来（线下的 + 充值的），
 * 能看到谁赞助了几次，并且能就地调整。
 */
export type SponsorOverviewRow = {
  user_id: number
  username: string
  /** 真实充值（成功单）金额 */
  real_money: number
  /** 真实充值笔数 */
  real_times: number
  /** 手动调账金额（可为负） */
  adjust_money: number
  /** 手动调账笔数 */
  adjust_times: number
  /** 合计金额（= 排行榜口径） */
  total_money: number
  /** 合计笔数 */
  total_times: number
  avatar?: string
  github_id?: string
}

/** 全量赞助总览（充值 + 调账合并，不做正数过滤，含「被扣成负数」的用户）。 */
export async function getSponsorOverview(): Promise<{
  success: boolean
  data: { items: SponsorOverviewRow[]; total: number }
}> {
  const res = await api.get('/api/rankings/sponsor/overview')
  return res.data
}
