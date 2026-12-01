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

export type SurveyQuestionType =
  | 'single'
  | 'multi'
  | 'text'
  | 'rating'
  | 'nps'
  | 'date'
  | 'select'
  | 'longtext'
export type SurveyStatus = 'draft' | 'active' | 'closed'

export interface SurveyQuestion {
  id: number
  survey_id: number
  title: string
  type: SurveyQuestionType
  options?: string
  required: boolean
  sort_order: number
}

export interface Survey {
  id: number
  title: string
  description: string
  status: SurveyStatus
  allow_multiple: boolean
  created_by: number
  created_at: number
  updated_at: number
  questions?: SurveyQuestion[]
  response_count?: number
  submitted?: boolean
}

export interface SurveyResponseRecord {
  id: number
  survey_id: number
  user_id: number
  answers: string
  created_at: number
  updated_at: number
  username?: string
  display_name?: string
}

export interface SurveyPayload {
  id?: number
  title: string
  description: string
  status: SurveyStatus
  allow_multiple: boolean
  questions: Array<{
    id?: number
    title: string
    type: SurveyQuestionType
    options: string[]
    required: boolean
  }>
}

/** 用户：列出非草稿问卷（附「我是否已提交」）。 */
export async function getActiveSurveys(): Promise<Survey[]> {
  const res = await api.get<{ success: boolean; data?: Survey[] }>(
    '/api/survey/active'
  )
  return res.data?.data ?? []
}

/** 用户：问卷详情 + 我的回答。 */
export async function getSurveyDetail(id: number): Promise<{
  survey: Survey | null
  submitted: boolean
  myAnswers: string
}> {
  const res = await api.get<{
    success: boolean
    data?: { survey: Survey; submitted: boolean; my_answers: string }
  }>(`/api/survey/${id}`)
  const data = res.data?.data
  return {
    survey: data?.survey ?? null,
    submitted: Boolean(data?.submitted),
    myAnswers: data?.my_answers ?? '',
  }
}

/** 用户：提交回答。 */
export async function submitSurvey(
  id: number,
  answers: Record<string, string | string[]>
) {
  const res = await api.post(`/api/survey/${id}/submit`, { answers })
  return res.data as { success: boolean; message?: string }
}

/** 管理员：列出全部问卷（含草稿与提交数）。 */
export async function getAdminSurveys(): Promise<Survey[]> {
  const res = await api.get<{ success: boolean; data?: Survey[] }>(
    '/api/survey/admin/surveys'
  )
  return res.data?.data ?? []
}

/** 管理员：问卷详情。 */
export async function getAdminSurvey(id: number): Promise<Survey | null> {
  const res = await api.get<{ success: boolean; data?: Survey }>(
    `/api/survey/admin/surveys/${id}`
  )
  return res.data?.data ?? null
}

/** 管理员：新建或更新问卷。 */
export async function saveSurvey(payload: SurveyPayload) {
  const res = payload.id
    ? await api.put(`/api/survey/admin/surveys/${payload.id}`, payload)
    : await api.post('/api/survey/admin/surveys', payload)
  return res.data as { success: boolean; message?: string }
}

/** 管理员：删除问卷。 */
export async function deleteSurvey(id: number) {
  const res = await api.delete(`/api/survey/admin/surveys/${id}`)
  return res.data as { success: boolean; message?: string }
}

/** 管理员：查看某问卷的全部回答。 */
export async function getSurveyResponses(
  id: number
): Promise<SurveyResponseRecord[]> {
  const res = await api.get<{
    success: boolean
    data?: SurveyResponseRecord[]
  }>(`/api/survey/admin/surveys/${id}/responses`)
  return res.data?.data ?? []
}

/** 解析题目选项（后端以 JSON 字符串存储）。 */
export function parseSurveyOptions(question: SurveyQuestion): string[] {
  if (!question.options) return []
  try {
    const parsed = JSON.parse(question.options)
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : []
  } catch {
    return []
  }
}
