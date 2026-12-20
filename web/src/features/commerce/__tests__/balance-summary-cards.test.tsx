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
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BalanceSummaryCards } from '../components/balance-summary-cards'

const state = vi.hoisted(() => ({
  data: undefined as
    | {
        wallet_quota: number
        user_count: number
        active_subscription_remaining_quota: number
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

  it('shows skeletons while the first summary request is loading', () => {
    state.isLoading = true
    state.isFetching = true
    render(<BalanceSummaryCards />)

    expect(screen.getByText('User wallet balance')).toBeVisible()
    expect(screen.queryByText('$10')).toBeNull()
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(6)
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
      generated_at: 1700000000,
    }
    state.refetch.mockResolvedValue(undefined)
    render(<BalanceSummaryCards />)

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(state.refetch).toHaveBeenCalledTimes(1)
  })
})
