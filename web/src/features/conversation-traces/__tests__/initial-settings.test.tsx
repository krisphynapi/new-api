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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import { ConversationTracesPage } from '../page'

const settings = {
  enabled: false,
  all_groups: false,
  groups: null,
  models: null,
  allowed_users: null,
  excluded_users: null,
  retention_days: 17,
  max_size_mb: 1024,
}

let client: QueryClient

beforeEach(() => {
  vi.spyOn(authSession, 'getFreshAuthHeaders').mockResolvedValue({})
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/settings') {
      return { data: { success: true, data: settings } }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default'] } }
    }
    if (url === '/api/channel/models_enabled') {
      return { data: { success: true, data: ['example-model'] } }
    }
    if (url === '/api/conversation-traces/') {
      return { data: { success: true, data: { items: [], total: 0 } } }
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ConversationTracesPage />
    </QueryClientProvider>
  )
})

afterEach(() => {
  client.clear()
})

it('keeps the page usable when the settings response has null lists', async () => {
  expect(await screen.findByDisplayValue('17')).toBeEnabled()
  expect(
    screen.getByRole('combobox', { name: 'Groups to collect' })
  ).toBeEnabled()
  expect(
    screen.getByRole('combobox', { name: 'Models to collect' })
  ).toBeEnabled()
  expect(screen.getByRole('combobox', { name: 'Always collect' })).toBeEnabled()
  expect(screen.getByRole('combobox', { name: 'Never collect' })).toBeEnabled()
  expect(screen.getByText('No conversation traces found')).toBeVisible()
})

it('saves and clears the model allowlist independently of user exceptions', async () => {
  const user = userEvent.setup()
  const save = vi.spyOn(api, 'put').mockImplementation(async (_url, body) => ({
    data: { success: true, data: body },
  }))
  const models = await screen.findByRole('combobox', {
    name: 'Models to collect',
  })
  await user.click(models)
  await user.click(await screen.findByRole('option', { name: 'example-model' }))

  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith(
      '/api/conversation-traces/settings',
      {
        ...settings,
        groups: [],
        models: ['example-model'],
        allowed_users: [],
        excluded_users: [],
      },
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  await waitFor(() => expect(models).toBeEnabled())
  await user.click(models)
  await user.keyboard('{Backspace}')
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith(
      '/api/conversation-traces/settings',
      {
        ...settings,
        groups: [],
        models: [],
        allowed_users: [],
        excluded_users: [],
      },
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
})
