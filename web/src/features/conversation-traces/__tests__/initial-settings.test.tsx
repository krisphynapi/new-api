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
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ConversationTracesPage } from '../page'

afterEach(() => {
  vi.restoreAllMocks()
})

it('keeps the page usable when the settings response has null lists', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/settings') {
      return {
        data: {
          success: true,
          data: {
            enabled: false,
            all_groups: false,
            groups: null,
            allowed_users: null,
            excluded_users: null,
            retention_days: 17,
            max_size_mb: 1024,
          },
        },
      }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default'] } }
    }
    if (url === '/api/conversation-traces/') {
      return { data: { success: true, data: { items: [], total: 0 } } }
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <ConversationTracesPage />
    </QueryClientProvider>
  )

  expect(await screen.findByDisplayValue('17')).toBeEnabled()
  expect(
    screen.getByRole('combobox', { name: 'Groups to collect' })
  ).toBeEnabled()
  expect(screen.getAllByRole('combobox', { name: 'Users' })).toHaveLength(2)
  expect(screen.getByText('No conversation traces found')).toBeVisible()
})
