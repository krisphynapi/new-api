import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import { TraceList } from '../components/TraceList'

const fixture = {
  user_id: 23,
  group: 'research',
  protocol: 'openai-chat',
  model: 'test-model',
  updated_at: '2026-12-24T10:00:00Z',
  events: 1,
  messages: 2,
  size: 100,
}
const first = { ...fixture, id: 'trace-first', username: 'first-user' }
const second = { ...fixture, id: 'trace-second', username: 'second-user' }
const another = { ...fixture, id: 'trace-another', username: 'another-user' }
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
        <TraceList />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

const filterOptions = {
  models: ['legacy-model', 'test-model'],
  groups: ['research'],
  protocols: ['openai-chat'],
  users: [
    { id: 7, username: '' },
    { id: 23, username: 'second-user' },
    { id: 42, username: 'second-user' },
  ],
}

const stats = {
  conversations: 63,
  events: 160,
  turns: 110,
  messages: 215,
  tool_calls: 19,
  size: 2400000,
  pending: 0,
}

it('shows total storage, filtered totals and per-row turns independently of requests', async () => {
  const items = [
    { ...first, events: 9, turns: 3, messages: 6, tool_calls: 0 },
    second,
  ]
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/conversation-traces/filters') {
      return { data: { success: true, data: filterOptions } }
    }
    const filtered = (config?.params as { group?: string } | undefined)?.group
    const filtered_stats = filtered
      ? {
          conversations: 2,
          events: 10,
          turns: 3,
          messages: 8,
          tool_calls: 0,
          size: 200,
          pending: 1,
        }
      : stats
    return {
      data: {
        success: true,
        data: {
          items,
          total: filtered_stats.conversations,
          stats: { ...stats, pending: 1 },
          filtered_stats,
        },
      },
    }
  })
  renderList()
  await screen.findByText('first-user')
  await user.click(screen.getByRole('combobox', { name: 'Group' }))
  await user.click(await screen.findByRole('option', { name: 'research' }))
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
  const filtered = await screen.findByRole('region', {
    name: 'Filtered results',
  })
  expect(filtered).toHaveTextContent('200 B')
  expect(within(filtered).getByText('2')).toBeVisible()
  const all = screen.getByRole('region', { name: 'All conversations' })
  for (const value of ['63', '160', '110', '215', '19', '2.4 MB']) {
    expect(within(all).getByText(value)).toBeVisible()
  }
  const row = screen.getByRole('row', { name: /first-user/ })
  expect(row).toHaveTextContent('3 turns · 6 messages')
  expect(row).toHaveTextContent('9 requests · 0 tool calls')
  const legacy = screen.getByRole('row', { name: /second-user/ })
  expect(legacy).toHaveTextContent('— turns')
  expect(legacy).toHaveTextContent('— tool calls')
  fireEvent.click(screen.getByRole('button', { name: 'Refresh list' }))
  await waitFor(() =>
    expect(
      get.mock.calls.filter(([url]) => url === '/api/conversation-traces/')
    ).toHaveLength(3)
  )
})

it('distinguishes legacy zero placeholders from measured counts when all records are pending', async () => {
  const legacy = {
    ...second,
    counted: false,
    turns: 0,
    tool_calls: 0,
    messages: 28,
  }
  const totals = {
    conversations: 1,
    events: 1,
    turns: 0,
    messages: 0,
    tool_calls: 0,
    size: 100,
    pending: 1,
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [legacy], total: 1, stats: totals } },
  })
  renderList()
  const row = await screen.findByRole('row', { name: /second-user/ })
  expect(row).toHaveTextContent('— turns · — messages')
  expect(row).toHaveTextContent('1 requests · — tool calls')
  const all = screen.getByRole('region', { name: 'All conversations' })
  expect(within(all).getAllByText('—')).toHaveLength(3)
  expect(within(all).getByText('100 B')).toBeVisible()
})

