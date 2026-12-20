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
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BalanceSummaryCards } from '../components/balance-summary-cards'

const state = vi.hoisted(() => ({
  data: undefined as
    | {
        wallet_quota: number
        user_count: number
        active_subscription_remaining_quota: number
        top_holders: Array<{
          user_id: number
          username: string
          wallet_quota: number
          subscription_remaining_quota: number
          total_remaining_quota: number
        }>
        generated_at: number
      }
    | undefined,
  isLoading: false,
  isFetching: false,
  isError: false,
  refetch: vi.fn(),
}))

vi.mock('../api', () => ({
  useCommerceBalanceSummary: () => state,
}))

afterEach(() => {
  cleanup()
  state.data = undefined
  state.isLoading = false
  state.isFetching = false
  state.isError = false
  state.refetch.mockReset()
})

describe('BalanceSummaryCards', () => {
  it('separates wallet balance and subscription remaining quota', () => {
    state.data = {
      wallet_quota: 5000000,
      user_count: 12,
      active_subscription_remaining_quota: 2500000,
      top_holders: [],
      generated_at: 1700000000,
    }
    render(<BalanceSummaryCards />)

    expect(screen.getByText('User wallet balance')).toBeVisible()
    expect(screen.getByText('$10')).toBeVisible()
    expect(screen.getByText('Subscription remaining quota')).toBeVisible()
    expect(screen.getByText('$5')).toBeVisible()
    expect(screen.getByText('Enabled non-admin users')).toBeVisible()
    expect(screen.getByText('12')).toBeVisible()
  })

  it('ranks top balance holders by total remaining quota', () => {
    state.data = {
      wallet_quota: 7500000,
      user_count: 2,
      active_subscription_remaining_quota: 5000000,
      top_holders: [
        {
          user_id: 7,
          username: 'alice',
          wallet_quota: 2000000,
          subscription_remaining_quota: 3000000,
          total_remaining_quota: 5000000,
        },
        {
          user_id: 9,
          username: 'bob',
          wallet_quota: 2500000,
          subscription_remaining_quota: 0,
          total_remaining_quota: 2500000,
        },
      ],
      generated_at: 1700000000,
    }
    render(<BalanceSummaryCards />)

    expect(screen.getByText('Top balance holders')).toBeVisible()
    const rows = screen.getAllByRole('row')
    expect(rows).toHaveLength(3) // header + two holders
    const aliceRow = rows[1]
    expect(aliceRow).toHaveTextContent('#1')
    expect(aliceRow).toHaveTextContent('alice')
    expect(aliceRow).toHaveTextContent('$4')
    expect(aliceRow).toHaveTextContent('$6')
    expect(aliceRow).toHaveTextContent('$10')
    const bobRow = rows[2]
    expect(bobRow).toHaveTextContent('bob')
    expect(bobRow).toHaveTextContent('$5')
  })

  it('collapses and expands the top balance holders section', async () => {
    const user = userEvent.setup()
    state.data = {
      wallet_quota: 5000000,
      user_count: 12,
      active_subscription_remaining_quota: 2500000,
      top_holders: [
        {
          user_id: 7,
          username: 'alice',
          wallet_quota: 2000000,
          subscription_remaining_quota: 3000000,
          total_remaining_quota: 5000000,
        },
      ],
      generated_at: 1700000000,
    }
    render(<BalanceSummaryCards />)

    const toggle = screen.getByRole('button', {
      name: 'Collapse top balance holders',
    })
    expect(screen.getByText('alice')).toBeVisible()
    await user.click(toggle)
    expect(screen.queryByText('alice')).toBeNull()
    await user.click(
      screen.getByRole('button', { name: 'Expand top balance holders' })
    )
    expect(screen.getByText('alice')).toBeVisible()
  })

  it('shows skeletons while the first summary request is loading', () => {
    state.isLoading = true
    state.isFetching = true
    render(<BalanceSummaryCards />)

    expect(screen.getByText('User wallet balance')).toBeVisible()
    expect(screen.queryByText('$10')).toBeNull()
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(7)
  })

  it('shows an error state with retry when the summary request fails', () => {
    state.isError = true
    state.refetch.mockResolvedValue(undefined)
    render(<BalanceSummaryCards />)

    expect(screen.getByText('Failed to load balance summary')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(state.refetch).toHaveBeenCalledTimes(1)
  })

  it('triggers a refresh from the header button', () => {
    state.data = {
      wallet_quota: 5000000,
      user_count: 12,
      active_subscription_remaining_quota: 2500000,
      top_holders: [],
      generated_at: 1700000000,
    }
    state.refetch.mockResolvedValue(undefined)
    render(<BalanceSummaryCards />)

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(state.refetch).toHaveBeenCalledTimes(1)
  })
})
