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
*/
import { api } from '@/lib/api'

export type LuckyWheelPrize = {
  id: string
  name: string
  probability: number
  stock: number
  quota: number
  type: string
  content: string
  order: number
}

export type LuckyWheelMilestone = {
  id: string
  threshold: number
  tickets: number
}

export type LuckyWheelRankingTier = {
  rank: number
  tickets: number
}

export type LuckyWheelConfig = {
  enabled: boolean
  money_per_chance: number
  chance_validity_days: number
  daily_draw_limit: number
  prizes: LuckyWheelPrize[]
  milestones: LuckyWheelMilestone[]
  ranking_enabled: boolean
  ranking_tiers: LuckyWheelRankingTier[]
}

export type LuckyWheelDrawRecord = {
  id: number
  user_id: number
  chance_id: number
  drawn_at: number
  prize_id: string
  prize_name: string
  quota_amount: number
  prize_type: string
  content: string
}

export type LuckyWheelMilestoneView = {
  enabled: boolean
  total_recharged: number
  milestones: Array<{
    id: string
    threshold: number
    tickets: number
    reached: boolean
    granted: boolean
  }>
}

export type LuckyWheelMyView = {
  enabled: boolean
  available: number
  drawn_today: number
  daily_limit: number
  records: LuckyWheelDrawRecord[]
  records_total: number
}

export type LuckyWheelDrawResult = {
  prize_id: string
  prize_name: string
  prize_type: string
  quota: number
  content: string
  angle: number
  available_chances: number
  drawn_today: number
}

export async function getLuckyWheelConfig(): Promise<LuckyWheelConfig> {
  const res = await api.get<{ success: boolean; data: LuckyWheelConfig }>(
    '/api/lucky-wheel/config'
  )
  return res.data.data
}

export async function getMyLuckyWheel(): Promise<LuckyWheelMyView> {
  const res = await api.get<{ success: boolean; data: LuckyWheelMyView }>(
    '/api/lucky-wheel/me'
  )
  return res.data.data
}

export async function drawLuckyWheel(): Promise<LuckyWheelDrawResult> {
  const res = await api.post<{ success: boolean; data: LuckyWheelDrawResult }>(
    '/api/lucky-wheel/draw'
  )
  return res.data.data
}

export async function getLuckyWheelMilestone(): Promise<LuckyWheelMilestoneView> {
  const res = await api.get<{ success: boolean; data: LuckyWheelMilestoneView }>(
    '/api/lucky-wheel/milestone'
  )
  return res.data.data
}

export type LuckyWheelStats = {
  total_draws: number
  total_tickets_granted: number
  prize_counts: Record<string, number>
  recent_draws: LuckyWheelDrawRecord[]
}

export async function getLuckyWheelStats(): Promise<LuckyWheelStats> {
  const res = await api.get<{ success: boolean; data: LuckyWheelStats }>(
    '/api/lucky-wheel/admin/stats')
  return res.data.data
}

export async function getAdminLuckyWheelConfig(): Promise<LuckyWheelConfig> {
  const res = await api.get<{ success: boolean; data: LuckyWheelConfig }>(
    '/api/lucky-wheel/admin/config')
  return res.data.data
}
