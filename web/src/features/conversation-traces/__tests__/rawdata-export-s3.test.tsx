import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import { RawExportStep } from '../components/raw-data/RawExportStep'
import { RawS3Step } from '../components/raw-data/RawS3Step'

const settings = {
  endpoint: 'https://s3.ap-southeast-1.amazonaws.com',
  bucket: 'incoming-feige-41-20261226',
  region: 'ap-southeast-1',
  prefix: '',
  access_key: 'AKIAOLD',
  secret_configured: true,
  configured: true,
  proxy: 'socks5://127.0.0.1:1080',
}

const summary = {
  unexported_records: 12,
  unexported_size: 4096,
  uploaded_records: 0,
  uploaded_size: 0,
  ready_chunks: 0,
  uploaded_chunks: 0,
}

const readyChunk = {
  id: 'chunk-ready',
  date: '2026-12-26',
  model: 'gpt-6.2-sol',
  file_name: 'gpt-6.2-sol-2026-12-26.jsonl',
  s3_key: '2026-12-26/gpt-6.2-sol/gpt-6.2-sol-2026-12-26.jsonl',
  s3_uri:
    's3://incoming-feige-41-20261226/2026-12-26/gpt-6.2-sol/gpt-6.2-sol-2026-12-26.jsonl',
  size: 2048,
  records: 10,
  status: 'ready' as const,
  created_at: '2026-12-26T01:00:00Z',
}

const uploadedChunk = {
  ...readyChunk,
  id: 'chunk-uploaded',
  file_name: 'gpt-6.2-sol-2026-12-26-010000.jsonl',
  status: 'uploaded' as const,
  uploaded_at: '2026-12-26T02:00:00Z',
}

const browseAvailable = {
  configured: true,
  reachable: true,
  bucket: 'incoming-feige-41-20261226',
  root_prefix: 'raw/',
  prefix: 'raw/',
  folders: [
    {
      prefix: 'raw/2026-12-30/gpt/',
      name: 'gpt',
      objects: 1,
      bytes: 2048,
      latest_modified: '2026-12-30T01:00:00Z',
    },
  ],
  files: [
    {
      key: 'raw/2026-12-30/a.jsonl',
      name: 'a.jsonl',
      size: 2048,
      modified: '2026-12-30T01:00:00Z',
    },
  ],
  total_objects: 2,
  total_bytes: 4096,
  history_objects: 2,
  history_bytes: 4096,
  latest_modified: '2026-12-30T01:00:00Z',
  scanned_at: '2026-12-30T01:00:01Z',
}

let client: QueryClient

beforeEach(() => {
  vi.spyOn(authSession, 'getFreshAuthHeaders').mockResolvedValue({})
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderExportStep() {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RawExportStep />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function renderS3Step() {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RawS3Step />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function mockStatusGet(
  statusData: Record<string, unknown> | (() => Record<string, unknown>)
) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/raw/upload') {
      const data = typeof statusData === 'function' ? statusData() : statusData
      return { data: { success: true, data } }
    }
    if (url === '/api/conversation-traces/raw/s3/browse') {
      return { data: { success: true, data: browseAvailable } }
    }
    return { data: { success: true, data: {} } }
  })
}

it('starts generation and shows prepare progress with byte, record and speed metrics', async () => {
  const user = userEvent.setup()
  let statusCalls = 0
  mockStatusGet(() => {
    statusCalls += 1
    if (statusCalls === 1) {
      return {
        settings,
        chunks: [],
        summary,
        prepare: {
          running: false,
          total_records: 0,
          processed_records: 0,
          total_bytes: 0,
          processed_bytes: 0,
          created: 0,
        },
      }
    }
    return {
      settings,
      chunks: [],
      summary,
      metrics: { prepare_bytes_per_second: 250 },
      prepare: {
        running: true,
        total_records: 10,
        processed_records: 4,
        total_bytes: 1000,
        processed_bytes: 400,
        created: 0,
      },
    }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        running: true,
        total_records: 10,
        processed_records: 0,
        total_bytes: 1000,
        processed_bytes: 0,
        created: 0,
      },
    },
  })
  renderExportStep()
  await screen.findByRole('button', { name: 'Generate JSONL files' })
  await user.click(screen.getByRole('button', { name: 'Generate JSONL files' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/upload/prepare',
      {},
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  expect(await screen.findByText('Records: 4 / 10')).toBeVisible()
  expect(screen.getByText('Bytes: 400 B / 1 KB')).toBeVisible()
  expect(screen.getByText('250 B/s')).toBeVisible()
})

it('confirms a manual chunk upload before starting the background upload', async () => {
  const user = userEvent.setup()
  mockStatusGet({
    settings,
    chunks: [readyChunk],
    summary: { ...summary, ready_chunks: 1 },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { ...readyChunk, status: 'uploading' } },
  })
  renderExportStep()
  await screen.findByText(readyChunk.file_name)
  await user.click(screen.getByRole('button', { name: 'Upload' }))
  const dialog = await screen.findByRole('alertdialog', {
    name: `Upload ${readyChunk.file_name}?`,
  })
  expect(post).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Upload' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      `/api/conversation-traces/raw/upload/chunks/${readyChunk.id}/upload`,
      { confirm: true },
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
})