it('updates displayed storage when the interface language changes', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [], total: 0, stats } },
  })
  renderList()
  expect(await screen.findByText('2.4 MB')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Update statistics' })
  ).not.toBeInTheDocument()
  const previous = i18next.language
  try {
    await act(async () => {
      await i18next.changeLanguage('fr')
    })
    expect(screen.getByText('2,4 MB')).toBeVisible()
  } finally {
    await act(async () => {
      await i18next.changeLanguage(previous)
    })
  }
})

it('keeps the confirmation open after a rejected update and only retries on demand', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [first], total: 1, stats } },
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: { success: false, message: 'Could not update history' },
    })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: { scanned: 1, merged: 0, failed: 0, remaining: 0 },
      },
    })
  const error = vi.spyOn(toast, 'error')
  renderList()
  await screen.findByText('first-user')
  vi.mocked(authSession.getFreshAuthHeaders).mockClear()
  fireEvent.click(screen.getByRole('button', { name: 'Reconcile history' }))
  const dialog = await screen.findByRole('alertdialog')
  const confirm = within(dialog).getByRole('button', { name: 'Continue' })
  fireEvent.click(confirm)
  await waitFor(() =>
    expect(error).toHaveBeenCalledWith('Could not update history')
  )
  expect(authSession.getFreshAuthHeaders).toHaveBeenCalledOnce()
  expect(post).toHaveBeenCalledOnce()
  await waitFor(() => expect(confirm).toBeEnabled())
  fireEvent.click(confirm)
  expect(
    await screen.findByText(/Scanned: 1 · Merged: 0 · Failed: 0 · Remaining: 0/)
  ).toBeVisible()
  expect(post).toHaveBeenCalledTimes(2)
})

it('confirms a full history update and refreshes pending totals after the run', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { scanned: 50, merged: 8, failed: 1, remaining: 13 },
    },
  })
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: {
        items: [first],
        total: 63,
        stats: { ...stats, pending: post.mock.calls.length ? 13 : 63 },
      },
    },
  }))
  renderList()
  fireEvent.click(
    await screen.findByRole('button', { name: 'Update statistics' })
  )
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent(/all conversations/)
  expect(post).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }))
  expect(
    await screen.findByText(
      /Scanned: 50 · Merged: 8 · Failed: 1 · Remaining: 13/
    )
  ).toBeVisible()
  expect(post).toHaveBeenCalledWith(
    '/api/conversation-traces/reconcile',
    {},
    expect.objectContaining({ skipAuthRefresh: true })
  )
  expect(await screen.findByText(/Statistics pending: 13/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Reconcile history' }))
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Cancel',
    })
  )
  expect(post).toHaveBeenCalledOnce()
})

it('keeps off-page selections through a failed ZIP export and lets the user clear them', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (_url, config) => ({
    data: {
      success: true,
      data: {
        items:
          (config?.params as { page: number } | undefined)?.page === 1
            ? [first]
            : [second],
        total: 51,
      },
    },
  }))
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValue(new Error('Failed to export conversation traces'))
  renderList()
  fireEvent.click(
    await screen.findByRole('checkbox', {
      name: 'Select conversation trace-first',
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }))
  await screen.findByText('second-user')
  expect(screen.getByRole('toolbar', { name: /1 selected/ })).toBeVisible()
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'Select conversation trace-second' })
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Export selected as ZIP' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/export',
      { ids: [first.id, second.id] },
      expect.anything()
    )
  )
  expect(screen.getByRole('toolbar', { name: /2 selected/ })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }))
  expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  expect(
    screen.getByRole('checkbox', { name: 'Select conversation trace-second' })
  ).not.toBeChecked()
})

