import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import { RawTraceList } from '../components/RawTraceList'
import { RawUploadPanel } from '../components/RawUploadPanel'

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

const uploadingChunk = {
  ...readyChunk,
  status: 'uploading' as const,
  uploaded_bytes: 1024,
}

const failedChunk = {
  ...readyChunk,
  id: 'chunk-failed',
  error: 'S3 timeout',
}

const rawFixture = {
  id: 'raw-1',
  request_id: 'req-1',
  request_started_at: '2026-12-26T01:00:00Z',
  created_at: '2026-12-26T01:00:01Z',
  duration_ms: 20,
  model: 'gpt-6.2-sol',
  protocol: 'openai_responses',
  channel_name: 'provider-A',
  status_code: 200,
  stream: false,
  size: 120,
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

function renderPanel(onChanged?: () => void) {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RawUploadPanel onChanged={onChanged} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function renderList() {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RawTraceList />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

it('saves S3 settings without exposing an existing secret key', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { settings, chunks: [], summary },
    },
  })
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: {
      success: true,
      data: { ...settings, bucket: 'incoming-new' },
    },
  })
  const success = vi.spyOn(toast, 'success')
  renderPanel()
  const bucket = await screen.findByLabelText('Bucket')
  const secret = screen.getByLabelText('Secret key')
  const proxy = screen.getByLabelText('Proxy')
  expect(proxy).toHaveValue(settings.proxy)
  expect(secret).toHaveAttribute('type', 'password')
  expect(secret).toHaveAttribute(
    'placeholder',
    'Leave blank to keep the existing secret key'
  )
  await user.clear(bucket)
  await user.type(bucket, 'incoming-new')
  await user.clear(proxy)
  await user.type(proxy, 'http://127.0.0.1:8080')
  await user.click(screen.getByRole('button', { name: 'Save S3 settings' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/upload/settings',
      expect.objectContaining({
        endpoint: settings.endpoint,
        bucket: 'incoming-new',
        region: settings.region,
        access_key: settings.access_key,
        proxy: 'http://127.0.0.1:8080',
      }),
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  const payload = put.mock.calls[0]?.[1] as Record<string, unknown>
  expect(payload.proxy).toBe('http://127.0.0.1:8080')
  expect(payload.secret_key).toBeUndefined()
  expect(success).toHaveBeenCalledWith('Rawdata upload settings saved')
})

it('prepares JSONL files in the background with progress and completion feedback', async () => {
  const user = userEvent.setup()
  let statusCalls = 0
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/raw/upload') {
      statusCalls += 1
      let prepare
      if (statusCalls === 1) {
        prepare = {
          running: false,
          total_records: 0,
          processed_records: 0,
          total_bytes: 0,
          processed_bytes: 0,
          created: 0,
        }
      } else if (statusCalls === 2) {
        prepare = {
          running: true,
          total_records: 10,
          processed_records: 4,
          total_bytes: 1000,
          processed_bytes: 400,
          created: 0,
        }
      } else {
        prepare = {
          running: false,
          total_records: 10,
          processed_records: 10,
          total_bytes: 1000,
          processed_bytes: 1000,
          created: 1,
          finished_at: '2026-12-26T01:01:00Z',
        }
      }
      return {
        data: {
          success: true,
          data: {
            settings,
            chunks: statusCalls < 3 ? [] : [readyChunk],
            summary:
              statusCalls < 3 ? summary : { ...summary, ready_chunks: 1 },
            prepare,
          },
        },
      }
    }
    return { data: { success: true, data: {} } }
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
  const info = vi.spyOn(toast, 'info')
  const success = vi.spyOn(toast, 'success')
  const onChanged = vi.fn()
  renderPanel(onChanged)
  await screen.findByText('No rawdata JSONL files prepared yet.')
  await user.click(screen.getByRole('button', { name: 'Prepare JSONL files' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/upload/prepare',
      {},
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  expect(info).toHaveBeenCalledWith('Preparation started')
  expect(await screen.findByText('Preparing JSONL files')).toBeVisible()
  expect(await screen.findByText('Records: 4 / 10')).toBeVisible()
  expect(screen.getByText('40%')).toBeVisible()
  await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(3), {
    timeout: 6000,
  })
  await waitFor(() =>
    expect(success).toHaveBeenCalledWith('Prepared 1 JSONL files.')
  )
  expect(await screen.findByText(readyChunk.file_name)).toBeVisible()
  expect(onChanged).toHaveBeenCalled()
})

it('explains when no model has 10 GiB of unexported data', async () => {
  const user = userEvent.setup()
  const emptyPrepare = {
    running: false,
    total_records: 5,
    processed_records: 5,
    total_bytes: 2048,
    processed_bytes: 2048,
    created: 0,
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        settings,
        chunks: [],
        summary,
        prepare: emptyPrepare,
      },
    },
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { ...emptyPrepare, running: true, processed_records: 0 },
    },
  })
  const info = vi.spyOn(toast, 'info')
  renderPanel()
  await screen.findByText('No rawdata JSONL files prepared yet.')
  await user.click(screen.getByRole('button', { name: 'Prepare JSONL files' }))
  await waitFor(() =>
    expect(info).toHaveBeenCalledWith(
      'No model has 10 GiB of unexported data yet. Uploaded rawdata is excluded.'
    )
  )
})

