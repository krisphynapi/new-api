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
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import type { Survey } from '../../api'
import { SurveyEditorDialog } from '../survey-editor-dialog'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// 回归：Base UI 的 Select.Value 默认渲染原始 value，
// 不传 children 会显示 `draft` / `single` 这种内部值而不是界面文案。
test('renders translated labels instead of raw select values', async () => {
  const survey: Survey = {
    id: 5,
    title: '已有问卷',
    description: '',
    status: 'active',
    allow_multiple: true,
    created_by: 1,
    created_at: 0,
    updated_at: 0,
    questions: [
      {
        id: 51,
        survey_id: 5,
        title: '单选题',
        type: 'multi',
        options: '["A","B"]',
        required: false,
        sort_order: 0,
      },
    ],
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: survey },
  })

  render(
    <SurveyEditorDialog
      open
      onOpenChange={() => {}}
      surveyId={5}
      onSaved={() => {}}
    />
  )

  const dialog = await screen.findByRole('dialog')
  // 题目题干在输入框里，等它被填充
  await waitFor(() =>
    expect(screen.getByLabelText('Question title')).toHaveValue('单选题')
  )

  const triggers = await waitFor(() => {
    const found = [...dialog.querySelectorAll('[role="combobox"]')]
    expect(found.length).toBe(3)
    return found
  })
  const texts = triggers.map((node) => node.textContent)

  expect(texts).toEqual(['Active', 'Yes', 'Multiple choice'])
  expect(texts).not.toContain('active')
  expect(texts).not.toContain('true')
  expect(texts).not.toContain('multi')
})
