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
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { Commerce } from '../index'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { go: vi.fn() } }),
}))

vi.mock('../components/receipt-ledger', () => ({
  ReceiptLedger: () => <section aria-label='Monthly ledger' />,
}))
const stats = {
  range_days: 30,
  start: 0,
  end: 0,
  overview: {
    total_orders: 10,
    success_orders: 8,
    pending_orders: 1,
    failed_orders: 1,
    expired_orders: 0,
    total_amount: 100,
    success_amount: 80,
    pending_amount: 10,
  },
  by_status: [],
  by_provider: [
    { provider: 'epay', count: 8, success_count: 6, success_amount: 60 },
  ],
  by_plan: [
    {
      plan_id: 1,
      title: '月度套餐',
      count: 4,
      success_count: 3,
      success_amount: 30,
    },
  ],
  trend: [],
  redemption: {
    total: 10,
    enabled: 5,
    used: 3,
    disabled: 1,
    expired: 1,
    total_quota: 0,
    redeemed_quota: 1500000,
    usage_rate: 30,
  },
  subscription: { active_total: 3, by_plan: [] },
  topup: {
    overview: {
      total_orders: 4,
      success_orders: 3,
      pending_orders: 1,
      failed_orders: 0,
      expired_orders: 0,
      success_amount: 20,
      pending_amount: 5,
    },
    by_provider: [],
    trend: [],
  },
  by_type: [
    {
      type: 'topup',
      total_orders: 4,
      success_orders: 3,
      success_amount: 20,
      pending_amount: 5,
    },
    {
      type: 'subscription',
      total_orders: 6,
      success_orders: 5,
      success_amount: 60,
      pending_amount: 0,
    },
  ],
  generated_at: 0,
}

const apiCalls = vi.hoisted(() => ({
  stats: [] as Array<{ start?: number; end?: number }>,
  balanceSummary: 0,
}))

const balanceSummary = {
  wallet_quota: 5000000,
  user_count: 12,
  active_subscription_remaining_quota: 2500000,
  generated_at: 1700000000,
}

vi.mock('../api', () => ({
  useCommerceStats: (
    params: { start?: number; end?: number },
    enabled = true
  ) => {
    if (enabled) {
      apiCalls.stats.push(params)
      return { data: stats }
    }
    return { data: undefined }
  },
  useCommerceBalanceSummary: (enabled = true) => {
    if (enabled) apiCalls.balanceSummary += 1
    return { data: balanceSummary, isLoading: false, isFetching: false }
  },
}))

vi.mock('../components/orders-tab', () => ({
  OrdersTab: () => <div data-testid='orders-tab' />,
}))
vi.mock('@/features/subscriptions/components/subscriptions-provider', () => ({
  SubscriptionsProvider: (props: { children: React.ReactNode }) =>
    props.children,
  useSubscriptions: () => ({ complianceConfirmed: true }),
}))
vi.mock('@/features/subscriptions/components/subscriptions-table', () => ({
  SubscriptionsTable: () => <div data-testid='plans-table' />,
}))
vi.mock('@/features/concurrency-pass/admin-pools-panel', () => ({
  ConcurrencyPassPoolsPanel: () => (
    <div data-testid='concurrency-pools-panel' />
  ),
}))
vi.mock(
  '@/features/subscriptions/components/subscriptions-primary-buttons',
  () => ({
    SubscriptionsPrimaryButtons: () => null,
  })
)
vi.mock('@/features/subscriptions/components/subscriptions-dialogs', () => ({
  SubscriptionsDialogs: () => null,
}))
vi.mock('@/features/redemption-codes/components/redemptions-provider', () => ({
  RedemptionsProvider: (props: { children: React.ReactNode }) => props.children,
}))
vi.mock('@/features/redemption-codes/components/redemptions-table', () => ({
  RedemptionsTable: () => <div data-testid='redemptions-table' />,
}))
vi.mock(
  '@/features/redemption-codes/components/redemptions-primary-buttons',
  () => ({
    RedemptionsPrimaryButtons: () => null,
  })
)
vi.mock('@/features/redemption-codes/components/redemptions-dialogs', () => ({
  RedemptionsDialogs: () => null,
}))

vi.mock('../components/refund-requests-tab', () => ({
  RefundRequestsTab: () => <div data-testid='refunds-tab' />,
}))

