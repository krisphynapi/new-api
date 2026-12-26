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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'

import { ApiKeyGroupsSelector } from '../api-key-groups-selector'

const options = [
  { value: 'deepseek', label: 'deepseek', desc: '', ratio: 0.015 },
  {
    value: 'Verification before use',
    label: 'Verification before use',
    desc: '使用前请在<个人资料>页完成非大陆用户认证',
    ratio: 99,
  },
]

it('shows the group name as the option label and keeps the description as a hint', async () => {
  const user = userEvent.setup()
  render(
    <ApiKeyGroupsSelector
      options={options}
      value={[]}
      maxCount={5}
      onChange={() => undefined}
    />
  )

  await user.click(screen.getByRole('combobox'))

  const groupOption = screen
    .getAllByRole('option')
    .find((option) => option.textContent?.includes('Verification before use'))
  expect(groupOption).toBeTruthy()
  // 描述只作为副文本出现，不能取代分组名；倍率也必须同时可见
  expect(groupOption?.textContent).toContain('使用前请在')
  expect(groupOption?.textContent).toContain('99x')
  expect(
    screen
      .getAllByRole('option')
      .some((option) => option.textContent?.trim().startsWith('使用前请在'))
  ).toBe(false)
})

it('filters the selectable groups by the chosen vendor card', async () => {
  const user = userEvent.setup()
  render(
    <ApiKeyGroupsSelector
      options={[
        { value: 'gpt-main', label: 'gpt-main', desc: 'GPT', ratio: 1 },
        {
          value: 'claude-main',
          label: 'claude-main',
          desc: 'Claude',
          ratio: 2,
        },
        { value: 'claude-backup', label: 'claude-backup', ratio: 3 },
      ]}
      value={[]}
      maxCount={5}
      groupCategories={{
        categories: [
          { id: 'openai', name: 'OpenAI', icon: 'OpenAI' },
          { id: 'anthropic', name: 'Anthropic / Claude', icon: 'Claude.Color' },
        ],
        assignments: {
          'gpt-main': 'openai',
          'claude-main': 'anthropic',
          'claude-backup': 'anthropic',
        },
      }}
      onChange={() => undefined}
    />
  )

  const openaiCard = screen.getByRole('button', { name: /OpenAI/ })
  expect(openaiCard).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('combobox'))
  expect(
    screen
      .getAllByRole('option')
      .some((option) => option.textContent?.includes('gpt-main'))
  ).toBe(true)
  expect(
    screen
      .getAllByRole('option')
      .some((option) => option.textContent?.includes('claude-main'))
  ).toBe(false)
  await user.keyboard('{Escape}')

  await user.click(screen.getByRole('button', { name: /Anthropic \/ Claude/ }))
  expect(
    screen.getByRole('button', { name: /Anthropic \/ Claude/ })
  ).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('combobox'))
  const labels = screen
    .getAllByRole('option')
    .map((option) => option.textContent ?? '')
  expect(labels.some((label) => label.includes('claude-main'))).toBe(true)
  expect(labels.some((label) => label.includes('claude-backup'))).toBe(true)
  expect(labels.some((label) => label.includes('gpt-main'))).toBe(false)
})

it('shows four vendor cards per page and switches pages', async () => {
  const user = userEvent.setup()
  const groups = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6']
  render(
    <ApiKeyGroupsSelector
      options={groups.map((value) => ({ value, label: value, ratio: 1 }))}
      value={[]}
      maxCount={5}
      groupCategories={{
        categories: groups.map((id, index) => ({
          id,
          name: `Vendor ${index + 1}`,
          icon: 'OpenAI',
        })),
        assignments: Object.fromEntries(groups.map((group) => [group, group])),
      }}
      onChange={() => undefined}
    />
  )

  expect(screen.getByRole('button', { name: /Vendor 1/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Vendor 4/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Vendor 5/ })).toBeNull()
  const previous = screen.getByRole('button', { name: /Previous|上一页/ })
  const next = screen.getByRole('button', { name: /Next|下一页/ })
  expect(previous).toBeDisabled()

  await user.click(next)
  expect(screen.getByRole('button', { name: /Vendor 5/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Vendor 6/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Vendor 1/ })).toBeNull()
  expect(next).toBeDisabled()

  await user.click(screen.getByRole('button', { name: /Previous|上一页/ }))
  expect(screen.getByRole('button', { name: /Vendor 1/ })).toBeInTheDocument()
})