it('retains the failed selection when cross-page deletion removes the last page', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { deleted: [second.id], failed: [first.id] },
    },
  })
  vi.spyOn(api, 'get').mockImplementation(async (_url, config) => ({
    data: {
      success: true,
      data: {
        items:
          (config?.params as { page: number } | undefined)?.page === 1
            ? [first]
            : [second],
        total: post.mock.calls.length ? 50 : 51,
      },
    },
  }))
  renderList()
  fireEvent.click(
    await screen.findByRole('checkbox', {
      name: 'Select conversation trace-first',
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }))
  fireEvent.click(
    await screen.findByRole('checkbox', {
      name: 'Select conversation trace-second',
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Delete selected' }))
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Delete conversations (2)?',
  })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  expect(
    await screen.findByRole('checkbox', {
      name: 'Select conversation trace-first',
    })
  ).toBeChecked()
  expect(post).toHaveBeenCalledWith(
    '/api/conversation-traces/delete',
    { ids: [first.id, second.id] },
    expect.anything()
  )
  expect(screen.getByRole('toolbar', { name: /1 selected/ })).toBeVisible()
})

it('prevents selecting more than 50 conversations across pages', async () => {
  const items = Array.from({ length: 50 }, (_, index) => ({
    ...fixture,
    id: `trace-${index}`,
  }))
  vi.spyOn(api, 'get').mockImplementation(async (_url, config) => ({
    data: {
      success: true,
      data: {
        items:
          (config?.params as { page: number } | undefined)?.page === 1
            ? items
            : [second],
        total: 51,
      },
    },
  }))
  renderList()
  await screen.findByText('1 / 2')
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'Select all conversations on this page',
    })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }))
  expect(
    await screen.findByRole('checkbox', {
      name: 'Select conversation trace-second',
    })
  ).toHaveAttribute('aria-disabled', 'true')
  expect(
    screen.getByRole('checkbox', {
      name: 'Select all conversations on this page',
    })
  ).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByRole('toolbar', { name: /50 selected/ })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }))
  expect(
    screen.getByRole('checkbox', { name: 'Select conversation trace-second' })
  ).not.toHaveAttribute('aria-disabled', 'true')
})

it('loads options when a dropdown opens and distinguishes an empty history from loading', async () => {
  const user = userEvent.setup()
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/filters') {
      await pending
      return {
        data: {
          success: true,
          data: { models: [], groups: [], protocols: [], users: [] },
        },
      }
    }
    return { data: { success: true, data: { items: [], total: 0 } } }
  })
  renderList()
  await screen.findByText('No conversation traces found')
  expect(get).toHaveBeenCalledOnce()
  const filters = screen.getByRole('form', { name: 'Filter conversations' })
  await user.click(within(filters).getByRole('button', { name: 'Protocol' }))
  expect(await screen.findByText('Loading...')).toBeVisible()
  finish()
  expect(await screen.findByText('No results found')).toBeVisible()
  expect(screen.queryByRole('option')).not.toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.getByRole('combobox', { name: 'Protocol' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
})

