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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import type {
  ConversationTraceSettings,
  RawArchiveBrowse,
  RawS3Browse,
  RawStorageStatus,
  RawUploadStatus,
} from '../api'
import { ConversationTracesPage } from '../page'

vi.mock('../components/raw-data/RawModelAnalytics', () => ({
  RawModelAnalytics: () => (
    <div
      data-testid='raw-model-analytics'
      aria-label='Model distribution analytics'
    />
  ),
}))

const TRACE_API = '/api/conversation-traces'

const FIXED_TIME = '2026-12-30T01:00:00Z'

/** Fixtures mirror the backend contract in rawdata-redesign-contract.md. */

const traceSettings: ConversationTraceSettings = {
  enabled: true,
  mode: 'rawdata',
  all_groups: true,
  groups: [],
  models: [],
  allowed_users: [],
  excluded_users: [],
  retention_days: 17,
  max_size_mb: 1024,
}

const storageStatus: RawStorageStatus = {
  path: '/data/new-api-data/raw',
  disk_total_bytes: 100 * 1024 ** 3,
  disk_used_bytes: 37 * 1024 ** 3,
  disk_free_bytes: 63 * 1024 ** 3,
  trajectory_total_bytes: 12 * 1024 ** 3,
  raw_records_bytes: 4 * 1024 ** 3,
  jsonl_files_bytes: 6 * 1024 ** 3,
  archive_staging_bytes: 2 * 1024 ** 3,
  raw_record_count: 128,
  jsonl_file_count: 12,
  updated_at: FIXED_TIME,
}

const s3Browse: RawS3Browse = {
  configured: true,
  reachable: true,
  bucket: 'rawdata',
  root_prefix: 'new-api/raw/',
  prefix: 'new-api/raw/',
  folders: [
    {
      prefix: 'new-api/raw/2026-12-26/',
      name: '2026-12-26',
      objects: 2,
      bytes: 1_800_000,
      latest_modified: FIXED_TIME,
    },
  ],
  files: [
    {
      key: 'new-api/raw/2026-12-26/example-model-a.jsonl',
      name: 'example-model-a.jsonl',
      size: 900_000,
      modified: FIXED_TIME,
      etag: 'etag-example',
      storage_class: 'STANDARD',
    },
  ],
  total_objects: 12,
  total_bytes: 6_400_000,
  history_objects: 12,
  history_bytes: 6_400_000,
  latest_modified: FIXED_TIME,
  scanned_at: FIXED_TIME,
}

const archiveBrowse: RawArchiveBrowse = {
  configured: true,
  reachable: true,
  remote_path: 'backup@archive:/data/rawdata-backup',
  files: [
    {
      name: 'example-model-a.jsonl',
      path: '/data/rawdata-backup/2026-12-26/example-model-a.jsonl',
      size: 900_000,
      modified: FIXED_TIME,
    },
  ],
  total_files: 9,
  total_bytes: 5_100_000,
  disk_total_bytes: 200 * 1024 ** 3,
  disk_used_bytes: 80 * 1024 ** 3,
  disk_free_bytes: 120 * 1024 ** 3,
  transferred_files: 9,
  transferred_bytes: 5_100_000,
  latest_modified: FIXED_TIME,
  scanned_at: FIXED_TIME,
}

const uploadStatus: RawUploadStatus = {
  settings: {
    endpoint: 'https://s3.example.com',
    bucket: 'rawdata',
    region: 'us-east-1',
    prefix: 'new-api/raw/',
    access_key: 'ak',
    secret_configured: true,
    configured: true,
    proxy: '',
  },
  chunks: [],
  summary: {
    unexported_records: 128,
    unexported_size: 4 * 1024 ** 3,
    uploaded_records: 12,
    uploaded_size: 6_400_000,
    ready_chunks: 0,
    uploaded_chunks: 12,
  },
  prepare: {
    running: false,
    total_records: 128,
    processed_records: 128,
    total_bytes: 4 * 1024 ** 3,
    processed_bytes: 4 * 1024 ** 3,
    created: 0,
  },
  archive: {
    configured: true,
    auto_delete: false,
    running: false,
    history: [],
  },
  metrics: {
    s3_upload_bytes_per_second: 0,
    archive_bytes_per_second: 0,
    prepare_bytes_per_second: 0,
    sampled_at: FIXED_TIME,
    s3_uploaded_files_total: 12,
    s3_uploaded_bytes_total: 6_400_000,
    archive_transferred_files_total: 9,
    archive_transferred_bytes_total: 5_100_000,
  },
}

