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
import { describe, expect, it, vi } from 'vitest'

import { Commerce } from '../index'

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({ auth: { user: { id: 1, role: 100 } } }),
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
  profit: [] as Array<{ start?: number; end?: number }>,
}))

vi.mock('../api', () => ({
  useCommerceStats: (params: { start?: number; end?: number }) => {
    apiCalls.stats.push(params)
    return { data: stats }
  },
  useCommerceProfit: (params: { start?: number; end?: number }) => {
    apiCalls.profit.push(params)
    return { data: null }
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

describe('Commerce fused page', () => {
  it('switches between revenue breakdowns and management tabs on one page', async () => {
    const user = userEvent.setup()
    render(<Commerce />)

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

  it('labels business types with readable names instead of raw keys', () => {
    render(<Commerce />)

    expect(screen.getByText('Top-up records')).toBeInTheDocument()
    expect(screen.getByText('Subscription orders')).toBeInTheDocument()
  })

  it('collapses the revenue card into one total with a subscription/top-up split', () => {
    render(<Commerce />)

    // 卡片标题是「收入」，主数字是订阅 + 充值的总额（80 + 20）。
    expect(screen.getByText('Total revenue')).toBeVisible()
    expect(screen.getByText('¥100.00')).toBeVisible()
    expect(screen.getByText('Subscription revenue')).toBeVisible()
    expect(screen.getByText('Top-up revenue')).toBeVisible()
    // 待支付与兑换码使用率不再作为收入指标出现。
    expect(screen.queryByText('Awaiting payment')).not.toBeInTheDocument()
  })

  it('drives revenue and profit from the single page-level time range', () => {
    apiCalls.stats.length = 0
    apiCalls.profit.length = 0

    render(<Commerce />)

    expect(screen.getByText('Time range')).toBeVisible()
    const statsRange = apiCalls.stats.at(-1)
    const profitRange = apiCalls.profit.at(-1)
    expect(statsRange).toEqual(profitRange)
    expect(statsRange?.start).toBeLessThan(statsRange?.end ?? 0)
  })
})