it('applies exact filters on the server from page one and clears the old selection', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/conversation-traces/filters') {
      return { data: { success: true, data: filterOptions } }
    }
    const params = config?.params as { model?: string; page: number }
    if (params.model) {
      return {
        data: {
          success: true,
          data: { items: [{ ...second, model: 'legacy-model' }], total: 1 },
        },
      }
    }
    const items = params.page === 1 ? [first] : [another]
    return { data: { success: true, data: { items, total: 51 } } }
  })
  renderList()

  await screen.findByText('first-user')
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  await screen.findByText('another-user')
  const checkbox = screen.getByRole('checkbox', {
    name: 'Select conversation trace-another',
  })
  checkbox.focus()
  await user.keyboard(' ')
  expect(checkbox).toBeChecked()
  expect(checkbox).toHaveFocus()
  const model = screen.getByRole('combobox', { name: 'Model' })
  await user.click(model)
  expect(
    await screen.findByRole('option', { name: 'legacy-model' })
  ).toBeVisible()
  expect(model).toHaveAttribute('aria-expanded', 'true')
  await user.keyboard('lega{ArrowDown}{Enter}')
  expect(model).toHaveValue('legacy-model')
  await user.click(screen.getByRole('combobox', { name: 'Group' }))
  await user.click(screen.getByRole('option', { name: 'research' }))
  const account = screen.getByRole('combobox', { name: 'User' })
  await user.click(account)
  expect(screen.getByRole('option', { name: '#7' })).toBeVisible()
  await user.keyboard('second')
  expect(screen.queryByRole('option', { name: '#7' })).not.toBeInTheDocument()
  expect(screen.getByRole('option', { name: /second-user.*42/ })).toBeVisible()
  await user.click(screen.getByRole('option', { name: /second-user.*23/ }))
  await user.click(screen.getByRole('combobox', { name: 'Protocol' }))
  await user.click(screen.getByRole('option', { name: 'openai-chat' }))
  await user.type(
    screen.getByRole('spinbutton', { name: 'Minimum turns' }),
    '2'
  )
  await user.type(
    screen.getByRole('spinbutton', { name: 'Maximum turns' }),
    '4'
  )
  await user.type(
    screen.getByRole('spinbutton', { name: 'Minimum tool calls' }),
    '1'
  )
  await user.type(
    screen.getByRole('spinbutton', { name: 'Maximum tool calls' }),
    '3'
  )
  expect(checkbox).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Apply filters' }))

  expect(await screen.findByText('second-user')).toBeVisible()
  expect(get).toHaveBeenLastCalledWith(
    '/api/conversation-traces/',
    expect.objectContaining({
      params: {
        page: 1,
        page_size: 50,
        model: 'legacy-model',
        group: 'research',
        user_id: '23',
        protocol: 'openai-chat',
        min_turns: '2',
        max_turns: '4',
        min_tool_calls: '1',
        max_tool_calls: '3',
      },
    })
  )
  expect(
    screen.getByRole('checkbox', { name: 'Select conversation trace-second' })
  ).not.toBeChecked()
  expect(
    screen.queryByRole('button', { name: 'Export selected as ZIP' })
  ).not.toBeInTheDocument()
})

it('clears one history filter without removing the others and resets the full query on Clear filters', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/filters') {
      return { data: { success: true, data: filterOptions } }
    }
    return { data: { success: true, data: { items: [first], total: 1 } } }
  })
  renderList()
  await screen.findByText('first-user')
  const account = screen.getByRole('combobox', { name: 'User' })
  const group = screen.getByRole('combobox', { name: 'Group' })
  await user.click(account)
  await user.keyboard('42')
  await user.click(
    await screen.findByRole('option', { name: /second-user.*42/ })
  )
  await user.click(group)
  await user.click(screen.getByRole('option', { name: 'research' }))
  await user.click(group)
  await user.click(screen.getByRole('option', { name: 'All' }))
  await user.click(screen.getByRole('button', { name: 'Apply filters' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/conversation-traces/',
      expect.objectContaining({
        params: { page: 1, page_size: 50, user_id: '42' },
      })
    )
  )
  await user.click(screen.getByRole('button', { name: 'Clear filters' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/conversation-traces/',
      expect.objectContaining({ params: { page: 1, page_size: 50 } })
    )
  )
  expect(account).toHaveValue('')
  expect(group).toHaveValue('')
})

it('falls back to validated manual filters if loading the history options fails', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/filters') {
      return { data: { success: false, message: 'Filters unavailable' } }
    }
    return { data: { success: true, data: { items: [], total: 0 } } }
  })
  renderList()
  await screen.findByText('No conversation traces found')
  await user.click(screen.getByRole('combobox', { name: 'User' }))
  const input = await screen.findByRole('textbox', { name: 'User ID' })
  fireEvent.change(input, { target: { value: '-9' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }))
  expect(await screen.findByText('Enter a valid user ID')).toBeVisible()
  expect(input).toHaveAttribute('aria-invalid', 'true')
  expect(get).toHaveBeenCalledTimes(2)
  fireEvent.change(input, { target: { value: '23' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Model' }), {
    target: { value: ' test-model ' },
  })
  await user.click(screen.getByRole('button', { name: 'Apply filters' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/conversation-traces/',
      expect.objectContaining({
        params: { page: 1, page_size: 50, user_id: '23', model: 'test-model' },
      })
    )
  )
})