it('confirms deletion of a chunk and calls the chunk delete endpoint', async () => {
  const user = userEvent.setup()
  mockStatusGet({
    settings,
    chunks: [readyChunk],
    summary: { ...summary, ready_chunks: 1 },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { deleted_chunks: 1, records: 10, size: 2048, failed: 0 },
    },
  })
  renderExportStep()
  await screen.findByText(readyChunk.file_name)
  await user.click(
    screen.getByRole('button', { name: `Delete ${readyChunk.file_name}` })
  )
  const dialog = await screen.findByRole('alertdialog', {
    name: `Delete ${readyChunk.file_name}?`,
  })
  expect(post).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      `/api/conversation-traces/raw/upload/chunks/${readyChunk.id}/delete`,
      {},
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
})

it('shows upload speed without duplicating uploaded totals in the S3 step', async () => {
  mockStatusGet({
    settings,
    chunks: [uploadedChunk],
    summary: { ...summary, uploaded_chunks: 1 },
    metrics: { s3_uploaded_files_total: 1, s3_uploaded_bytes_total: 2048 },
  })
  renderS3Step()
  expect(await screen.findByText('Upload speed')).toBeVisible()
  expect(screen.queryByText('Uploaded files')).not.toBeInTheDocument()
  expect(screen.queryByText('Uploaded size')).not.toBeInTheDocument()
})

it('keeps the existing secret key when the secret field is left blank', async () => {
  const user = userEvent.setup()
  mockStatusGet({
    settings,
    chunks: [uploadedChunk],
    summary: { ...summary, uploaded_chunks: 1 },
    metrics: { s3_uploaded_files_total: 1, s3_uploaded_bytes_total: 2048 },
  })
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: {
      success: true,
      data: { ...settings, bucket: 'incoming-new' },
    },
  })
  const success = vi.spyOn(toast, 'success')
  renderS3Step()
  const bucket = await screen.findByLabelText('Bucket')
  const secret = screen.getByLabelText('Secret key')
  expect(secret).toHaveAttribute('type', 'password')
  expect(secret).toHaveAttribute(
    'placeholder',
    'Leave blank to keep the existing secret key'
  )
  await user.clear(bucket)
  await user.type(bucket, 'incoming-new')
  await user.click(screen.getByRole('button', { name: 'Save S3 settings' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/upload/settings',
      expect.objectContaining({
        endpoint: settings.endpoint,
        bucket: 'incoming-new',
        region: settings.region,
        access_key: settings.access_key,
        proxy: settings.proxy,
      }),
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  const payload = put.mock.calls[0]?.[1] as Record<string, unknown>
  expect(payload.secret_key).toBeUndefined()
  await waitFor(() =>
    expect(success).toHaveBeenCalledWith('Rawdata upload settings saved')
  )
})

it('enters a S3 folder, refreshes the inventory and syncs history', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/raw/upload') {
      return {
        data: {
          success: true,
          data: {
            settings,
            chunks: [uploadedChunk],
            summary: { ...summary, uploaded_chunks: 1 },
            metrics: {
              s3_uploaded_files_total: 1,
              s3_uploaded_bytes_total: 2048,
            },
          },
        },
      }
    }
    if (url === '/api/conversation-traces/raw/s3/browse') {
      return { data: { success: true, data: browseAvailable } }
    }
    return { data: { success: true, data: {} } }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { scanned: 5, imported: 2, updated: 1, skipped: 1, failed: 0 },
    },
  })
  renderS3Step()

  const folderButton = await screen.findByRole('button', { name: 'gpt' })
  await user.click(folderButton)
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/s3/browse',
      expect.objectContaining({
        params: expect.objectContaining({ prefix: 'raw/2026-12-30/gpt/' }),
      })
    )
  )

  await user.click(screen.getByRole('button', { name: 'Refresh S3 inventory' }))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/s3/browse',
      expect.objectContaining({
        params: expect.objectContaining({ refresh: true }),
      })
    )
  )

  await user.click(screen.getByRole('button', { name: 'Sync history from S3' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/s3/reconcile',
      {},
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/s3/browse',
      expect.anything()
    )
  )
})

it('shows a clear unavailable state when the bucket cannot be reached', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/raw/upload') {
      return {
        data: {
          success: true,
          data: { settings, chunks: [], summary },
        },
      }
    }
    if (url === '/api/conversation-traces/raw/s3/browse') {
      return {
        data: {
          success: true,
          data: {
            ...browseAvailable,
            reachable: false,
            error: 'boom',
          },
        },
      }
    }
    return { data: { success: true, data: {} } }
  })
  renderS3Step()
  expect(await screen.findByText('S3 unavailable')).toBeVisible()
  expect(screen.getByText('boom')).toBeVisible()
  expect(screen.getByText('Unavailable')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Sync history from S3' })
  ).toBeDisabled()
})

it('shows a not-configured state when S3 has not been set up', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/raw/upload') {
      return {
        data: {
          success: true,
          data: {
            settings: {
              ...settings,
              configured: false,
              secret_configured: false,
            },
            chunks: [],
            summary,
          },
        },
      }
    }
    if (url === '/api/conversation-traces/raw/s3/browse') {
      return {
        data: {
          success: true,
          data: { ...browseAvailable, configured: false, reachable: false },
        },
      }
    }
    return { data: { success: true, data: {} } }
  })
  renderS3Step()
  expect(await screen.findByText('S3 not configured')).toBeVisible()
  expect(screen.getByText('Not configured')).toBeVisible()
})
