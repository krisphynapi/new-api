import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import { RawTraceList } from '../components/RawTraceList'

const rawTrace = {
  id: 'raw-1',
  request_id: 'req-raw-1',
  upstream_request_id: 'up-raw-1',
  request_started_at: '2026-12-26T01:00:00Z',
  created_at: '2026-12-26T01:00:01Z',
  duration_ms: 20,
  model: 'requested-model',
  upstream_model: 'real-model',
  protocol: 'openai_responses',
  channel_name: 'provider-A',
  status_code: 200,
  stream: true,
  size: 120,
  usage: { input_tokens: 3, output_tokens: 2 },
  session_id: 'session-1',
  prompt_cache_key: 'cache-1',
}

let client: QueryClient

beforeEach(() => {
  vi.spyOn(authSession, 'getFreshAuthHeaders').mockResolvedValue({})
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  client.clear()
  vi.unstubAllGlobals()
})

function renderList() {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RawTraceList />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

it('filters raw logs by model, protocol and HTTP status before pagination', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/raw/filters') {
      return {
        data: {
          success: true,
          data: {
            models: ['requested-model'],
            protocols: ['openai_responses'],
            channels: ['provider-A'],
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: { items: [rawTrace], total: 1, page: 1, page_size: 20 },
      },
    }
  })
  renderList()
  expect(await screen.findByText('req-raw-1')).toBeVisible()
  const filters = screen.getByRole('form', { name: 'Filter raw gateway logs' })
  const model = within(filters).getByRole('combobox', { name: 'Model' })
  await user.click(model)
  await user.click(
    await screen.findByRole('option', { name: 'requested-model' })
  )
  const protocol = within(filters).getByRole('combobox', { name: 'Protocol' })
  await user.click(protocol)
  await user.click(
    await screen.findByRole('option', { name: 'openai_responses' })
  )
  const channel = within(filters).getByRole('combobox', { name: 'Channel' })
  await user.click(channel)
  await user.click(await screen.findByRole('option', { name: 'provider-A' }))
  await user.type(
    within(filters).getByRole('spinbutton', { name: 'HTTP status' }),
    '200'
  )
  await user.click(
    within(filters).getByRole('button', { name: 'Apply filters' })
  )
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/conversation-traces/raw',
      expect.objectContaining({
        params: {
          page: 1,
          page_size: 20,
          model: 'requested-model',
          protocol: 'openai_responses',
          channel: 'provider-A',
          status_code: '200',
        },
      })
    )
  )
})

it('exports and deletes selected raw logs across pages in batches', async () => {
  const user = userEvent.setup()
  const secondRaw = {
    ...rawTrace,
    id: 'raw-2',
    request_id: 'req-raw-2',
    created_at: '2026-12-26T00:59:59Z',
  }
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/conversation-traces/raw/filters') {
      return {
        data: {
          success: true,
          data: { models: [], protocols: [], channels: [] },
        },
      }
    }
    const page = Number(
      (config?.params as { page?: number } | undefined)?.page ?? 1
    )
    return {
      data: {
        success: true,
        data: {
          items: [page === 1 ? rawTrace : secondRaw],
          total: 21,
          page,
          page_size: 20,
        },
      },
    }
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url.endsWith('/export')) return { data: new Blob(['zip']) }
    return {
      data: {
        success: true,
        data: { deleted: ['raw-1', 'raw-2'], failed: [] },
      },
    }
  })
  const createObjectURL = vi.fn(() => 'blob:raw-export')
  const revokeObjectURL = vi.fn()
  class TestURL extends URL {
    static createObjectURL = createObjectURL
    static revokeObjectURL = revokeObjectURL
  }
  vi.stubGlobal('URL', TestURL)
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => undefined)
  renderList()
  await screen.findByText('req-raw-1')
  await user.click(
    screen.getByRole('checkbox', { name: 'Select raw gateway log raw-1' })
  )
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  await screen.findByText('req-raw-2')
  await user.click(
    screen.getByRole('checkbox', { name: 'Select raw gateway log raw-2' })
  )
  await user.click(
    screen.getByRole('button', { name: 'Export selected as ZIP' })
  )
  await waitFor(() => expect(click).toHaveBeenCalledOnce())
  expect(post).toHaveBeenCalledWith(
    '/api/conversation-traces/raw/export',
    { ids: ['raw-1', 'raw-2'] },
    expect.objectContaining({ responseType: 'blob' })
  )
  await user.click(screen.getByRole('button', { name: 'Delete selected' }))
  const dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith(
      '/api/conversation-traces/raw/delete',
      { ids: ['raw-1', 'raw-2'] },
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
})

it('confirms raw log reconciliation before redacting old records', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { items: [rawTrace], total: 1, page: 1, page_size: 20 },
    },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { scanned: 42, updated: 42, failed: 0, skipped: 0, remaining: 0 },
    },
  })
  const success = vi.spyOn(toast, 'success')
  renderList()
  await screen.findByText('req-raw-1')
  await user.click(screen.getByRole('button', { name: 'Clean up raw logs' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('No call record will be deleted')
  expect(post).not.toHaveBeenCalled()
  await user.click(
    within(dialog).getByRole('button', { name: 'Clean up raw logs' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/reconcile',
      {},
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
  expect(success).toHaveBeenCalledWith('Checked 42 raw logs and updated 42.')
})
