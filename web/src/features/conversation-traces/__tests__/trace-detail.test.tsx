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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import * as auth from '@/lib/auth-session'

import { TraceDetail } from '../components/TraceDetail'
import { TraceList } from '../components/TraceList'

const encoder = new TextEncoder()
const start = { type: 'start', total: 1, protocol: 'openai-chat', version: 2 }
const cover =
  '{\n  "version": 2,\n  "protocol": "openai-chat",\n  "events": [\n'
const request =
  '    {"messages":[{"role":"user","content":"Projected prompt 中文 🌍"}]}\n'
const trailer = '  ]\n}'
const records = [
  start,
  { type: 'chunk', index: 0, text: cover },
  { type: 'chunk', index: 1, text: request },
  { type: 'chunk', index: 0, text: trailer },
  { type: 'end' },
]
let client: QueryClient

function ndjsonResponse(
  lines: unknown[],
  splitInsideUnicode = false,
  trailingNewline = true
): Response {
  const bytes = encoder.encode(
    lines.map((line) => JSON.stringify(line)).join('\n') +
      (trailingNewline ? '\n' : '')
  )
  const split = splitInsideUnicode ? bytes.indexOf(0xe4) + 1 : 17
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, split))
        controller.enqueue(bytes.slice(split))
        controller.close()
      },
    }),
    { status: 200 }
  )
}

function openStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const cancel = vi.fn()
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(value) {
        controller = value
      },
      cancel,
    })
  )
  return {
    response,
    cancel,
    send(value: unknown) {
      controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`))
    },
    fail() {
      controller.error(new TypeError('Network disconnected'))
    },
  }
}

function detailElement(
  id: string,
  onClose: () => void,
  onDownload: (id: string) => void
) {
  return (
    <TraceDetail
      id={id}
      onClose={onClose}
      onDownload={onDownload}
      downloadPending={false}
    />
  )
}

function renderDetail(id = 'trace-a') {
  const onClose = vi.fn()
  const onDownload = vi.fn()
  return {
    ...render(detailElement(id, onClose, onDownload)),
    onClose,
    onDownload,
  }
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(auth, 'getFreshAuthHeaders').mockResolvedValue({
    Authorization: 'Bearer fresh',
  })
})

afterEach(() => {
  client.clear()
  vi.unstubAllGlobals()
})

async function viewJson() {
  await userEvent
    .setup()
    .click(await screen.findByRole('tab', { name: 'JSON' }))
}

describe('TraceDetail streaming', () => {
  it('preserves server formatting and Unicode split across NDJSON buffers without waiting for a full JSON parse', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ndjsonResponse(records, true))
    vi.stubGlobal('fetch', fetchMock)
    const detail = renderDetail('trace/a?credential=secret')

    await viewJson()
    const region = await screen.findByRole('region', {
      name: 'Conversation JSON fragment',
    })
    await screen.findByText('Conversation loaded')
    expect(region.textContent).toBe(cover + request + trailer)
    expect(screen.getByText('Requests received 1 of 1')).toBeVisible()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/conversation-traces/trace%2Fa%3Fcredential%3Dsecret?view=stream',
      expect.objectContaining({
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        headers: expect.objectContaining({ Authorization: 'Bearer fresh' }),
        signal: expect.any(AbortSignal),
      })
    )
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Download JSON' }))
    expect(detail.onDownload).toHaveBeenCalledWith('trace/a?credential=secret')
  })

  it('shows partial text while the stream stays open and disables download until the end marker', async () => {
    const stream = openStream()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream.response))
    renderDetail()
    await screen.findByText('Loading conversation stream...')
    act(() => {
      stream.send(start)
      stream.send({ type: 'chunk', index: 0, text: cover })
      stream.send({ type: 'chunk', index: 1, text: request })
    })

    await viewJson()
    await waitFor(() =>
      expect(screen.getByRole('region').textContent).toBe(cover + request)
    )
    expect(screen.getByText('Receiving conversation...')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Download JSON' })).toBeDisabled()
    act(() => {
      stream.send({ type: 'chunk', index: 0, text: trailer })
      stream.send({ type: 'end' })
    })
    await screen.findByText('Conversation loaded')
    expect(screen.getByRole('button', { name: 'Download JSON' })).toBeEnabled()
    expect(stream.cancel).toHaveBeenCalledOnce()
  })

  it('retries a stream that ended without an end marker and clears the old content', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ndjsonResponse(records.slice(0, -1)))
      .mockResolvedValueOnce(
        ndjsonResponse(
          [
            { ...start, total: 0 },
            { type: 'chunk', index: 0, text: '{"events":[]}' },
            { type: 'end' },
          ],
          false,
          false
        )
      )
    vi.stubGlobal('fetch', fetchMock)
    renderDetail()

    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Retry' }))
    await screen.findByText('Conversation loaded')
    await viewJson()
    expect(screen.getByRole('region').textContent).toBe('{"events":[]}')
    expect(screen.getByRole('button', { name: 'Download JSON' })).toBeEnabled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    {
      name: 'HTTP failure',
      response: () =>
        new Response(
          '{"success":false,"message":"Conversation trace not found"}',
          { status: 404 }
        ),
    },
    {
      name: 'stream error',
      response: () =>
        ndjsonResponse([
          start,
          { type: 'error', message: 'Failed to read trace' },
        ]),
    },
    { name: 'invalid NDJSON', response: () => new Response('{broken}\n') },
    {
      name: 'invalid start',
      response: () =>
        ndjsonResponse([{ ...start, total: -1 }, { type: 'end' }]),
    },
    {
      name: 'missing start',
      response: () => ndjsonResponse([{ type: 'end' }]),
    },
    {
      name: 'missing request',
      response: () =>
        ndjsonResponse([
          start,
          { type: 'chunk', index: 0, text: cover },
          { type: 'end' },
        ]),
    },
    {
      name: 'out-of-order request',
      response: () =>
        ndjsonResponse([
          { ...start, total: 2 },
          { type: 'chunk', index: 2, text: request },
          { type: 'end' },
        ]),
    },
  ])(
    'keeps $name out of the success state and offers retry',
    async ({ response }) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response()))
      renderDetail()
      expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible()
      expect(
        screen.getByRole('button', { name: 'Download JSON' })
      ).toBeDisabled()
      expect(screen.queryByText('Conversation loaded')).not.toBeInTheDocument()
    }
  )

  it('treats a failed read after partial data as an error and cancels the reader', async () => {
    const stream = openStream()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream.response))
    renderDetail()
    act(() => stream.send(start))
    await screen.findByText('Receiving conversation...')
    act(() => stream.fail())
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Download JSON' })).toBeDisabled()
  })

  it('aborts and cancels the active reader when the dialog closes on Escape', async () => {
    const stream = openStream()
    const fetchMock = vi.fn().mockResolvedValue(stream.response)
    vi.stubGlobal('fetch', fetchMock)
    const detail = renderDetail()
    await screen.findByText('Loading conversation stream...')
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())

    await userEvent.setup().keyboard('{Escape}')
    expect(detail.onClose).toHaveBeenCalledOnce()
    const signal = fetchMock.mock.calls[0]?.[1]?.signal as AbortSignal
    expect(signal.aborted).toBe(true)
    await waitFor(() => expect(stream.cancel).toHaveBeenCalledOnce())
    expect(screen.queryByText('Conversation loaded')).not.toBeInTheDocument()
  })

  it('does not fetch after the dialog closes while fresh authentication headers are pending', async () => {
    let resolveHeaders!: (headers: Record<string, string>) => void
    vi.mocked(auth.getFreshAuthHeaders).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveHeaders = resolve
      })
    )
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const detail = renderDetail()
    await screen.findByText('Loading conversation stream...')
    await userEvent.setup().keyboard('{Escape}')
    expect(detail.onClose).toHaveBeenCalledOnce()
    await act(async () => resolveHeaders({ Authorization: 'Bearer stale' }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('aborts the old stream when switching conversations and does not show the old content', async () => {
    const old = openStream()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(old.response)
      .mockResolvedValueOnce(ndjsonResponse(records))
    vi.stubGlobal('fetch', fetchMock)
    const detail = renderDetail()
    act(() => {
      old.send(start)
      old.send({ type: 'chunk', index: 0, text: 'old conversation' })
    })
    await viewJson()
    await waitFor(() =>
      expect(screen.getByRole('region').textContent).toBe('old conversation')
    )

    detail.rerender(detailElement('trace-b', detail.onClose, detail.onDownload))
    await screen.findByText('Conversation loaded')
    await viewJson()
    expect(screen.getByRole('region').textContent).toBe(
      cover + request + trailer
    )
    expect(screen.queryByText('old conversation')).not.toBeInTheDocument()
    const signal = fetchMock.mock.calls[0]?.[1]?.signal as AbortSignal
    expect(signal.aborted).toBe(true)
    expect(old.cancel).toHaveBeenCalledOnce()
  })

  it('renders bounded soft-wrapped fragments and supports keyboard jumps, navigation and copying only the current fragment', async () => {
    const longText = 'a'.repeat(200_000)
    const user = userEvent.setup()
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue()
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          ndjsonResponse([
            { ...start, total: 2 },
            { type: 'chunk', index: 0, text: longText },
            { type: 'chunk', index: 1, text: 'request-one' },
            { type: 'chunk', index: 2, text: 'request-two' },
            { type: 'end' },
          ])
        )
    )
    renderDetail()
    await screen.findByText('Conversation loaded')
    await viewJson()
    const region = screen.getByRole('region', {
      name: 'Conversation JSON fragment',
    })
    expect(region.textContent?.length).toBeLessThanOrEqual(16_384)
    expect(region).toHaveClass(
      'overflow-auto',
      'whitespace-pre-wrap',
      '[overflow-wrap:anywhere]'
    )
    expect(screen.getByRole('dialog')).toHaveClass(
      'overflow-hidden',
      'sm:max-w-[min(96vw,1440px)]'
    )
    expect(
      screen.getByRole('button', { name: 'Previous fragment' })
    ).toBeDisabled()

    const input = screen.getByRole('textbox', { name: 'Go to request' })
    await user.type(input, '2{Enter}')
    expect(screen.getByRole('region')).toHaveTextContent('request-two')
    expect(screen.getByRole('button', { name: 'Next fragment' })).toBeDisabled()
    await user.click(
      screen.getByRole('button', { name: 'Copy current fragment' })
    )
    expect(writeText).toHaveBeenCalledWith(
      screen.getByRole('region').textContent
    )
    expect(writeText.mock.calls[0]?.[0]?.length).toBeLessThanOrEqual(16_384)

    await user.type(
      screen.getByRole('textbox', { name: 'Go to fragment' }),
      '1{Enter}'
    )
    expect(screen.getByRole('region').textContent).toBe('a'.repeat(16_384))
    await user.click(screen.getByRole('button', { name: 'Next fragment' }))
    expect(screen.getByText('Fragment 2 of 13')).toBeVisible()
    fireEvent.change(input, { target: { value: '999' } })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Go to request' })).toBeDisabled()
  })

  it('preserves surrogate pairs and joins repeated chunks for the same request', async () => {
    const text = `${'a'.repeat(16_383)}🌍tail`
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          ndjsonResponse([
            start,
            { type: 'chunk', index: 0, text: '' },
            { type: 'chunk', index: 1, text },
            { type: 'chunk', index: 1, text: ' repeated' },
            { type: 'chunk', index: 0, text: ' end' },
            { type: 'end' },
          ])
        )
    )
    renderDetail()
    await screen.findByText('Conversation loaded')
    await viewJson()
    expect(screen.getByRole('region').textContent).toBe('a'.repeat(16_383))
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Next fragment' }))
    expect(screen.getByRole('region').textContent).toBe('🌍tail repeated end')
  })

  it('shows the system prompt and tool results as safe collapsible text by default', async () => {
    const user = userEvent.setup()
    const event = {
      request: { instructions: 'Do not invent answers', input: 'Ask' },
      response: {
        output: [
          {
            type: 'function_call',
            name: 'find',
            call_id: 'c1',
            arguments: '{}',
          },
          {
            type: 'function_call_output',
            call_id: 'c1',
            output: `<img src="https://untrusted.example/a">${'x'.repeat(
              2600
            )}tail-value`,
          },
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Answer' }],
          },
        ],
      },
    }
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          ndjsonResponse([
            start,
            { type: 'chunk', index: 1, text: JSON.stringify(event) },
            { type: 'end' },
          ])
        )
    )
    renderDetail()
    const history = await screen.findByRole('region', {
      name: 'Conversation history',
    })
    expect(
      await within(history).findByText('Do not invent answers')
    ).toBeVisible()
    for (const label of [
      'System prompt',
      'User',
      'Ask',
      'Tool call',
      'find',
      'Tool result',
      'Assistant',
      'Answer',
    ]) {
      expect(within(history).getByText(label)).toBeVisible()
    }
    expect(history.querySelector('img')).toBeNull()
    expect(history.querySelector('img')).toBeNull()
    expect(history).not.toHaveTextContent('tail-value', {
      normalizeWhitespace: false,
    })
    await user.click(within(history).getByRole('button', { name: 'Expand' }))
    expect(history).toHaveTextContent('tail-value')
    expect(
      within(history).getByRole('button', { name: 'Collapse' })
    ).toHaveAttribute('aria-expanded', 'true')
  })

  it('opens projected conversation content from the list and closes on Escape', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          items: [
            {
              id: 'trace-first',
              user_id: 23,
              username: 'first-user',
              group: 'research',
              protocol: 'openai-chat',
              model: 'test-model',
              updated_at: '2026-12-24T10:00:00Z',
              events: 1,
              messages: 2,
              size: 100,
            },
          ],
          total: 1,
        },
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ndjsonResponse(records)))
    render(
      <QueryClientProvider client={client}>
        <TraceList />
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'View' }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Conversation history',
    })
    expect(
      await within(dialog).findByText('Projected prompt 中文 🌍')
    ).toBeVisible()
    expect(within(dialog).getByRole('tab', { name: 'Chat' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await user.click(within(dialog).getByRole('tab', { name: 'JSON' }))
    expect(
      within(dialog).getByRole('region', { name: 'Conversation JSON fragment' })
    ).toHaveTextContent('Projected prompt')
    expect(dialog).not.toHaveTextContent('first-user')
    expect(
      within(dialog).getByRole('button', { name: 'Download JSON' })
    ).toBeEnabled()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
  })
})