function envelope<T>(data: T) {
  return { data: { success: true, data } }
}

function mockGet(url: string) {
  if (url === `${TRACE_API}/settings`) return envelope(traceSettings)
  if (url === '/api/group/') return envelope(['default'])
  if (url === '/api/channel/models_enabled') {
    return envelope(['example-model'])
  }
  if (url === `${TRACE_API}/raw/filters`) {
    return envelope({ models: [], protocols: [], channels: [] })
  }
  if (url === `${TRACE_API}/raw/storage`) return envelope(storageStatus)
  if (url.startsWith(`${TRACE_API}/raw/s3/browse`)) return envelope(s3Browse)
  if (url.startsWith(`${TRACE_API}/raw/archive/browse`)) {
    return envelope(archiveBrowse)
  }
  if (url === `${TRACE_API}/raw/upload`) return envelope(uploadStatus)
  if (url === `${TRACE_API}/raw`) {
    return envelope({ items: [], total: 0, page: 1, page_size: 20 })
  }
  // Catch-all: neutral success so an endpoint a future step loads does not
  // surface an unexpected-URL failure in this integration suite.
  return envelope({ items: [], total: 0, chunks: [], history: [] })
}

let client: QueryClient

function renderPage() {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ConversationTracesPage />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.spyOn(authSession, 'getFreshAuthHeaders').mockResolvedValue({})
  vi.spyOn(api, 'get').mockImplementation((url) =>
    Promise.resolve(mockGet(url))
  )
  vi.spyOn(api, 'post').mockResolvedValue(
    envelope({ scanned: 0, imported: 0, updated: 0, skipped: 0, failed: 0 })
  )
  vi.spyOn(api, 'put').mockResolvedValue(envelope({ ok: true }))
  vi.spyOn(api, 'delete').mockResolvedValue(envelope({ ok: true }))
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  client.clear()
})

const STEP_LABELS = [
  'Capture scope',
  'Gateway records',
  'JSONL files',
  'S3 storage',
  'Disk backup',
] as const

function stepButton(nav: HTMLElement, label: string) {
  return within(nav).getByRole('button', { name: new RegExp(label) })
}

function metricCard(overview: HTMLElement, title: string): HTMLElement {
  const titleNode = within(overview).getByText(title)
  const card = (titleNode.closest('[data-slot="card-content"]') ??
    titleNode.closest('div')) as HTMLElement | null
  if (!card) throw new Error(`Metric card "${title}" was not found`)
  return card
}

it('retired conversation traces tab and list are gone; the pipeline opens on Capture scope', async () => {
  renderPage()

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Trajectory data' })
  ).toBeVisible()
  expect(screen.getByText('Raw gateway records only')).toBeVisible()

  // The retired conversation-trace mode must not appear as a tab or a list.
  expect(screen.queryByRole('tab')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('heading', { name: 'Conversation traces' })
  ).not.toBeInTheDocument()

  const nav = await screen.findByRole('navigation', {
    name: 'Trajectory data pipeline',
  })
  for (const label of STEP_LABELS) {
    expect(stepButton(nav, label)).toBeVisible()
  }

  const captureStep = stepButton(nav, 'Capture scope')
  expect(captureStep).toHaveAttribute('aria-current', 'step')

  expect(await screen.findByText('Enable raw capture')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Save capture settings' })
  ).toBeVisible()
})

