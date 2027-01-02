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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import type { RawAnalyticsMetrics, RawAnalyticsResponse } from '../api'
import { RawModelAnalytics } from '../components/raw-data/RawModelAnalytics'

function makeMetrics(
  overrides: Partial<RawAnalyticsMetrics> = {}
): RawAnalyticsMetrics {
  return {
    collected_records: 0,
    collected_bytes: 0,
    current_records: 0,
    current_bytes: 0,
    unexported_records: 0,
    unexported_bytes: 0,
    pending_files: 0,
    pending_bytes: 0,
    pending_records: 0,
    s3_files: 0,
    s3_bytes: 0,
    s3_records: 0,
    s3_unknown_record_files: 0,
    archive_files: 0,
    archive_bytes: 0,
    archive_records: 0,
    archive_unknown_record_files: 0,
    share: 0,
    ...overrides,
  }
}

function makeResponse(
  overrides: Partial<RawAnalyticsResponse> = {}
): RawAnalyticsResponse {
  return {
    models: [
      {
        model: 'gpt-6.3-astra',
        ...makeMetrics({
          collected_records: 100,
          collected_bytes: 2048,
          current_records: 40,
          current_bytes: 800,
          unexported_records: 10,
          unexported_bytes: 200,
          s3_files: 3,
          s3_bytes: 1200,
          s3_records: 60,
          archive_files: 3,
          archive_bytes: 1200,
          archive_records: 60,
          share: 0.625,
        }),
      },
      {
        model: 'claude-opus-5',
        ...makeMetrics({
          collected_records: 60,
          collected_bytes: 1024,
          current_records: 20,
          current_bytes: 400,
          unexported_records: 5,
          unexported_bytes: 100,
          s3_files: 2,
          s3_bytes: 600,
          s3_records: 30,
          archive_files: 2,
          archive_bytes: 600,
          archive_records: 30,
          share: 0.375,
        }),
      },
    ],
    totals: makeMetrics({
      collected_records: 160,
      collected_bytes: 3072,
      current_records: 60,
      current_bytes: 1200,
      unexported_records: 15,
      unexported_bytes: 300,
      s3_files: 5,
      s3_bytes: 1800,
      s3_records: 90,
      archive_files: 5,
      archive_bytes: 1800,
      archive_records: 90,
      share: 1,
    }),
    timeline: [
      {
        date: '2026-12-29',
        collected_records: 80,
        collected_bytes: 1536,
        s3_files: 2,
        s3_bytes: 700,
        archive_files: 2,
        archive_bytes: 700,
      },
      {
        date: '2026-12-30',
        collected_records: 80,
        collected_bytes: 1536,
        s3_files: 3,
        s3_bytes: 1100,
        archive_files: 3,
        archive_bytes: 1100,
      },
    ],
    sources: {
      s3_configured: true,
      s3_reachable: true,
      archive_configured: true,
      archive_reachable: true,
    },
    generated_at: '2026-12-30T01:00:00Z',
    ...overrides,
  }
}

let client: QueryClient
let response: RawAnalyticsResponse
let analyticsCalls: { refresh: unknown }[]

beforeEach(() => {
  vi.spyOn(authSession, 'getFreshAuthHeaders').mockResolvedValue({})
  analyticsCalls = []
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/conversation-traces/raw/analytics') {
      analyticsCalls.push({
        refresh: (config?.params as { refresh?: unknown } | undefined)?.refresh,
      })
      return { data: { success: true, data: response } }
    }
    return { data: { success: true, data: {} } }
  })
})

afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
})

function renderComponent() {
  render(
    <QueryClientProvider client={client}>
      <RawModelAnalytics />
    </QueryClientProvider>
  )
}

it('renders the model distribution table, totals row and per-model rows', async () => {
  response = makeResponse()
  renderComponent()

  expect(await screen.findByText('Collected bytes share')).toBeVisible()
  expect(screen.getByText('Daily collection trend')).toBeVisible()

  const table = await screen.findByRole('table')
  const rows = within(table).getAllByRole('row')
  // Header + totals + two model rows
  expect(rows).toHaveLength(4)

  const totalsRow = within(rows[1] as HTMLElement)
  expect(totalsRow.getByText('Total')).toBeVisible()
  expect(totalsRow.getByText('3.1 KB')).toBeVisible()
  expect(totalsRow.getByText(/160/)).toBeVisible()

  const gptRow = within(rows[2] as HTMLElement)
  expect(gptRow.getByText('gpt-6.3-astra')).toBeVisible()
  expect(gptRow.getByText('2 KB')).toBeVisible()
  expect(gptRow.getByText(/100/)).toBeVisible()

  const claudeRow = within(rows[3] as HTMLElement)
  expect(claudeRow.getByText('claude-opus-5')).toBeVisible()
})

it('shows the empty state when there are no model statistics yet', async () => {
  response = makeResponse({ models: [], totals: makeMetrics() })
  renderComponent()

  expect(await screen.findByText('No model statistics yet')).toBeVisible()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})

it('shows unavailable inventory warnings for unreachable S3 and archive destinations', async () => {
  response = makeResponse({
    sources: {
      s3_configured: true,
      s3_reachable: false,
      archive_configured: true,
      archive_reachable: false,
    },
  })
  renderComponent()

  expect(
    await screen.findByText(
      'S3 inventory unavailable; S3 totals may be incomplete.'
    )
  ).toBeVisible()
  expect(
    screen.getByText(
      'Archive inventory unavailable; backup totals may be incomplete.'
    )
  ).toBeVisible()
})

it('flags unknown record counts with an asterisk and a legacy warning badge', async () => {
  response = makeResponse({
    totals: makeMetrics({
      collected_records: 160,
      collected_bytes: 3072,
      s3_files: 5,
      s3_bytes: 1800,
      s3_records: 90,
      s3_unknown_record_files: 1,
      archive_files: 5,
      archive_bytes: 1800,
      archive_records: 90,
      archive_unknown_record_files: 1,
      share: 1,
    }),
  })
  renderComponent()

  expect(
    await screen.findByText('Some legacy files have unknown record counts.')
  ).toBeVisible()

  const table = await screen.findByRole('table')
  const totalsRow = within(table).getAllByRole('row')[1]
  expect(totalsRow.textContent).toContain('*')
})

it('forces a fresh analytics fetch when the refresh button is clicked', async () => {
  response = makeResponse()
  renderComponent()
  await screen.findByRole('table')
  expect(analyticsCalls).toHaveLength(1)

  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /Refresh/ }))

  await waitFor(() => expect(analyticsCalls).toHaveLength(2))
  expect(analyticsCalls[1]?.refresh).toBe(1)
})

it('shows the refresh failure alert with a retry action', async () => {
  vi.spyOn(api, 'get').mockRejectedValue(new Error('network down'))
  renderComponent()

  expect(
    await screen.findByText('Model analytics refresh failed')
  ).toBeVisible()
  const retry = screen.getByRole('button', { name: 'Retry' })
  expect(retry).toBeVisible()
})
