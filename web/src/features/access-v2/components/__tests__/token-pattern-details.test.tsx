/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type ApiRequestConfig } from '@/lib/api'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { useAuthStore } from '@/stores/auth-store'

import { AccessV2Panel } from '../access-v2-panel'

const cluster = {
  kind: 'separated_prefix',
  pattern: 'zcode_*',
  count: 3,
  users: 3,
  first_at: 1,
  last_at: 2,
  sample_user_ids: [11, 22, 33],
}

function token(id: number) {
  return {
    id,
    user_id: 22,
    username: 'reviewed-user',
    display_name: 'Reviewed User',
    name: `zcode_${id}`,
    status: 1,
    remain_quota: 500_000,
    unlimited_quota: false,
    used_quota: 250_000,
    created_time: 123,
    accessed_time: 456,
    key: 'secret-token-value',
  }
}

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <AccessV2Panel />
    </QueryClientProvider>
  )
}

describe('token pattern details', () => {
  beforeEach(() => {
    useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role: 100 })

    vi.spyOn(api, 'get').mockImplementation(
      async (url: string, config?: ApiRequestConfig) => {
        if (url === '/api/account-access/gate') {
          return { data: { success: true, data: { enforce: false } } } as never
        }
        if (url === '/api/account-access/rules') {
          return {
            data: {
              success: true,
              data: { rules: [], default_mode: 'shadow', shadow_report: [] },
            },
          } as never
        }
        if (url === '/api/account-access/token-patterns') {
          return {
            data: { success: true, data: { clusters: [cluster] } },
          } as never
        }
        if (url === '/api/account-access/token-patterns/tokens') {
          const params = config?.params as { page: number }
          return {
            data: {
              success: true,
              data: {
                items: [token(params.page === 1 ? 1 : 51)],
                total: 51,
                page: params.page,
                page_size: 50,
              },
            },
          } as never
        }
        throw new Error(`Unexpected GET ${url}`)
      }
    )
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { id: 1, status: 2 } },
    } as never)
  })

  afterEach(() => {
    cleanup()
    useAuthStore.getState().auth.reset()
    vi.restoreAllMocks()
  })

  it('shows matching token fields without credentials and pages through all matches', async () => {
    const user = userEvent.setup()
    renderPanel()

    await user.click(await screen.findByRole('button', { name: /zcode_\*/ }))

    expect(await screen.findByText('zcode_1')).toBeInTheDocument()
    expect(screen.getByText('reviewed-user')).toBeInTheDocument()
    expect(screen.getByText('Reviewed User')).toBeInTheDocument()
    const firstTokenRow = screen.getByRole('row', { name: /zcode_1/ })
    const firstTokenCells = within(firstTokenRow).getAllByRole('cell')
    expect(firstTokenCells[4]).toHaveTextContent(
      formatQuotaWithCurrency(500_000, { showSymbol: false })
    )
    expect(firstTokenCells[5]).toHaveTextContent(
      formatQuotaWithCurrency(250_000, { showSymbol: false })
    )
    expect(screen.getByText('Database matches: 51')).toBeInTheDocument()
    expect(screen.queryByText('secret-token-value')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Go to next page' }))
    expect(await screen.findByText('zcode_51')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Revoke' }))
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Confirm revoke token',
    })
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    expect(api.post).toHaveBeenCalledWith(
      '/api/account-access/tokens/51/revoke',
      {
        reason: '',
      }
    )
  })

  it('allows pattern details for read-only admins without showing revoke actions', async () => {
    const user = userEvent.setup()
    useAuthStore.getState().auth.setUser({
      id: 5,
      username: 'limited-admin',
      role: 10,
      permissions: {
        admin_permissions: {
          risk: { read: true, write: false },
          risk_ban: { ban: false },
        },
      },
    })
    renderPanel()

    await user.click(await screen.findByRole('button', { name: /zcode_\*/ }))
    expect(await screen.findByText('zcode_1')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Revoke' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Revoke all' })
    ).not.toBeInTheDocument()
  })

  it('hides token patterns and sends no pattern request without risk read permission', async () => {
    useAuthStore.getState().auth.setUser({
      id: 5,
      username: 'limited-admin',
      role: 10,
      permissions: { admin_permissions: {} },
    })
    renderPanel()

    expect(
      await screen.findByText('Higher shadow coverage is safer')
    ).toBeInTheDocument()
    expect(
      screen.queryByText('Token name pattern distribution (Top 10)')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('tab', { name: 'Token name farming' })
    ).not.toBeInTheDocument()
    expect(api.get).not.toHaveBeenCalledWith(
      '/api/account-access/token-patterns',
      expect.anything()
    )
  })

  it('blocks a bulk action when its scope preview fails to load', async () => {
    const user = userEvent.setup()
    vi.mocked(api.post).mockRejectedValueOnce(new Error('preview failed'))
    renderPanel()

    await user.click(await screen.findByRole('button', { name: 'Revoke all' }))
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Revoke every token in this pattern?',
    })

    expect(
      within(dialog).getByText(
        'Could not count affected objects. Close this dialog and retry before confirming.'
      )
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Revoke all' })
    ).toBeDisabled()
    expect(api.post).toHaveBeenCalledTimes(1)
  })
})