it('overview surfaces capture, unpackaged, S3 inventory, archive and local disk metrics after loading', async () => {
  renderPage()

  const overview = (await screen.findByLabelText(
    'Pipeline overview'
  )) as HTMLElement
  for (const title of [
    'Capture status',
    'Unpackaged data',
    'Uploaded to S3',
    'Backed up',
    'Local disk',
  ]) {
    expect(within(overview).getByText(title)).toBeVisible()
  }

  // Wait for the inventory queries to populate the metric cards.
  await within(overview).findByText('6.4 MB')

  // S3 inventory totals: 12 objects, 6.4 MB.
  const s3Card = metricCard(overview, 'Uploaded to S3')
  expect(s3Card).toHaveTextContent('6.4 MB')
  expect(s3Card).toHaveTextContent('12')

  // Archive totals: 9 files, 5.1 MB.
  const archiveCard = metricCard(overview, 'Backed up')
  expect(archiveCard).toHaveTextContent('5.1 MB')
  expect(archiveCard).toHaveTextContent('9')

  // Local disk occupancy: free space is rendered next to the trajectory bytes.
  const diskCard = metricCard(overview, 'Local disk')
  expect(diskCard).toHaveTextContent(/free/i)
  expect(diskCard).toHaveTextContent(/\d/)
})

it('renders the model analytics panel between the pipeline overview and the stepper', async () => {
  renderPage()

  const overview = (await screen.findByLabelText(
    'Pipeline overview'
  )) as HTMLElement
  const analytics = screen.getByTestId('raw-model-analytics')
  const nav = await screen.findByRole('navigation', {
    name: 'Trajectory data pipeline',
  })

  // The panel stays visible above the step stepper: overview → analytics → stepper.
  expect(
    overview.compareDocumentPosition(analytics) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(
    analytics.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
})

it('switches to each pipeline step and renders its panel content', async () => {
  const user = userEvent.setup()
  renderPage()

  const nav = await screen.findByRole('navigation', {
    name: 'Trajectory data pipeline',
  })

  await user.click(stepButton(nav, 'Gateway records'))
  expect(stepButton(nav, 'Gateway records')).toHaveAttribute(
    'aria-current',
    'step'
  )
  expect(
    await screen.findByRole('button', { name: 'Refresh list' })
  ).toBeVisible()

  await user.click(stepButton(nav, 'JSONL files'))
  expect(stepButton(nav, 'JSONL files')).toHaveAttribute('aria-current', 'step')
  expect(await screen.findByText('Prepare JSONL files')).toBeVisible()

  await user.click(stepButton(nav, 'S3 storage'))
  expect(stepButton(nav, 'S3 storage')).toHaveAttribute('aria-current', 'step')
  expect(await screen.findByText('S3 inventory')).toBeVisible()

  await user.click(stepButton(nav, 'Disk backup'))
  expect(stepButton(nav, 'Disk backup')).toHaveAttribute('aria-current', 'step')
  expect(await screen.findByText('Remote archive inventory')).toBeVisible()
})

it('S3 step lists folders and files and exposes history synchronization', async () => {
  const user = userEvent.setup()
  renderPage()

  const nav = await screen.findByRole('navigation', {
    name: 'Trajectory data pipeline',
  })
  await user.click(stepButton(nav, 'S3 storage'))

  expect(await screen.findByText('2026-12-26')).toBeVisible()
  expect(await screen.findByText('example-model-a.jsonl')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Sync history from S3' })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Refresh S3 inventory' })
  ).toBeVisible()
})

it('exposes step primary and secondary actions with stable accessible names', async () => {
  const user = userEvent.setup()
  renderPage()

  const nav = await screen.findByRole('navigation', {
    name: 'Trajectory data pipeline',
  })

  // Capture scope step (active by default).
  expect(await screen.findByText('Enable raw capture')).toBeVisible()
  expect(
    await screen.findByRole('button', { name: 'Save capture settings' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Reset changes' })).toBeVisible()

  // JSONL files step.
  await user.click(stepButton(nav, 'JSONL files'))
  expect(await screen.findByText('Prepare JSONL files')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Generate JSONL files' })
  ).toBeVisible()

  // S3 storage step.
  await user.click(stepButton(nav, 'S3 storage'))
  expect(await screen.findByText('S3 inventory')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Save S3 settings' })).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Refresh S3 inventory' })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Sync history from S3' })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Go to JSONL files' })
  ).toBeVisible()

  // Disk backup step.
  await user.click(stepButton(nav, 'Disk backup'))
  expect(await screen.findByText('Remote archive inventory')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Refresh archive inventory' })
  ).toBeVisible()
})
