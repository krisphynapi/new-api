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
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { UserCenter, type UserCenterTab } from '../index'

const mockHasPermission = vi.fn()

vi.mock('@/features/qq-bind/api', () => ({
  adminListQQBind: async () => ({ items: [], total: 0 }),
}))

vi.mock('@/lib/admin-permissions', () => ({
  hasPermission: (...args: unknown[]) => mockHasPermission(...args),
}))

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({ auth: { user: { id: 1, role: 100 } } }),
}))

vi.mock('@/features/users', () => ({
  Users: () => <div data-testid='pane-users' />,
}))
vi.mock('../insights', () => ({
  UserInsightsRisk: () => <div data-testid='pane-insights' />,
}))

function renderCenter(tab?: UserCenterTab) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <UserCenter tab={tab} />
    </QueryClientProvider>
  )
}

describe('UserCenter', () => {
  beforeEach(() => {
    mockHasPermission.mockReset()
  })

  it('renders insights and accounts on one page without top tabs', () => {
    mockHasPermission.mockReturnValue(true)
    renderCenter()

    expect(screen.getByTestId('pane-insights')).toBeInTheDocument()
    expect(screen.getByTestId('pane-users')).toBeInTheDocument()
    // 旧的两个切换已移除
    expect(
      screen.queryByRole('tab', { name: 'Accounts' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('tab', { name: 'Insights & Risk' })
    ).not.toBeInTheDocument()
  })

  it('keeps both sections regardless of legacy ?tab= links', () => {
    mockHasPermission.mockReturnValue(true)
    const { unmount } = renderCenter('insights')
    expect(screen.getByTestId('pane-insights')).toBeInTheDocument()
    expect(screen.getByTestId('pane-users')).toBeInTheDocument()
    unmount()

    renderCenter('users')
    expect(screen.getByTestId('pane-insights')).toBeInTheDocument()
    expect(screen.getByTestId('pane-users')).toBeInTheDocument()
  })

  it('hides accounts without user.read but keeps insights for risk readers', () => {
    mockHasPermission.mockImplementation(
      (_user: unknown, resource: string) => resource === 'risk'
    )
    renderCenter()
    expect(screen.queryByTestId('pane-users')).not.toBeInTheDocument()
    expect(screen.getByTestId('pane-insights')).toBeInTheDocument()
  })

  it('hides insights without risk.read or user_stats.read but keeps accounts', () => {
    mockHasPermission.mockImplementation(
      (_user: unknown, resource: string) => resource === 'user'
    )
    renderCenter('insights')
    expect(screen.getByTestId('pane-users')).toBeInTheDocument()
    expect(screen.queryByTestId('pane-insights')).not.toBeInTheDocument()
  })

  it('shows a permission notice when no section is readable', () => {
    mockHasPermission.mockReturnValue(false)
    renderCenter()
    expect(
      screen.getByText('You do not have permission to perform this action.')
    ).toBeInTheDocument()
  })
})
