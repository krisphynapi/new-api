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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { PassTimeSavingCard } from '../pass-time-saving-card'

const originalGet = api.get

// EventSource 在 jsdom 里不存在，用最小实现顶替。
class FakeEventSource {
  static instances: FakeEventSource[] = []
  url: string
  closed = false
  private listeners = new Map<string, Set<EventListener>>()
  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }
  addEventListener(type: string, listener: EventListener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)?.add(listener)
  }
  removeEventListener(type: string, listener: EventListener) {
    this.listeners.get(type)?.delete(listener)
  }
  close() {
    this.closed = true
  }
  emit(type: string, data: unknown) {
    const event = { data: JSON.stringify(data) } as MessageEvent
    this.listeners.get(type)?.forEach((listener) => listener(event))
  }
}

beforeEach(() => {
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
})

afterEach(() => {
  api.get = originalGet
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// api.get 返回 axios response，getPassTimeSaving 再取 res.data 作为业务体。
function mockPassTimeSaving(payload: Record<string, unknown>) {
  api.get = vi.fn().mockResolvedValue({
    data: {
      success: true,
      data: payload,
    },
  }) as unknown as typeof api.get
}

function renderCard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <PassTimeSavingCard />
    </QueryClientProvider>
  )
}

const passPayload = {
  has_active_pass: true,
  total_saved_seconds: 754,
  period_saved_seconds: 125,
  compared_request_count: 42,
  period_start: 1,
  period_end: 2,
  subscription_ends_at: 2,
}

it('renders the saved time in collapsed state by default', async () => {
  mockPassTimeSaving(passPayload)
  renderCard()

  await waitFor(() => {
    expect(screen.getByText('Priority pass saved you time')).toBeInTheDocument()
  })
  // 125 秒 → "2m 05s"（秒级精度）
  await waitFor(() => {
    expect(screen.getByText('2m 05s')).toBeInTheDocument()
  })
  // 收起状态不展示计算说明（折叠容器标记为 closed）
  expect(
    document.querySelector('[data-slot="pass-time-saving-details"]')?.getAttribute(
      'data-state'
    )
  ).toBe('closed')
})

it('expands to show the calculation explanation on demand', async () => {
  const user = userEvent.setup()
  mockPassTimeSaving(passPayload)
  renderCard()

  await waitFor(() => {
    expect(screen.getByText('Priority pass saved you time')).toBeInTheDocument()
  })

  await user.click(screen.getByRole('button', { name: 'Show calculation details' }))

  expect(screen.getByText(/How it is calculated/)).toBeInTheDocument()
  expect(screen.getByText('History total: 12m 34s')).toBeInTheDocument()
})

it('hides the card entirely when the user has no active pass', async () => {
  mockPassTimeSaving({
    has_active_pass: false,
    total_saved_seconds: 300,
    period_saved_seconds: 0,
    compared_request_count: 10,
    period_start: 0,
    period_end: 0,
    subscription_ends_at: 0,
  })

  const { container } = renderCard()

  await waitFor(() => {
    expect(api.get).toHaveBeenCalled()
  })
  expect(container.querySelector('[data-slot="pass-time-saving-card"]')).toBeNull()
  expect(screen.queryByText('Priority pass saved you time')).toBeNull()
})

it('adds the saved time pushed by the server in real time', async () => {
  mockPassTimeSaving({
    has_active_pass: true,
    total_saved_seconds: 10,
    period_saved_seconds: 10,
    compared_request_count: 3,
    period_start: 1,
    period_end: 2,
    subscription_ends_at: 2,
  })

  renderCard()

  await waitFor(() => {
    expect(screen.getByText('10s')).toBeInTheDocument()
  })

  const source = FakeEventSource.instances[0]
  expect(source).toBeTruthy()
  source.emit('pass-time-saving', {
    user_id: 1,
    saved_seconds: 2.5,
    total_saved_seconds: 12.5,
    period_saved_seconds: 12.5,
    compared_request_count: 4,
    at: 1,
  })

  await waitFor(() => {
    expect(screen.getByText('12s')).toBeInTheDocument()
  })
})