it('confirms uploads manually and shows uploading until polling completes', async () => {
  const user = userEvent.setup()
  let statusCalls = 0
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/raw/upload') {
      statusCalls += 1
      return {
        data: {
          success: true,
          data: {
            settings,
            chunks: statusCalls === 1 ? [readyChunk] : [uploadingChunk],
            summary: {
              ...summary,
              ready_chunks: statusCalls === 1 ? 1 : 0,
            },
          },
        },
      }
    }
    return { data: { success: true, data: {} } }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { ...readyChunk, status: 'uploading' },
    },
  })
  const info = vi.spyOn(toast, 'info')
  renderPanel()
  await screen.findByText(readyChunk.file_name)
  await user.click(screen.getByRole('button', { name: 'Upload' }))
  const dialog = await screen.findByRole('alertdialog', {
    name: `Upload ${readyChunk.file_name}?`,
  })
  expect(dialog).toHaveTextContent(readyChunk.file_name)
  expect(dialog).toHaveTextContent('s3:')
  expect(post).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Upload' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/upload/chunks/chunk-ready/upload',
      { confirm: true },
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  expect(info).toHaveBeenCalledWith(
    `Upload started for ${readyChunk.file_name}.`
  )
  const row = screen.getByText(readyChunk.file_name).closest('tr')
  expect(row).not.toBeNull()
  await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(2))
  await waitFor(() =>
    expect(within(row as HTMLElement).getByText('Uploading...')).toBeVisible()
  )
  expect(
    within(row as HTMLElement).getByText('50% · 1 KB / 2 KB')
  ).toBeVisible()
  expect(
    within(row as HTMLElement).queryByRole('button', { name: 'Upload' })
  ).not.toBeInTheDocument()
})

it('shows upload errors and allows retrying a failed chunk', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        settings,
        chunks: [failedChunk],
        summary: { ...summary, ready_chunks: 1 },
      },
    },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { ...failedChunk, status: 'uploading', error: undefined },
    },
  })
  renderPanel()
  await screen.findByText(failedChunk.file_name)
  expect(screen.getByText('Upload failed')).toBeVisible()
  expect(screen.getByText('S3 timeout')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Retry upload' }))
  const dialog = await screen.findByRole('alertdialog', {
    name: `Upload ${failedChunk.file_name}?`,
  })
  await user.click(within(dialog).getByRole('button', { name: 'Upload' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/upload/chunks/chunk-failed/upload',
      { confirm: true },
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
})

it('requests short-lived download tokens and downloads ready and uploaded chunks', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        settings,
        chunks: [readyChunk, uploadedChunk],
        summary: {
          ...summary,
          ready_chunks: 1,
          uploaded_chunks: 1,
          uploaded_records: 10,
          uploaded_size: 2048,
        },
      },
    },
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    const chunkID = url.split('/').at(-2) ?? ''
    return {
      data: {
        success: true,
        data: {
          token: `tok-${chunkID}`,
          url: `/api/conversation-traces/raw/upload/download?token=tok-${chunkID}`,
          expires_at: '2026-12-26T01:10:00Z',
        },
      },
    }
  })
  const clicks: Array<{ href: string; download: string }> = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    clicks.push({
      href: this.getAttribute('href') ?? '',
      download: this.getAttribute('download') ?? '',
    })
  })
  renderPanel()
  await screen.findByText(readyChunk.file_name)
  for (const chunk of [readyChunk, uploadedChunk]) {
    await user.click(
      screen.getByRole('button', { name: `Download ${chunk.file_name}` })
    )
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        `/api/conversation-traces/raw/upload/chunks/${chunk.id}/download-token`,
        {},
        expect.objectContaining({ skipAuthRefresh: true })
      )
    )
    await waitFor(() =>
      expect(clicks.at(-1)).toEqual({
        href: `/api/conversation-traces/raw/upload/download?token=tok-${chunk.id}`,
        download: chunk.file_name,
      })
    )
  }
  expect(clicks).toHaveLength(2)
})