it('sends minimum and maximum turn and tool call ranges to the server', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [first], total: 1 } },
  })
  renderList()
  await screen.findByText('first-user')
  await user.type(
    screen.getByRole('spinbutton', { name: 'Minimum turns' }),
    '3'
  )
  await user.type(
    screen.getByRole('spinbutton', { name: 'Maximum turns' }),
    '6'
  )
  await user.type(
    screen.getByRole('spinbutton', { name: 'Minimum tool calls' }),
    '2'
  )
  await user.type(
    screen.getByRole('spinbutton', { name: 'Maximum tool calls' }),
    '8'
  )
  await user.click(screen.getByRole('button', { name: 'Apply filters' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/conversation-traces/',
      expect.objectContaining({
        params: {
          page: 1,
          page_size: 50,
          min_turns: '3',
          max_turns: '6',
          min_tool_calls: '2',
          max_tool_calls: '8',
        },
      })
    )
  )
  expect(get).toHaveBeenCalledWith(
    '/api/conversation-traces/',
    expect.objectContaining({
      params: { page: 1, page_size: 50 },
    })
  )
})

it('rejects reversed turn and tool call ranges before querying', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [first], total: 1 } },
  })
  renderList()
  await screen.findByText('first-user')
  await user.type(
    screen.getByRole('spinbutton', { name: 'Minimum turns' }),
    '5'
  )
  await user.type(
    screen.getByRole('spinbutton', { name: 'Maximum turns' }),
    '2'
  )
  await user.click(screen.getByRole('button', { name: 'Apply filters' }))
  expect(await screen.findByText('Minimum cannot exceed maximum')).toBeVisible()
  expect(get).toHaveBeenCalledTimes(1)
})

it('downloads the server ZIP for only the selected conversations', async () => {
  const archive = new Blob(['test zip'], { type: 'application/zip' })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [first, second], total: 2 } },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: archive })
  const createObjectURL = vi.fn(() => 'blob:test-export')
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

  fireEvent.click(
    await screen.findByRole('checkbox', {
      name: 'Select conversation trace-second',
    })
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Export selected as ZIP' })
  )

  await waitFor(() => expect(click).toHaveBeenCalledOnce())
  expect(post).toHaveBeenCalledWith(
    '/api/conversation-traces/export',
    { ids: ['trace-second'] },
    expect.objectContaining({ responseType: 'blob', skipAuthRefresh: true })
  )
  expect(createObjectURL).toHaveBeenCalledWith(archive)
  expect(click.mock.contexts[0]).toHaveAttribute(
    'download',
    'conversation-traces.zip'
  )
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-export')
})

it('selects all matching conversations for export and deletion', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/conversation-traces/filters') {
      return { data: { success: true, data: filterOptions } }
    }
    return {
      data: {
        success: true,
        data: {
          items: [first, second],
          total: 120,
          stats,
          filtered_stats: stats,
        },
      },
    }
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url.endsWith('/export')) return { data: new Blob(['zip']) }
    return { data: { success: true, data: { deleted: [], failed: [] } } }
  })
  const createObjectURL = vi.fn(() => 'blob:all-export')
  const revokeObjectURL = vi.fn()
  class TestURL extends URL {
    static createObjectURL = createObjectURL
    static revokeObjectURL = revokeObjectURL
  }
  vi.stubGlobal('URL', TestURL)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
    () => undefined
  )
  renderList()
  await screen.findByText('first-user')
  await user.click(screen.getByRole('combobox', { name: 'Group' }))
  await user.click(await screen.findByRole('option', { name: 'research' }))
  await user.click(screen.getByRole('button', { name: 'Apply filters' }))
  await user.click(
    await screen.findByRole('button', {
      name: 'Select all 120 matching conversations',
    })
  )
  expect(
    screen.getByText('All 120 matching conversations are selected.')
  ).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Export selected as ZIP' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/export',
      { all: true, filters: { group: 'research' } },
      expect.objectContaining({ responseType: 'blob' })
    )
  )
  await user.click(screen.getByRole('button', { name: 'Delete selected' }))
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Delete conversations (120)?',
  })
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith(
      '/api/conversation-traces/delete',
      { all: true, filters: { group: 'research' } },
      expect.objectContaining({ skipAuthRefresh: true })
    )
  )
})

