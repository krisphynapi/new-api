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
  // 描述只作为副文本出现，不能取代分组名
  expect(groupOption?.textContent).toContain('使用前请在')
  expect(
    screen
      .getAllByRole('option')
      .some((option) => option.textContent?.trim().startsWith('使用前请在'))
  ).toBe(false)
})
