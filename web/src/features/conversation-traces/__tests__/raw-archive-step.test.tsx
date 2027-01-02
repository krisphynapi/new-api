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
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import { RawArchiveStep } from '../components/raw-data/RawArchiveStep'

const browseConfigured = {
  configured: true,
  reachable: true,
  error: undefined,
  remote_path: '/data/archive/raw',
  files: [
    {
      name: 'gpt-6.2-sol-2026-12-30.jsonl',
      path: '/data/archive/raw/2026-12-30/gpt-6.2-sol/gpt-6.2-sol-2026-12-30.jsonl',
      size: 2048,
      modified: '2026-12-30T01:00:00Z',
    },
    {
      name: 'claude-2026-12-29.jsonl',
      path: '/data/archive/raw/2026-12-29/claude/claude-2026-12-29.jsonl',
      size: 4096,
      modified: '2026-12-29T12:00:00Z',
    },
  ],
  total_files: 2,
  total_bytes: 6144,
  disk_total_bytes: 1_000_000,
  disk_used_bytes: 300_000,
  disk_free_bytes: 700_000,
  transferred_files: 2,
  transferred_bytes: 6144,
  latest_modified: '2026-12-30T01:00:00Z',
  scanned_at: '2026-12-30T01:00:01Z',
}

const baseArchive = {
  configured: true,
  auto_delete: false,
  running: false,
  stage: 'idle',
  history: [],
}

function makeStatus(archiveOverride?: Record<string, unknown>) {
  return {
    settings: {
      endpoint: '',
      bucket: '',
      region: '',
      prefix: '',
      access_key: '',
      secret_configured: false,
      configured: false,
      proxy: '',
    },
    chunks: [],
    summary: {
      unexported_records: 0,
      unexported_size: 0,
      uploaded_records: 0,
      uploaded_size: 0,
      ready_chunks: 0,
      uploaded_chunks: 0,
    },
    archive: { ...baseArchive, ...archiveOverride },
    metrics: {
      s3_upload_bytes_per_second: 0,
      archive_bytes_per_second: 0,
      prepare_bytes_per_second: 0,
      s3_uploaded_files_total: 0,
      s3_uploaded_bytes_total: 0,
      archive_transferred_files_total: 2,
      archive_transferred_bytes_total: 6144,
    },
  }
}

let client: QueryClient
let statusData: unknown
let browseData: unknown
let browseCalls: { refresh: unknown }[]

beforeEach(() => {
  vi.spyOn(authSession, 'getFreshAuthHeaders').mockResolvedValue({})
  browseCalls = []
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/conversation-traces/raw/upload') {
      return { data: { success: true, data: statusData } }
    }
    if (url === '/api/conversation-traces/raw/archive/browse') {
      browseCalls.push({
        refresh: (config?.params as { refresh?: unknown } | undefined)?.refresh,
      })
      return { data: { success: true, data: browseData } }
    }
    return { data: { success: true, data: {} } }
  })
})

afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderStep() {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RawArchiveStep />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

it('shows the not-configured state when the archive destination is not set up', async () => {
  statusData = makeStatus()
  browseData = {
    configured: false,
    reachable: false,
    remote_path: '',
    files: [],
    total_files: 0,
    total_bytes: 0,
    disk_total_bytes: 0,
    disk_used_bytes: 0,
    disk_free_bytes: 0,
    transferred_files: 0,
    transferred_bytes: 0,
    scanned_at: '2026-12-30T01:00:01Z',
  }
  renderStep()
  expect(await screen.findByText('Not configured')).toBeVisible()
  expect(screen.getByText('Archive server not configured')).toBeVisible()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})

it('renders the remote file list without duplicating overview totals or disk usage', async () => {
  statusData = makeStatus()
  browseData = browseConfigured
  renderStep()

  expect(await screen.findByText('Connected')).toBeVisible()
  expect(screen.getByText('/data/archive/raw')).toBeVisible()
  // Backup totals and disk capacity live in the unified overview card now.
  expect(screen.queryByText('Remote disk')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Remote disk usage')).not.toBeInTheDocument()
  expect(screen.queryByText('Inventory size')).not.toBeInTheDocument()
  expect(screen.queryByText('Transferred files')).not.toBeInTheDocument()
  expect(screen.queryByText('Transferred bytes')).not.toBeInTheDocument()
  expect(
    screen.queryByText('300 KB / 1 MB · 700 KB free')
  ).not.toBeInTheDocument()

  const table = await screen.findByRole('table')
  const rows = within(table).getAllByRole('row')
  expect(rows).toHaveLength(3)
  const firstRow = within(rows[1] as HTMLElement)
  const secondRow = within(rows[2] as HTMLElement)
  expect(firstRow.getByText('gpt-6.2-sol-2026-12-30.jsonl')).toBeVisible()
  expect(firstRow.getByText('2 KB')).toBeVisible()
  expect(
    firstRow.getByText(
      '/data/archive/raw/2026-12-30/gpt-6.2-sol/gpt-6.2-sol-2026-12-30.jsonl'
    )
  ).toBeVisible()
  expect(secondRow.getByText('claude-2026-12-29.jsonl')).toBeVisible()
  expect(secondRow.getByText('4.1 KB')).toBeVisible()
})

it('saves the auto-delete switch through the archive settings API', async () => {
  const user = userEvent.setup()
  const success = vi.spyOn(toast, 'success')
  statusData = makeStatus({ auto_delete: false })
  browseData = browseConfigured
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: { ...baseArchive, auto_delete: true } },
  })
  renderStep()
  await screen.findByText('Connected')

  const toggle = screen.getByRole('switch', {
    name: 'Delete local file after backup',
  })
  await user.click(toggle)

  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/upload/archive/settings',
      { auto_delete: true },
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  expect(success).toHaveBeenCalledWith('Archive auto-delete setting updated')
})

it('forces a fresh inventory listing when the refresh button is clicked', async () => {
  statusData = makeStatus()
  browseData = browseConfigured
  renderStep()
  await screen.findByText('Connected')
  expect(browseCalls).toHaveLength(1)

  const user = userEvent.setup()
  await user.click(
    screen.getByRole('button', { name: 'Refresh archive inventory' })
  )

  await waitFor(() => expect(browseCalls).toHaveLength(2))
  expect(browseCalls[1]?.refresh).toBe(true)
})

it('shows the live archive stage, progress and transfer speed while archiving', async () => {
  statusData = makeStatus({
    running: true,
    stage: 'transferring',
    file_name: 'gpt-6.2-sol-2026-12-30.jsonl',
    archive_size: 2048,
    progress_bytes: 1024,
    progress_total_bytes: 2048,
    progress_percent: 50,
  })
  ;(
    statusData as { metrics: { archive_bytes_per_second: number } }
  ).metrics.archive_bytes_per_second = 2048
  browseData = browseConfigured
  renderStep()

  expect(
    await screen.findByText('Transferring to archive server')
  ).toBeVisible()
  expect(screen.getByText('2 KB/s')).toBeVisible()
  const archiveProgress = screen.getByRole('progressbar', {
    name: 'Archive progress',
  })
  const liveArea = archiveProgress.closest('div.space-y-3') as HTMLElement
  expect(
    within(liveArea).getByText('gpt-6.2-sol-2026-12-30.jsonl')
  ).toBeVisible()
  expect(screen.getByText('50% · 1 KB / 2 KB')).toBeVisible()
})

it('shows an unavailable alert when the archive server cannot be reached', async () => {
  statusData = makeStatus()
  browseData = {
    configured: true,
    reachable: false,
    error: 'ssh timeout',
    remote_path: '/data/archive/raw',
    files: [],
    total_files: 0,
    total_bytes: 0,
    disk_total_bytes: 0,
    disk_used_bytes: 0,
    disk_free_bytes: 0,
    transferred_files: 0,
    transferred_bytes: 0,
    scanned_at: '2026-12-30T01:00:01Z',
  }
  renderStep()
  expect(await screen.findByText('Unavailable')).toBeVisible()
  expect(screen.getByText('Archive server unavailable')).toBeVisible()
  expect(screen.getByText('ssh timeout')).toBeVisible()
  expect(screen.getByText('No inventory available')).toBeVisible()
})

it('shows an empty state when the remote archive directory has no files', async () => {
  statusData = makeStatus()
  browseData = {
    ...browseConfigured,
    files: [],
    total_files: 0,
    total_bytes: 0,
  }
  renderStep()
  expect(await screen.findByText('No files archived yet')).toBeVisible()
})
