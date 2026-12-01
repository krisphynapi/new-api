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
import type { SurveyQuestion } from '../api'

export type SurveyAnswerValue = string | string[]

export type SurveyAnswers = Record<string, SurveyAnswerValue>

/** 解析答案 JSON，解析失败时返回空对象。 */
export function parseSurveyAnswers(raw: string): SurveyAnswers {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    const answers: SurveyAnswers = {}
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (Array.isArray(value)) {
        answers[key] = value.map((item) => String(item))
      } else if (typeof value === 'string') {
        answers[key] = value
      } else if (typeof value === 'number' || typeof value === 'boolean') {
        answers[key] = String(value)
      }
    }
    return answers
  } catch {
    return {}
  }
}

/** 答案是否为空（未作答 / 空串 / 空数组）。 */
export function isEmptySurveyAnswer(value: SurveyAnswerValue | undefined) {
  if (value === undefined) return true
  if (Array.isArray(value)) return value.length === 0
  return value.trim().length === 0
}

/**
 * 检查必填题是否都作答。
 *
 * 返回未作答的题目列表，空数组表示校验通过。
 */
export function findMissingRequiredAnswers(
  questions: SurveyQuestion[],
  answers: SurveyAnswers
): SurveyQuestion[] {
  return questions.filter(
    (question) =>
      question.required && isEmptySurveyAnswer(answers[String(question.id)])
  )
}

/** 把答案按题目顺序整理成「题目标题 -> 展示文本」。 */
export function formatSurveyAnswers(
  questions: SurveyQuestion[],
  answers: SurveyAnswers
): Array<{ title: string; value: string }> {
  return questions.map((question) => {
    const answer = answers[String(question.id)]
    let value = '-'
    if (Array.isArray(answer)) {
      value = answer.length > 0 ? answer.join(', ') : '-'
    } else if (answer !== undefined && answer !== null) {
      value = answer
    }
    return { title: question.title, value }
  })
}
