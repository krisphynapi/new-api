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
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { PageFooterProvider } from '@/components/layout/components/page-footer'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { usageLogSchema } from '../../data/schema'
import { UsageLogsProvider } from '../usage-logs-provider'
import { UsageLogsTable } from '../usage-logs-table'

function LogsFixture() {
  return <UsageLogsTable logCategory='common' />
}

async function renderLogs(
  role: number,
  total: Promise<number> | ((url: string) => Promise<number>),
  listTotal = -1
) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'tester', role })
  const records = ['wallet', 'subscription'].map((source, index) =>
    usageLogSchema.parse({
      id: index + 1,
      user_id: 1,
      created_at: 1788840000,
      type: 2,
      content: '',
      quota: 5000,
      other: JSON.stringify({ billing_source: source }),
    })
  )
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    let data: unknown = { quota: 0, rpm: 0, tpm: 0 }
    if (url.includes('/stat?')) {
      data = {
        total: await (typeof total === 'function' ? total(url) : total),
        quota: 0,
        rpm: 0,
        tpm: 0,
        qpm: 0,
      }
    } else if (url.startsWith('/api/log')) {
      const fast =
        new URL(url, 'http://localhost').searchParams.get('skip_count') ===
        'true'
      data = {
        items: listTotal === 0 ? [] : records,
        total: fast ? listTotal : 357,
      }
    } else if (url.includes('/subscription/')) {
      data = []
    } else if (url === '/api/group/') {
      data = []
    } else if (url === '/api/user/self/groups') {
      data = {}
    }
    return { data: { success: true, data } }
  })
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const logs = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: LogsFixture,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([logs])]),
    history: createMemoryHistory({ initialEntries: ['/usage-logs/common'] }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const footer = document.body.appendChild(document.createElement('div'))
  render(
    <PageFooterProvider container={footer}>
      {' '}
      <QueryClientProvider client={client}>
        <UsageLogsProvider>
          <RouterProvider router={router} />
        </UsageLogsProvider>
      </QueryClientProvider>
    </PageFooterProvider>
  )
  if (listTotal === 0) await screen.findByText('No Logs Found')
  else await screen.findAllByText('$0.01')

  return { client, router }
}

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  localStorage.clear()
})

test.each([ROLE.USER, ROLE.ADMIN])(
  'allows paging while waiting for the exact total for role %i',
  async (role) => {
    let resolveTotal!: (total: number) => void
    const total = new Promise<number>((resolve) => {
      resolveTotal = resolve
    })
    const { client } = await renderLogs(role, total)
    expect(
      screen.getByRole('button', { name: 'Go to next page' })
    ).toBeEnabled()
    expect(
      screen.getByRole('button', { name: 'Go to last page' })
    ).toBeDisabled()
    await userEvent.click(
      screen.getByRole('button', { name: 'Go to next page' })
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Go to previous page' })
      ).toBeEnabled()
    )
    resolveTotal(357)
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Go to last page' })
      ).toBeEnabled()
    )
    client.clear()
  }
)

test('keeps a confirmed next page reachable when the statistics count is older', async () => {
  const { client } = await renderLogs(ROLE.USER, Promise.resolve(100))
  await waitFor(() => expect(client.isFetching()).toBe(0))
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Go to last page' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Go to next page' }))
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Go to previous page' })
    ).toBeEnabled()
  )
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeEnabled()
  client.clear()
})

test('keeps the list and next page usable when statistics fail', async () => {
  let rejectTotal!: (reason: Error) => void
  const total = new Promise<number>((_, reject) => {
    rejectTotal = reject
  })
  const { client } = await renderLogs(ROLE.USER, total)
  await act(async () => {
    rejectTotal(new Error('Statistics unavailable'))
  })
  await waitFor(() => expect(client.isFetching()).toBe(0))
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Go to last page' })).toBeDisabled()
  client.clear()
})

test('shows an empty first page without waiting for statistics', async () => {
  const { client } = await renderLogs(
    ROLE.USER,
    new Promise<number>(() => {}),
    0
  )
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toBeDisabled()
  client.clear()
})

test('drops the old total when the selected group changes', async () => {
  let resolveTotal!: (total: number) => void
  const pending = new Promise<number>((resolve) => {
    resolveTotal = resolve
  })
  const { client, router } = await renderLogs(ROLE.ADMIN, (url) =>
    new URL(url, 'http://localhost').searchParams.has('group')
      ? pending
      : Promise.resolve(357)
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Go to last page' })
    ).toBeEnabled()
  )
  await act(async () => {
    await router.navigate({
      to: '/usage-logs/$section',
      params: { section: 'common' },
      search: { group: 'premium' },
    })
  })
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Go to last page' })
    ).toBeDisabled()
  )
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeEnabled()
  resolveTotal(240)
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Go to last page' })
    ).toBeEnabled()
  )
  client.clear()
})
