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
import { expect, it } from 'vitest'

import type { SurveyQuestion } from '../api'
import {
  findMissingRequiredAnswers,
  formatSurveyAnswers,
  isEmptySurveyAnswer,
  parseSurveyAnswers,
} from '../lib/answers'

function question(overrides: Partial<SurveyQuestion>): SurveyQuestion {
  return {
    id: 1,
    survey_id: 1,
    title: '题目',
    type: 'single',
    options: '["A","B"]',
    required: false,
    sort_order: 0,
    ...overrides,
  }
}

it('parses a single choice answer', () => {
  expect(parseSurveyAnswers('{"1":"A"}')).toEqual({ '1': 'A' })
})

it('parses a multiple choice answer into an array', () => {
  expect(parseSurveyAnswers('{"2":["A","C"]}')).toEqual({ '2': ['A', 'C'] })
})

it('returns an empty map for empty or invalid answer payloads', () => {
  expect(parseSurveyAnswers('')).toEqual({})
  expect(parseSurveyAnswers('not json')).toEqual({})
  expect(parseSurveyAnswers('[1,2]')).toEqual({})
})

it('treats blank strings and empty arrays as unanswered', () => {
  expect(isEmptySurveyAnswer(undefined)).toBe(true)
  expect(isEmptySurveyAnswer('  ')).toBe(true)
  expect(isEmptySurveyAnswer([])).toBe(true)
  expect(isEmptySurveyAnswer('A')).toBe(false)
  expect(isEmptySurveyAnswer(['A'])).toBe(false)
})

it('reports only required questions left unanswered', () => {
  const questions = [
    question({ id: 1, required: true }),
    question({ id: 2, required: false }),
    question({ id: 3, required: true }),
  ]

  const missing = findMissingRequiredAnswers(questions, { '2': 'B' })
  expect(missing.map((item) => item.id)).toEqual([1, 3])

  const complete = findMissingRequiredAnswers(questions, {
    '1': 'A',
    '2': 'B',
    '3': ['C'],
  })
  expect(complete).toEqual([])
})

it('formats answers in question order and marks unanswered as dash', () => {
  const questions = [
    question({ id: 1, title: '单选' }),
    question({ id: 2, title: '多选' }),
    question({ id: 3, title: '未答' }),
  ]

  const formatted = formatSurveyAnswers(questions, {
    '1': 'A',
    '2': ['X', 'Y'],
  })

  expect(formatted).toEqual([
    { title: '单选', value: 'A' },
    { title: '多选', value: 'X, Y' },
    { title: '未答', value: '-' },
  ])
})
