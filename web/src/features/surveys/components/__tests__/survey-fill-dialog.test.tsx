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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import type { Survey, SurveyQuestion } from '../../api'
import { SurveyFillDialog } from '../survey-fill-dialog'

const questions: SurveyQuestion[] = [
  {
    id: 1,
    survey_id: 1,
    title: '单选题目',
    type: 'single',
    options: '["A","B"]',
    required: true,
    sort_order: 0,
  },
  {
    id: 2,
    survey_id: 1,
    title: '多选题目',
    type: 'multi',
    options: '["X","Y"]',
    required: false,
    sort_order: 1,
  },
  {
    id: 3,
    survey_id: 1,
    title: '填空题目',
    type: 'text',
    options: '',
    required: false,
    sort_order: 2,
  },
]

const survey: Survey = {
  id: 1,
  title: '体验调查',
  description: '请填写',
  status: 'active',
  allow_multiple: false,
  created_by: 1,
  created_at: 0,
  updated_at: 0,
  questions,
}

const submitted: Array<Record<string, string | string[]>> = []

async function renderFillDialog(options?: { myAnswers?: string }) {
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: {
        survey,
        submitted: Boolean(options?.myAnswers),
        my_answers: options?.myAnswers ?? '',
      },
    },
  }))
  vi.spyOn(api, 'post').mockImplementation(async (_url, body) => {
    submitted.push(body as Record<string, string | string[]>)
    return { data: { success: true } }
  })

  render(
    <SurveyFillDialog
      open
      onOpenChange={() => {}}
      surveyId={1}
      onSubmitted={() => {}}
    />
  )

  await screen.findByText('体验调查')
}

afterEach(() => {
  cleanup()
  submitted.length = 0
  vi.restoreAllMocks()
})

test('shows every question with its required marker', async () => {
  await renderFillDialog()

  expect(await screen.findByText(/单选题目/)).toBeInTheDocument()
  expect(screen.getByText(/多选题目/)).toBeInTheDocument()
  expect(screen.getByText(/填空题目/)).toBeInTheDocument()
  // 只有第一题是必填
  expect(screen.getAllByText('*')).toHaveLength(1)
})

test('blocks submission while a required question is unanswered', async () => {
  await renderFillDialog()

  await userEvent.click(screen.getByRole('button', { name: /submit/i }))

  await waitFor(() => expect(api.post).not.toHaveBeenCalled())
})

test('submits the selected answers once every required question is answered', async () => {
  await renderFillDialog()

  await userEvent.click(screen.getByRole('radio', { name: 'A' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'X' }))
  await userEvent.type(screen.getByPlaceholderText(/your answer/i), '很好')

  await userEvent.click(screen.getByRole('button', { name: /submit/i }))

  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1))
  expect(submitted[0]).toEqual({
    answers: { '1': 'A', '2': ['X'], '3': '很好' },
  })
})

test('restores previously submitted answers when reopening', async () => {
  await renderFillDialog({ myAnswers: JSON.stringify({ '1': 'B' }) })

  await waitFor(() =>
    expect(screen.getByRole('radio', { name: 'B' })).toBeChecked()
  )
})
