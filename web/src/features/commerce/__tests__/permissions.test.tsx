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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { OrdersTab } from '../components/orders-tab'
import { RefundRequestsTab } from '../components/refund-requests-tab'
import { TopupRecordsTab } from '../components/topup-records-tab'

const clients: QueryClient[] = []

function setAdmin(permissions: Record<string, Record<string, boolean>>) {
  useAuthStore.getState().auth.setUser({
    id: 10,
    username: 'admin',
    role: ROLE.ADMIN,
    permissions: { admin_permissions: permissions },
  })
}

function renderWithClient(node: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  clients.push(client)
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>
  )
}

const pendingTopup = {
  id: 1,
  trade_no: 'TOPUP-PENDING-1',
  user_id: 42,
  money: 10,
  amount: 5000000,
  payment_method: 'epay',
  status: 'pending',
  create_time: 1700000000,
  complete_time: 0,
}

const pendingRefund = {
  id: 7,
  user_id: 42,
  topup_id: 1,
  trade_no: 'TOPUP-7',
  payment_provider: 'epay',
  payment_method: 'alipay',
  original_amount_minor: 1000,
  refund_amount_minor: 900,
  currency: 'USD',
  ratio_basis_points: 9000,
  deadline_days: 7,
  note: 'Please refund',
  status: 'pending',
  admin_note: '',
  reviewed_by: 0,
  reviewed_at: 0,
  created_at: 1700000000,
  updated_at: 1700000000,
}

afterEach(() => {
  cleanup()
  for (const client of clients) {
    client.clear()
  }
  clients.length = 0
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

describe('Commerce tab permissions and read-only subviews', () => {
  it('opens OrdersTab straight on Top-up records without calling unified orders when only billing_recharge:recharge_read is granted', async () => {
    setAdmin({ billing_recharge: { recharge_read: true } })
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url.startsWith('/api/user/topup')) {
        return { data: { success: true, data: { items: [], total: 0 } } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithClient(<OrdersTab />)

    await waitFor(() => {
      expect(get).toHaveBeenCalledWith(
        expect.stringContaining('/api/user/topup')
      )
    })
    expect(screen.getByRole('button', { name: 'Top-up records' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'All orders' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Subscription orders' })
    ).toBeNull()
    expect(get).not.toHaveBeenCalledWith(
      '/api/subscription/admin/orders/unified',
      expect.anything()
    )
  })

  it('shows only All orders and Subscription orders when only billing_order:order_read is granted', async () => {
    setAdmin({ billing_order: { order_read: true } })
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/subscription/admin/orders/unified') {
        return { data: { success: true, data: { items: [], total: 0 } } }
      }
      throw new Error(`Unexpected GET ${url}`)
    })

    renderWithClient(<OrdersTab />)

    await waitFor(() => {
      expect(get).toHaveBeenCalledWith(
        '/api/subscription/admin/orders/unified',
        expect.anything()
      )
    })
    expect(screen.getByRole('button', { name: 'All orders' })).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Subscription orders' })
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Top-up records' })).toBeNull()
  })

  it('hides the Complete action in TopupRecordsTab without billing_order:order_write and shows it with write permission', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { items: [pendingTopup], total: 1 } },
    })

    setAdmin({ billing_recharge: { recharge_read: true } })
    const view = renderWithClient(<TopupRecordsTab />)
    expect(await screen.findByText('TOPUP-PENDING-1')).toBeVisible()
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Complete' })).toBeNull()
    view.unmount()

    setAdmin({
      billing_recharge: { recharge_read: true },
      billing_order: { order_write: true },
    })
    renderWithClient(<TopupRecordsTab />)
    expect(await screen.findByText('TOPUP-PENDING-1')).toBeVisible()
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Complete' })).toBeVisible()
  })

  it('hides review controls in RefundRequestsTab without billing_refund:refund_write and shows them with write permission', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { items: [pendingRefund], total: 1 } },
    })

    setAdmin({ billing_refund: { refund_read: true } })
    const view = renderWithClient(<RefundRequestsTab />)
    expect(await screen.findByText(/TOPUP-7/)).toBeVisible()
    expect(screen.queryByPlaceholderText('Admin note')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
    view.unmount()

    setAdmin({
      billing_refund: { refund_read: true, refund_write: true },
    })
    renderWithClient(<RefundRequestsTab />)
    expect(await screen.findByText(/TOPUP-7/)).toBeVisible()
    expect(screen.getByPlaceholderText('Admin note')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Reject' })).toBeVisible()
  })
})
