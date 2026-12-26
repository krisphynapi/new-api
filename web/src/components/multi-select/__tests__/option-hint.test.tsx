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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'

import { MultiSelect } from '@/components/multi-select'

test('hinted options show the hint in the dropdown and mark their chips without changing the chip name', async () => {
  const user = userEvent.setup()
  render(
    <MultiSelect
      options={[
        { value: 'alias', label: 'alias', hint: 'Redirects to upstream' },
        { value: 'plain', label: 'plain' },
      ]}
      selected={['alias', 'plain']}
      onChange={() => undefined}
      copyChipOnClick
    />
  )

  expect(screen.getByRole('button', { name: 'alias' })).toBeVisible()
  expect(screen.getByTitle('Redirects to upstream')).toHaveAttribute(
    'aria-hidden',
    'true'
  )
  expect(screen.getAllByTitle('Redirects to upstream')).toHaveLength(1)

  await user.click(screen.getByRole('combobox'))
  expect(screen.getByRole('option', { name: /^alias/ })).toHaveTextContent(
    'Redirects to upstream'
  )
  expect(screen.getByRole('option', { name: 'plain' })).not.toHaveTextContent(
    'Redirects to upstream'
  )
})

test('option labels take the flexible column while suffixes and hints stay in fixed right-aligned columns', async () => {
  const user = userEvent.setup()
  render(
    <MultiSelect
      options={[
        { value: 'a', label: 'Short label', hint: 'Description A' },
        {
          value: 'b',
          label: 'A much longer group label',
          hint: 'Description B',
        },
      ]}
      selected={[]}
      onChange={() => undefined}
      renderOptionSuffix={() => (
        <span data-testid='suffix' className='flex shrink-0 items-center' />
      )}
    />
  )

  await user.click(screen.getByRole('combobox'))
  const [first, second] = screen.getAllByRole('option')
  const firstLabel = within(first).getByText('Short label')
  const firstHint = within(first).getByText('Description A')
  const firstSuffix = within(first).getByTestId('suffix')

  expect(firstLabel).toHaveClass('min-w-0', 'flex-1', 'truncate')
  expect(firstSuffix).toHaveClass('shrink-0')
  expect(firstHint).toHaveClass('w-40', 'shrink-0', 'truncate', 'text-right')

  const secondLabel = within(second).getByText('A much longer group label')
  expect(secondLabel).toHaveClass('flex-1')
  expect(within(second).getByText('Description B')).toHaveClass('w-40')
})
test('detailed option layout keeps label, suffix and full wrapping description together', async () => {
  const user = userEvent.setup()
  render(
    <MultiSelect
      optionLayout='detailed'
      options={[
        {
          value: 'long-group',
          label: '一个很长但必须完整显示的分组名称',
          hint: '原生请求 轻微提示词注入',
        },
      ]}
      selected={[]}
      onChange={() => undefined}
      renderOptionSuffix={() => <span data-testid='detailed-suffix'>0.9x</span>}
    />
  )

  await user.click(screen.getByRole('combobox'))
  const option = screen.getByRole('option')
  expect(option).toHaveTextContent('一个很长但必须完整显示的分组名称')
  expect(option).toHaveTextContent('原生请求 轻微提示词注入')
  expect(within(option).getByTestId('detailed-suffix')).toHaveTextContent(
    '0.9x'
  )

  const label = within(option).getByText('一个很长但必须完整显示的分组名称')
  const description = within(option).getByText('原生请求 轻微提示词注入')
  expect(label).toHaveClass('break-words', 'whitespace-normal')
  expect(description).toHaveClass('break-words', 'whitespace-normal')
  expect(label).not.toHaveClass('truncate')
  expect(description).not.toHaveClass('truncate')
})