it('reports an error when starting a rawdata download fails', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { settings, chunks: [readyChunk], summary },
    },
  })
  vi.spyOn(api, 'post').mockRejectedValue(new Error('token failed'))
  const error = vi.spyOn(toast, 'error')
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => undefined)
  renderPanel()
  await screen.findByText(readyChunk.file_name)
  await user.click(
    screen.getByRole('button', { name: `Download ${readyChunk.file_name}` })
  )
  await waitFor(() => expect(error).toHaveBeenCalled())
  expect(click).not.toHaveBeenCalled()
})

it('does not show an upload action for already uploaded chunks', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        settings,
        chunks: [uploadedChunk],
        summary: { ...summary, uploaded_records: 10, uploaded_chunks: 1 },
      },
    },
  })
  renderPanel()
  await screen.findByText(uploadedChunk.file_name)
  const row = screen.getByText(uploadedChunk.file_name).closest('tr')
  expect(row).not.toBeNull()
  expect(within(row as HTMLElement).getByText('Uploaded')).toBeVisible()
  expect(
    within(row as HTMLElement).queryByRole('button', { name: 'Upload' })
  ).not.toBeInTheDocument()
})

it('deletes only generated unuploaded JSONL files and keeps uploaded ones', async () => {
  const user = userEvent.setup()
  let statusCalls = 0
  vi.spyOn(api, 'get').mockImplementation(async () => {
    statusCalls += 1
    return {
      data: {
        success: true,
        data: {
          settings,
          chunks:
            statusCalls === 1 ? [readyChunk, uploadedChunk] : [uploadedChunk],
          summary:
            statusCalls === 1
              ? {
                  ...summary,
                  ready_chunks: 1,
                  uploaded_chunks: 1,
                  uploaded_records: 10,
                  uploaded_size: 2048,
                }
              : {
                  ...summary,
                  ready_chunks: 0,
                  uploaded_chunks: 1,
                  uploaded_records: 10,
                  uploaded_size: 2048,
                },
          prepare: {
            running: false,
            total_records: 0,
            processed_records: 0,
            total_bytes: 0,
            processed_bytes: 0,
            created: 0,
          },
        },
      },
    }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { deleted_chunks: 1, records: 10, size: 2048, failed: 0 },
    },
  })
  const success = vi.spyOn(toast, 'success')
  const onChanged = vi.fn()
  renderPanel(onChanged)
  await screen.findByText(readyChunk.file_name)
  expect(screen.getByText(uploadedChunk.file_name)).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Delete generated JSONL files' })
  )
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Delete generated JSONL files?',
  })
  expect(dialog).toHaveTextContent('Uploaded files will be kept')
  expect(dialog).toHaveTextContent('1 generated JSONL files')
  expect(post).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/upload/delete-generated',
      {},
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  expect(success).toHaveBeenCalledWith(
    'Deleted 1 generated JSONL files and restored 10 raw logs (2 KB).'
  )
  await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(2))
  expect(await screen.findByText(uploadedChunk.file_name)).toBeVisible()
  expect(onChanged).toHaveBeenCalled()
})

it('confirms deletion of uploaded raw data and reports the result', async () => {
  const user = userEvent.setup()
  let statusCalls = 0
  vi.spyOn(api, 'get').mockImplementation(async () => {
    statusCalls += 1
    return {
      data: {
        success: true,
        data: {
          settings,
          chunks: statusCalls === 1 ? [uploadedChunk] : [],
          summary:
            statusCalls === 1
              ? {
                  ...summary,
                  uploaded_records: 5,
                  uploaded_size: 5000,
                  uploaded_chunks: 1,
                }
              : summary,
        },
      },
    }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { deleted: 5, size: 5000, deleted_chunks: 1, failed: 0 },
    },
  })
  const success = vi.spyOn(toast, 'success')
  renderPanel()
  await screen.findByText(uploadedChunk.file_name)
  await user.click(
    screen.getByRole('button', { name: 'Delete uploaded raw data' })
  )
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Delete uploaded raw data?',
  })
  expect(post).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/upload/delete-uploaded',
      {},
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  expect(success).toHaveBeenCalledWith(
    'Deleted 5 uploaded raw logs and 1 JSONL files.'
  )
  await waitFor(() => expect(statusCalls).toBeGreaterThanOrEqual(2))
})