describe('Commerce fused page', () => {
  beforeEach(() => {
    apiCalls.stats.length = 0
    apiCalls.balanceSummary = 0
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  })

  afterEach(() => {
    cleanup()
    useAuthStore.getState().auth.reset()
  })

  it('switches between revenue breakdowns and management tabs on one page', async () => {
    const user = userEvent.setup()
    render(<Commerce />)

    await user.click(screen.getByText('Order statistics'))
    const breakdown = screen.getByRole('combobox')
    expect(breakdown).toHaveTextContent('Revenue by business type')
    await user.click(breakdown)
    expect(
      screen.getByRole('option', { name: 'Revenue by payment provider' })
    ).toBeVisible()
    expect(
      screen.getByRole('option', { name: 'Redemption usage' })
    ).toBeVisible()
    await user.click(screen.getByRole('option', { name: 'Revenue by plan' }))
    expect(screen.getByText('月度套餐')).toBeVisible()

    expect(screen.getByTestId('orders-tab')).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Refund requests' })).toBeVisible()
    await user.click(screen.getByRole('tab', { name: /subscription plans/i }))
    expect(screen.getByTestId('plans-table')).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Redemption codes' }))
    expect(screen.getByTestId('redemptions-table')).toBeVisible()
  })

  it('labels business types with readable names instead of raw keys', async () => {
    render(<Commerce />)

    await userEvent.click(screen.getByText('Order statistics'))
    expect(screen.getByText('Top-up records')).toBeInTheDocument()
    expect(screen.getByText('Subscription orders')).toBeInTheDocument()
  })

  it('keeps the monthly ledger separate from order statistics and toggles statistics smoothly', async () => {
    const user = userEvent.setup()
    render(<Commerce />)
    expect(screen.getByRole('region', { name: 'Monthly ledger' })).toBeVisible()
    expect(screen.queryByText('Total revenue')).toBeNull()
    expect(screen.queryByText('Profit')).toBeNull()

    const statsToggle = screen.getByRole('button', { name: 'Order statistics' })
    expect(statsToggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(statsToggle)
    expect(statsToggle).toHaveAttribute('aria-expanded', 'true')
  })

  it('shows site remaining quota with wallet balance and subscription remaining quota separated', () => {
    render(<Commerce />)

    expect(
      screen.getByRole('heading', { name: 'Site remaining quota' })
    ).toBeVisible()
    expect(screen.getByText('User wallet balance')).toBeVisible()
    expect(screen.getByText('Subscription remaining quota')).toBeVisible()
    expect(screen.getByText('Enabled non-admin users')).toBeVisible()
    expect(screen.getByText('$10')).toBeVisible()
    expect(screen.getByText('$5')).toBeVisible()
    expect(screen.getByText('12')).toBeVisible()
  })

  it('lands on the refund tab and skips ledger and stats when the admin only has billing_refund:refund_read', () => {
    useAuthStore.getState().auth.setUser({
      id: 2,
      username: 'refund-viewer',
      role: ROLE.ADMIN,
      permissions: {
        admin_permissions: {
          billing_refund: { refund_read: true },
        },
      },
    })
    render(<Commerce />)

    expect(screen.getByTestId('refunds-tab')).toBeVisible()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Refund requests',
    ])
    expect(screen.queryByRole('region', { name: 'Monthly ledger' })).toBeNull()
    expect(screen.queryByText('Order statistics')).toBeNull()
    expect(screen.queryByText('Site remaining quota')).toBeNull()
    expect(apiCalls.stats).toHaveLength(0)
    expect(apiCalls.balanceSummary).toBe(0)
  })

  it('lands on plans or redemptions directly when granted only that read permission', () => {
    useAuthStore.getState().auth.setUser({
      id: 3,
      username: 'plan-viewer',
      role: ROLE.ADMIN,
      permissions: {
        admin_permissions: {
          billing_plan: { plan_read: true },
        },
      },
    })
    const view = render(<Commerce />)
    expect(screen.getByTestId('plans-table')).toBeVisible()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Subscription plans',
    ])
    expect(apiCalls.stats).toHaveLength(0)
    view.unmount()

    useAuthStore.getState().auth.setUser({
      id: 4,
      username: 'redemption-viewer',
      role: ROLE.ADMIN,
      permissions: {
        admin_permissions: {
          redemption: { read: true },
        },
      },
    })
    render(<Commerce />)
    expect(screen.getByTestId('redemptions-table')).toBeVisible()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Redemption codes',
    ])
    expect(apiCalls.stats).toHaveLength(0)
  })

  it('shows Access Forbidden without calling stats or ledger when the admin has no billing permissions', () => {
    useAuthStore.getState().auth.setUser({
      id: 5,
      username: 'empty-admin',
      role: ROLE.ADMIN,
      permissions: { admin_permissions: {} },
    })
    render(<Commerce />)

    expect(screen.getByText('Access Forbidden')).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Monthly ledger' })).toBeNull()
    expect(apiCalls.stats).toHaveLength(0)
  })
})
