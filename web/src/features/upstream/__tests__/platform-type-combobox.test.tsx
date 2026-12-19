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
import { expect, test, vi } from 'vitest'

import { UpstreamAccountDialog } from '../account-dialog'

test('platform type dropdown searches and filters like the logs group combobox', async () => {
  const user = userEvent.setup()
  render(
    <UpstreamAccountDialog open onOpenChange={vi.fn()} onSaved={vi.fn()} />
  )

  const input = screen.getByRole('combobox', { name: 'Platform type' })
  expect(input).toHaveValue('Auto detect')

  await user.click(screen.getByRole('button', { name: 'Platform type' }))
  await user.clear(input)
  await user.type(input, 'Sub')
  const listbox = await screen.findByRole('listbox')
  const option = within(listbox).getByRole('option', { name: 'Sub2API' })
  expect(within(listbox).queryByRole('option', { name: 'New API' })).toBeNull()

  await user.click(option)
  expect(input).toHaveValue('Sub2API')
})