it('requires confirmation and keeps the failed part of a bulk deletion selected', async () => {
  const user = userEvent.setup()
  let items = [first, second]
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: { items, total: items.length } },
  }))
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    items = [second]
    return {
      data: {
        success: true,
        data: { deleted: [first.id], failed: [second.id] },
      },
    }
  })
  const onError = vi.spyOn(toast, 'error')
  renderList()

  await screen.findByText('first-user')
  await user.click(
    screen.getByRole('checkbox', {
      name: 'Select all conversations on this page',
    })
  )
  await user.click(screen.getByRole('button', { name: 'Delete selected' }))
  const confirm = await screen.findByRole('alertdialog')
  expect(post).not.toHaveBeenCalled()
  await user.click(within(confirm).getByRole('button', { name: 'Delete' }))

  await waitFor(() =>
    expect(screen.queryByText('first-user')).not.toBeInTheDocument()
  )
  expect(post).toHaveBeenCalledWith(
    '/api/conversation-traces/delete',
    { ids: [first.id, second.id] },
    expect.objectContaining({ skipAuthRefresh: true })
  )
  expect(
    screen.getByRole('checkbox', { name: 'Select conversation trace-second' })
  ).toBeChecked()
  expect(onError).toHaveBeenCalledWith('Conversations not deleted: 1')
})

it('previews all conversations and only submits a fresh token after confirmation', async () => {
  const user = userEvent.setup()
  let items = [first]
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: { items, total: items.length } },
  }))
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url.endsWith('/preview')) {
      return {
        data: {
          success: true,
          data: { token: 'one-preview', count: 51, size: 5000 },
        },
      }
    }
    items = []
    return {
      data: {
        success: true,
        data: { deleted: 49, skipped: 1, failed: 1, size: 4000 },
      },
    }
  })
  const warning = vi.spyOn(toast, 'warning')
  renderList()
  await screen.findByText('first-user')
  const button = screen.getByRole('button', { name: 'Clean up conversations' })
  await user.click(button)
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('51 conversations across all pages')
  expect(dialog).toHaveTextContent('ignoring filters')
  expect(post).toHaveBeenCalledWith(
    '/api/conversation-traces/cleanup/preview',
    {},
    expect.objectContaining({ skipAuthRefresh: true })
  )
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(post).toHaveBeenCalledTimes(1)
  await user.click(button)
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Delete',
    })
  )
  await screen.findByText('No conversation traces found')
  expect(post).toHaveBeenCalledTimes(3)
  expect(post).toHaveBeenLastCalledWith(
    '/api/conversation-traces/cleanup',
    { token: 'one-preview' },
    expect.objectContaining({
      skipAuthRefresh: true,
      singleUseAuthorization: true,
    })
  )
  expect(warning).toHaveBeenCalledWith(
    expect.stringContaining('Skipped: 1 · Failed: 1')
  )
})

it('does not present a delete action when no files qualify', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [], total: 0 } },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { count: 0, size: 0, token: '' } },
  })
  const info = vi.spyOn(toast, 'info')
  renderList()
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Clean up conversations' }))
  await waitFor(() =>
    expect(info).toHaveBeenCalledWith('No conversations available to clean up.')
  )
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(post).toHaveBeenCalledOnce()
})
