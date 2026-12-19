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
import type { Row } from '@tanstack/react-table'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import type { AdminPermissionMatrix } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { DataTableRowActions } from '../components/data-table-row-actions'
import { UserSubscriptionsDialog } from '../components/dialogs/user-subscriptions-dialog'
import { SubscriptionsPrimaryButtons } from '../components/subscriptions-primary-buttons'
import { SubscriptionsProvider } from '../components/subscriptions-provider'
import type { PlanRecord, UserSubscriptionRecord } from '../types'

const planRecord: PlanRecord = {
  plan: {
    id: 5,
    title: 'Pro Plan',
    price_amount: 10,
    currency: 'USD',
    duration_unit: 'month',
    duration_value: 1,
    quota_reset_period: 'never',
    enabled: true,
    sort_order: 1,
    allow_balance_pay: true,
    allow_wallet_overflow: true,
    max_purchase_per_user: 0,
    plan_type: 'standard',
    priority_enabled: true,
    priority_value: 100,
    total_amount: 1000,
  },
}

const activeSub: UserSubscriptionRecord = {
  subscription: {
    id: 10,
    user_id: 2,
    plan_id: 5,
    status: 'active',
    source: 'manual',
    start_time: 1700000000,
    end_time: Math.floor(Date.now() / 1000) + 86400,
    amount_total: 1000,
    amount_used: 0,
  },
}

const clients: QueryClient[] = []

function setOperator(adminPermissions: AdminPermissionMatrix) {
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'operator',
    role: ROLE.ADMIN,
    permissions: { admin_permissions: adminPermissions },
  })
}

function renderWithQuery(node: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>
  )
}

function mockTopupCompliance(confirmed: boolean, version: string) {
  return vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/topup/info') {
      return {
        data: {
          success: true,
          data: {
            payment_compliance_confirmed: confirmed,
            payment_compliance_terms_version: version,
          },
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
}

function mockSubscriptionDialogApi() {
  return vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/subscription/admin/plans') {
      return { data: { success: true, data: [planRecord] } }
    }
    if (url === '/api/subscription/admin/users/2/subscriptions') {
      return { data: { success: true, data: [activeSub] } }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
}

afterEach(() => {
  cleanup()
  for (const client of clients) client.clear()
  clients.length = 0
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

it('loads compliance from topup info instead of system options', async () => {
  setOperator({ billing_plan: { plan_read: true, plan_write: true } })
  const get = mockTopupCompliance(true, 'v1')
  renderWithQuery(
    <SubscriptionsProvider>
      <SubscriptionsPrimaryButtons />
    </SubscriptionsProvider>
  )
  const button = screen.getByRole('button', { name: 'Create Plan' })
  await waitFor(() => expect(button).toBeEnabled())
  expect(get).toHaveBeenCalledWith('/api/user/topup/info')
  expect(get).not.toHaveBeenCalledWith('/api/option/')
})

it('keeps create plan disabled when compliance terms version does not match', async () => {
  setOperator({ billing_plan: { plan_read: true, plan_write: true } })
  mockTopupCompliance(true, 'v0')
  renderWithQuery(
    <SubscriptionsProvider>
      <SubscriptionsPrimaryButtons />
    </SubscriptionsProvider>
  )
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Create Plan' })).toBeDisabled()
  )
})

it('hides create plan without billing_plan:plan_write', () => {
  setOperator({ billing_plan: { plan_read: true } })
  mockTopupCompliance(true, 'v1')
  renderWithQuery(
    <SubscriptionsProvider>
      <SubscriptionsPrimaryButtons />
    </SubscriptionsProvider>
  )
  expect(
    screen.queryByRole('button', { name: 'Create Plan' })
  ).not.toBeInTheDocument()
})

it.each<{
  name: string
  perms: AdminPermissionMatrix
  edit: boolean
  toggle: boolean
  reset: boolean
}>([
  {
    name: 'read-only admin sees no plan row actions',
    perms: { billing_plan: { plan_read: true } },
    edit: false,
    toggle: false,
    reset: false,
  },
  {
    name: 'plan_write shows edit and toggle without reset',
    perms: { billing_plan: { plan_read: true, plan_write: true } },
    edit: true,
    toggle: true,
    reset: false,
  },
  {
    name: 'subscription_bind shows reset without edit and toggle',
    perms: { billing_subscription: { subscription_bind: true } },
    edit: false,
    toggle: false,
    reset: true,
  },
])('$name', async ({ perms, edit, toggle, reset }) => {
  setOperator(perms)
  mockTopupCompliance(true, 'v1')
  renderWithQuery(
    <SubscriptionsProvider>
      <DataTableRowActions row={{ original: planRecord } as Row<PlanRecord>} />
    </SubscriptionsProvider>
  )
  const assertPresence = (label: string, expected: boolean) => {
    if (expected) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    } else {
      expect(
        screen.queryByRole('button', { name: label })
      ).not.toBeInTheDocument()
    }
  }
  await waitFor(() => assertPresence('Edit', edit))
  assertPresence('Disable', toggle)
  assertPresence('Reset subscription quota', reset)
})

it('skips getAdminPlans and hides add toolbar and actions column for read-only subscription viewer', async () => {
  setOperator({ billing_subscription: { subscription_read: true } })
  const get = mockSubscriptionDialogApi()
  renderWithQuery(
    <UserSubscriptionsDialog
      open
      onOpenChange={() => undefined}
      user={{ id: 2, username: 'member' }}
    />
  )
  expect(await screen.findByText('#5')).toBeVisible()
  expect(get).toHaveBeenCalledWith(
    '/api/subscription/admin/users/2/subscriptions'
  )
  expect(get).not.toHaveBeenCalledWith('/api/subscription/admin/plans')
  expect(
    screen.queryByRole('button', { name: 'Add subscription' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('columnheader', { name: 'Actions' })
  ).not.toBeInTheDocument()
})

it('shows only reset quota without plan_read when user has subscription_bind', async () => {
  setOperator({
    billing_subscription: {
      subscription_read: true,
      subscription_bind: true,
    },
  })
  const get = mockSubscriptionDialogApi()
  renderWithQuery(
    <UserSubscriptionsDialog
      open
      onOpenChange={() => undefined}
      user={{ id: 2, username: 'member' }}
    />
  )
  await screen.findByText('#5')
  expect(get).not.toHaveBeenCalledWith('/api/subscription/admin/plans')
  expect(
    screen.queryByRole('button', { name: 'Add subscription' })
  ).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Actions' }))
  expect(
    await screen.findByRole('menuitem', { name: 'Reset quota' })
  ).toBeVisible()
  expect(
    screen.queryByRole('menuitem', { name: 'Invalidate' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('menuitem', { name: 'Delete' })
  ).not.toBeInTheDocument()
})

it('shows add toolbar and invalidate/delete according to plan_read and subscription_invalidate', async () => {
  setOperator({
    billing_plan: { plan_read: true },
    billing_subscription: {
      subscription_read: true,
      subscription_bind: true,
      subscription_invalidate: true,
    },
  })
  const get = mockSubscriptionDialogApi()
  renderWithQuery(
    <UserSubscriptionsDialog
      open
      onOpenChange={() => undefined}
      user={{ id: 2, username: 'member' }}
    />
  )
  expect(await screen.findByText('Pro Plan')).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/subscription/admin/plans')
  expect(screen.getByRole('button', { name: 'Add subscription' })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Actions' }))
  expect(
    await screen.findByRole('menuitem', { name: 'Reset quota' })
  ).toBeVisible()
  expect(screen.getByRole('menuitem', { name: 'Invalidate' })).toBeVisible()
  expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
})
