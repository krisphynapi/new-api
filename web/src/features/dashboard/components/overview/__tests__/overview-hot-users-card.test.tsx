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
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { OverviewHotUsersCard } from '../overview-hot-users-card'

type MockableApi = {
  get: (url: string, config?: unknown) => Promise<{ data: unknown }>
}

const apiClient = api as unknown as MockableApi
const originalGet = apiClient.get

let requests: string[] = []
let headerNavModules: Record<string, unknown> = {}
let rankingsResponse: unknown = {
  success: true,
  data: { hot_users: [] },
}
const clients: QueryClient[] = []

function createQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  clients.push(client)
  return client
}

function renderCard(client: QueryClient) {
  return render(
    <QueryClientProvider client={client}>
      <OverviewHotUsersCard />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  requests = []
  headerNavModules = {}
  rankingsResponse = { success: true, data: { hot_users: [] } }
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  apiClient.get = async (url: string) => {
    requests.push(url)
    if (url === '/api/status') {
      return {
        data: {
          success: true,
          data: { HeaderNavModules: JSON.stringify(headerNavModules) },
        },
      }
    }
    if (url === '/api/rankings') {
      return { data: rankingsResponse }
    }
    throw new Error(`Unexpected GET ${url}`)
  }
})

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  apiClient.get = originalGet
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
})

describe('OverviewHotUsersCard', () => {
  it('is hidden without requesting rankings when the rankings module is off', async () => {
    headerNavModules = { rankings: { enabled: false, requireAuth: false } }
    const { container } = renderCard(createQueryClient())

    await waitFor(() => expect(requests).toContain('/api/status'))
    // Let a would-be rankings request surface before asserting it never fired.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(requests).toEqual(['/api/status'])
    expect(container).toBeEmptyDOMElement()
  })

  it('requests rankings when the module is on and hides quietly on failure', async () => {
    headerNavModules = { rankings: { enabled: true, requireAuth: false } }
    rankingsResponse = { success: false, message: 'rankings is disabled' }
    const { container } = renderCard(createQueryClient())

    await waitFor(() => expect(requests).toContain('/api/rankings'))
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })
})
