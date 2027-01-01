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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import { ConversationTracesPage } from '../page'

const settings = {
  enabled: false,
  mode: 'rawdata' as const,
  all_groups: false,
  groups: [] as string[],
  models: [] as string[],
  allowed_users: [] as number[],
  excluded_users: [] as number[],
  retention_days: 17,
  max_size_mb: 1024,
}

const emptyStatus = {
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
}

const emptyStorage = {
  path: '/data/rawdata',
  disk_total_bytes: 0,
  disk_used_bytes: 0,
  disk_free_bytes: 0,
  trajectory_total_bytes: 0,
  raw_records_bytes: 0,
  jsonl_files_bytes: 0,
  archive_staging_bytes: 0,
  raw_record_count: 0,
  jsonl_file_count: 0,
  updated_at: '',
}

const emptyS3 = {
  configured: false,
  reachable: false,
  bucket: '',
  root_prefix: '',
  prefix: '',
  folders: [],
  files: [],
  total_objects: 0,
  total_bytes: 0,
  history_objects: 0,
  history_bytes: 0,
  latest_modified: undefined,
  scanned_at: '',
}

const emptyArchive = {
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
  latest_modified: undefined,
  scanned_at: '',
}

let client: QueryClient

function renderPage() {
  render(
    <QueryClientProvider client={client}>
      <ConversationTracesPage />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.spyOn(authSession, 'getFreshAuthHeaders').mockResolvedValue({})
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/settings') {
      return { data: { success: true, data: settings } }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default'] } }
    }
    if (url === '/api/channel/models_enabled') {
      return { data: { success: true, data: ['example-model'] } }
    }
    if (url === '/api/conversation-traces/raw/upload') {
      return { data: { success: true, data: emptyStatus } }
    }
    if (url === '/api/conversation-traces/raw') {
      return {
        data: {
          success: true,
          data: { items: [], total: 0, page: 1, page_size: 50 },
        },
      }
    }
    if (url === '/api/conversation-traces/raw/storage') {
      return { data: { success: true, data: emptyStorage } }
    }
    if (url === '/api/conversation-traces/raw/s3/browse') {
      return { data: { success: true, data: emptyS3 } }
    }
    if (url === '/api/conversation-traces/raw/archive/browse') {
      return { data: { success: true, data: emptyArchive } }
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  client.clear()
})

it('renders the redesigned header, overview and five-step pipeline shell', async () => {
  renderPage()

  expect(await screen.findByText('Administration')).toBeVisible()
  expect(
    await screen.findByRole('heading', { name: 'Trajectory data' })
  ).toBeVisible()
  expect(
    screen.getByText(
      'Capture raw gateway calls, package them into JSONL files, upload to S3, and back them up to the archive server.'
    )
  ).toBeVisible()
  expect(screen.getByText('Raw gateway records only')).toBeVisible()

  const overview = await screen.findByLabelText('Pipeline overview')
  expect(overview).toBeVisible()
  for (const label of [
    'Capture status',
    'Unpackaged data',
    'Uploaded to S3',
    'Backed up',
    'Local disk',
  ]) {
    expect(overview).toHaveTextContent(label)
  }

  const stepper = await screen.findByLabelText('Trajectory data pipeline')
  expect(stepper).toBeVisible()
  for (const label of [
    'Capture scope',
    'Gateway records',
    'JSONL files',
    'S3 storage',
    'Disk backup',
  ]) {
    expect(stepper).toHaveTextContent(label)
  }

  const activeStep = screen.getByRole('button', { name: /Capture scope/ })
  expect(activeStep).toHaveAttribute('aria-current', 'step')
})

it('does not render the retired conversation trace tabs or list', () => {
  renderPage()
  expect(screen.queryByRole('tab')).toBeNull()
  expect(screen.queryByText('Conversation traces')).toBeNull()
})

it('switches the active pipeline step when a step button is clicked', async () => {
  const user = userEvent.setup()
  renderPage()

  const recordsButton = await screen.findByRole('button', {
    name: /Gateway records/,
  })
  await user.click(recordsButton)

  expect(recordsButton).toHaveAttribute('aria-current', 'step')
  expect(
    screen.getByRole('button', { name: /Capture scope/ })
  ).not.toHaveAttribute('aria-current')
})

it('keeps the page usable when overview inventory queries fail', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/settings') {
      return { data: { success: true, data: settings } }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default'] } }
    }
    if (url === '/api/channel/models_enabled') {
      return { data: { success: true, data: ['example-model'] } }
    }
    if (url === '/api/conversation-traces/raw/upload') {
      return { data: { success: true, data: emptyStatus } }
    }
    if (url === '/api/conversation-traces/raw') {
      return {
        data: {
          success: true,
          data: { items: [], total: 0, page: 1, page_size: 50 },
        },
      }
    }
    throw new Error(`Unexpected request: ${url}`)
  })

  renderPage()

  expect(
    await screen.findByRole('heading', { name: 'Trajectory data' })
  ).toBeVisible()
  const overview = await screen.findByLabelText('Pipeline overview')
  expect(overview).toHaveTextContent('Capture status')
  expect(overview).toHaveTextContent('Local disk')
})