it('marks uploaded and prepared raw logs in the raw list status column', async () => {
  const uploaded = {
    ...rawFixture,
    id: 'raw-uploaded',
    request_id: 'req-uploaded',
    uploaded_at: '2026-12-26T02:00:00Z',
    uploaded_file: '2026-12-26/gpt-6.2-sol/gpt-6.2-sol-2026-12-26.jsonl',
  }
  const prepared = {
    ...rawFixture,
    id: 'raw-prepared',
    request_id: 'req-prepared',
    upload_chunk: 'chunk-ready',
  }
  const plain = {
    ...rawFixture,
    id: 'raw-plain',
    request_id: 'req-plain',
  }
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/raw/upload') {
      return {
        data: {
          success: true,
          data: { settings, chunks: [], summary },
        },
      }
    }
    if (url === '/api/conversation-traces/raw') {
      return {
        data: {
          success: true,
          data: {
            items: [uploaded, prepared, plain],
            total: 3,
            page: 1,
            page_size: 20,
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: { models: [], protocols: [], channels: [] },
      },
    }
  })
  renderList()
  expect(await screen.findByText('req-uploaded')).toBeVisible()
  expect(screen.getByText('Upload status')).toBeVisible()
  const uploadedRow = screen
    .getByText('req-uploaded')
    .closest('tr') as HTMLElement
  expect(within(uploadedRow).getByText('Uploaded')).toBeVisible()
  const preparedRow = screen
    .getByText('req-prepared')
    .closest('tr') as HTMLElement
  expect(within(preparedRow).getByText('Prepared')).toBeVisible()
  const plainRow = screen.getByText('req-plain').closest('tr') as HTMLElement
  expect(within(plainRow).queryByText('Uploaded')).not.toBeInTheDocument()
  expect(within(plainRow).queryByText('Prepared')).not.toBeInTheDocument()
})

it('deletes only the manually selected JSONL file after confirmation', async () => {
  const user = userEvent.setup()
  const secondReadyChunk = {
    ...readyChunk,
    id: 'chunk-ready-2',
    file_name: 'gpt-6.2-sol-2026-12-27.jsonl',
    s3_key: '2026-12-27/gpt-6.2-sol/gpt-6.2-sol-2026-12-27.jsonl',
    s3_uri:
      's3://incoming-feige-41-20261226/2026-12-27/gpt-6.2-sol/gpt-6.2-sol-2026-12-27.jsonl',
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        settings,
        chunks: [readyChunk, secondReadyChunk, uploadedChunk],
        summary: {
          ...summary,
          ready_chunks: 2,
          uploaded_chunks: 1,
          uploaded_records: 10,
          uploaded_size: 2048,
        },
      },
    },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { deleted_chunks: 1, records: 10, size: 2048, failed: 0 },
    },
  })
  const success = vi.spyOn(toast, 'success')
  renderPanel()
  await screen.findByText(readyChunk.file_name)
  expect(
    screen.getByRole('button', { name: 'Delete selected (0)' })
  ).toBeDisabled()
  await user.click(
    screen.getByRole('checkbox', { name: `Select ${readyChunk.file_name}` })
  )
  await user.click(
    screen.getByRole('button', { name: 'Delete selected (1)' })
  )
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Delete selected JSONL files?',
  })
  expect(dialog).toHaveTextContent('1 selected JSONL files')
  expect(post).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      `/api/conversation-traces/raw/upload/chunks/${readyChunk.id}/delete`,
      {},
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  expect(post).toHaveBeenCalledTimes(1)
  expect(success).toHaveBeenCalledWith(
    'Deleted 1 JSONL files and unlinked 10 raw logs (2 KB).'
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Delete selected (0)' })
    ).toBeDisabled()
  )
})

it('select-all picks only deletable JSONL files and skips uploading ones', async () => {
  const user = userEvent.setup()
  const uploadingDistinct = {
    ...uploadingChunk,
    id: 'chunk-uploading',
    file_name: 'gpt-6.2-sol-2026-12-27-uploading.jsonl',
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        settings,
        chunks: [readyChunk, uploadedChunk, uploadingDistinct],
        summary: {
          ...summary,
          ready_chunks: 1,
          uploaded_chunks: 1,
        },
      },
    },
  })
  renderPanel()
  await screen.findByText(readyChunk.file_name)
  expect(
    screen.getByRole('checkbox', {
      name: `Select ${uploadingDistinct.file_name}`,
    })
  ).toHaveAttribute('aria-disabled', 'true')
  await user.click(
    screen.getByRole('checkbox', { name: 'Select all JSONL files' })
  )
  expect(
    screen.getByRole('button', { name: 'Delete selected (2)' })
  ).toBeEnabled()
  await user.click(
    screen.getByRole('checkbox', { name: 'Select all JSONL files' })
  )
  expect(
    screen.getByRole('button', { name: 'Delete selected (0)' })
  ).toBeDisabled()
})
