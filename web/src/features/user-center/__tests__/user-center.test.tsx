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
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { UserCenter, type UserCenterTab } from '../index'

vi.mock('@/features/users/stats', () => ({ UserStatsAreaChart: () => null }))
const permissions = new Set<string>()
vi.mock('@/lib/admin-permissions', () => ({
  hasPermission: (_user: unknown, resource: string) =>
    permissions.has(resource),
}))
vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({ auth: { user: { id: 1, role: 100 } } }),
}))
vi.mock('@/features/users', () => ({
  Users: () => <div data-testid='pane-users' />,
}))
vi.mock('@/features/access-v2/components/access-v2-panel', () => ({
  AccessV2Panel: () => <div data-testid='risk-panel' />,
}))

function renderCenter(resources: string[], tab?: UserCenterTab) {
  resources.forEach((r) => permissions.add(r))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        overview: {
          total_users: 8,
          new_users: 3,
          active_users: 4,
          active_rate: 0.5,
        },
        series: [],
        stats: {
          bound_total: 7,
          today_checked_in: 2,
          today_checkin_rate: 28.6,
        },
      },
    },
  })
  render(
    <QueryClientProvider client={client}>
      <UserCenter tab={tab} />
    </QueryClientProvider>
  )
  return get
}

describe('UserCenter', () => {
  beforeEach(() => permissions.clear())
  afterEach(() => vi.restoreAllMocks())
  it('shows accounts first and only loads the selected section on keyboard activation', async () => {
    const user = userEvent.setup()
    const get = renderCenter(['user', 'user_stats', 'risk', 'qq_binding'])
    const stats = screen.getByRole('button', {
      name: 'User Statistics',
      expanded: false,
    })
    expect(
      screen.getByTestId('pane-users').compareDocumentPosition(stats) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(get).not.toHaveBeenCalled()
    stats.focus()
    await user.keyboard('{Enter}')
    expect(stats).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByText(/4 · 50%/)).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith('/api/user/stats', {
      params: { summary: 1, range: '1w', granularity: 'day' },
    })
    expect(get).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('risk-panel')).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'QQ Bindings', expanded: false })
    )
    expect(await screen.findByText('28.6%')).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', {
        name: 'Access control console',
        expanded: false,
      })
    )
    expect(await screen.findByTestId('risk-panel')).toBeInTheDocument()
  })
  it.each(['stats', 'insights'] as const)(
    'opens statistics for legacy %s links without opening risk',
    async (tab) => {
      renderCenter(['user', 'risk', 'user_stats'], tab)
      expect(await screen.findByText('Total users')).toBeInTheDocument()
      expect(screen.queryByTestId('risk-panel')).not.toBeInTheDocument()
      expect(screen.getByTestId('pane-users')).toBeInTheDocument()
    }
  )
  it('opens risk directly for risk-only readers without requesting statistics', async () => {
    const get = renderCenter(['risk'])
    expect(await screen.findByTestId('risk-panel')).toBeInTheDocument()
    expect(screen.queryByTestId('pane-users')).not.toBeInTheDocument()
    expect(get).not.toHaveBeenCalled()
  })
  it('does not expose risk to a statistics-only reader even when the request fails', async () => {
    const get = renderCenter(['user', 'user_stats'])
    get.mockResolvedValue({ data: { success: false } })
    await userEvent.click(
      screen.getByRole('button', { name: 'User Statistics' })
    )
    expect(
      await screen.findByText('Failed to load user statistics')
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Access control console' })
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('pane-users')).toBeInTheDocument()
  })
  it('keeps restricted sections hidden on legacy links', () => {
    renderCenter(['user'], 'insights')
    expect(screen.getByTestId('pane-users')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
  it('shows a permission notice when no section is readable', () => {
    renderCenter([])
    expect(
      screen.getByText('You do not have permission to perform this action.')
    ).toBeInTheDocument()
  })
})
