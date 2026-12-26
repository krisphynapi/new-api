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
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { FingerprintGallery } from '../components/fingerprint-gallery'
import { TestStatusPanel } from '../components/test-status-panel'
import { PERSONAL_STATUS_QUERY_KEY } from '../showcase-api'

const originalAuth = useAuthStore.getState().auth
let client: QueryClient

const catalog = {
  groups: [{ group: 'vip', models: ['gpt-a', 'fp-a'] }],
}

const fingerprintShowcaseJob = {
  source: 'fingerprint',
  id: 1,
  group: 'vip',
  model: 'fp-a',
  model_display: 'FP A',
  test_type: 'fingerprint',
  test_label: 'Fingerprint test',
  status: 'done',
  stage: 'finished',
  progress: 100,
  record_id: 1,
  error: '',
  decision: 'scored',
  prediction: 'fp-a',
  prediction_name: 'FP A',
  probability: 0.98,
  used_outputs: 3,
  like_count: 5,
  created_at: 1_700_000_000,
  started_at: 1_700_000_001,
  finished_at: 1_700_000_002,
}

function setUser(role: number) {
  useAuthStore.setState({
    auth: {
      ...originalAuth,
      user: { id: 1, username: 'tester', role },
    },
  })
}

function renderGallery() {
  return render(
    <QueryClientProvider client={client}>
      <FingerprintGallery />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/fingerprint/catalog') {
      return { data: { success: true, data: catalog } }
    }
    if (url === '/api/fingerprint/showcase') {
      const scope = (config as { params?: { scope?: string } })?.params?.scope
      const isAdmin =
        (useAuthStore.getState().auth.user?.role ?? 0) >= ROLE.ADMIN
      const voteFields = isAdmin ? { dislike_count: 3 } : {}
      const jobs = [fingerprintShowcaseJob, { ...fingerprintShowcaseJob, id: 2 }]
      return {
        data: {
          success: true,
          data:
            scope === 'all'
              ? { jobs: jobs.map((job) => ({ ...job, ...voteFields })), total: jobs.length }
              : { jobs, total: jobs.length },
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState({ auth: originalAuth })
  vi.restoreAllMocks()
})

test('personal showcase lists fingerprint records without vote chrome', async () => {
  setUser(ROLE.USER)
  renderGallery()

  expect(await screen.findAllByText('Fingerprint test')).toHaveLength(2)
  expect(screen.getAllByText('Scored')).toHaveLength(2)
  expect(screen.getAllByRole('button', { name: 'View details' })).toHaveLength(2)
  expect(screen.queryByRole('button', { name: 'Like' })).not.toBeInTheDocument()
})

test('all-site showcase hides dislike counts and admin actions from normal users', async () => {
  setUser(ROLE.USER)
  const user = userEvent.setup()
  renderGallery()
  await screen.findAllByText('Fingerprint test')

  await user.click(screen.getByRole('tab', { name: /All results/i }))

  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: 'Like' })).toHaveLength(2)
  )
  for (const button of screen.getAllByRole('button', { name: 'Like' })) {
    expect(button).toHaveTextContent('5')
  }
  for (const button of screen.getAllByRole('button', { name: 'Dislike' })) {
    expect(button).toHaveTextContent('Dislike')
    expect(button).not.toHaveTextContent('3')
  }
  expect(
    screen.queryByRole('button', { name: 'Delete this record' })
  ).not.toBeInTheDocument()
})

test('administrators see dislike counts and delete entries only in all-site view', async () => {
  setUser(ROLE.ADMIN)
  const user = userEvent.setup()
  renderGallery()
  await screen.findAllByText('Fingerprint test')

  expect(
    screen.queryByRole('button', { name: 'Delete this record' })
  ).not.toBeInTheDocument()

  await user.click(screen.getByRole('tab', { name: /All results/i }))

  await waitFor(() =>
    expect(
      screen.getAllByRole('button', { name: 'Delete this record' })
    ).toHaveLength(2)
  )
  for (const button of screen.getAllByRole('button', { name: 'Dislike' })) {
    expect(button).toHaveTextContent('3')
  }
})

test('test status panel shows testing progress and toasts when a test finishes', async () => {
  setUser(ROLE.USER)
  let calls = 0
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === '/api/fingerprint/showcase') {
      calls += 1
      const job =
        calls >= 2
          ? {
              ...fingerprintShowcaseJob,
              id: 9,
              status: 'done',
              stage: 'finished',
              progress: 100,
            }
          : {
              ...fingerprintShowcaseJob,
              id: 9,
              status: 'running',
              stage: 'sampling',
              progress: 35,
            }
      return { data: { success: true, data: { jobs: [job], total: 1 } } }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
  const success = vi.spyOn(toast, 'success')
  const statusClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  render(
    <QueryClientProvider client={statusClient}>
      <TestStatusPanel />
    </QueryClientProvider>
  )

  expect(await screen.findByText('Testing')).toBeInTheDocument()
  expect(screen.getByText('Fingerprint test')).toBeInTheDocument()
  expect(screen.getByText(/35%/)).toBeInTheDocument()
  expect(screen.queryByText('Scored')).not.toBeInTheDocument()

  await act(async () => {
    await statusClient.invalidateQueries({
      queryKey: PERSONAL_STATUS_QUERY_KEY,
    })
  })

  await waitFor(() =>
    expect(success).toHaveBeenCalledWith(
      'Fingerprint test · test completed',
      expect.objectContaining({ description: expect.stringContaining('FP A') })
    )
  )
  expect(await screen.findByText('Test completed')).toBeInTheDocument()
  expect(screen.queryByText('Scored')).not.toBeInTheDocument()
  statusClient.clear()
})
