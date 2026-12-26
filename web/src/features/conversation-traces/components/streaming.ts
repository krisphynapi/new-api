import { getFreshAuthHeaders } from '@/lib/api'
import { createServerError } from '@/lib/server-error-message'

export type TraceStreamStart = {
  type: 'start'
  total: number
  protocol: string
  version: number
}

type TraceStreamChunk = { type: 'chunk'; index: number; text: string }
type TraceStreamRecord = TraceStreamStart | TraceStreamChunk | { type: 'end' }

export const TRACE_FRAGMENT_SIZE = 16 * 1024

function parseRecord(line: string): TraceStreamRecord {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    throw createServerError(null, 'The conversation stream is invalid.')
  }
  if (!value || typeof value !== 'object') {
    throw createServerError(null, 'The conversation stream is invalid.')
  }
  const record = value as Record<string, unknown>
  if (record.success === false || record.type === 'error') {
    throw createServerError(record, 'Failed to load conversation trace')
  }
  if (
    record.type === 'start' &&
    typeof record.total === 'number' &&
    Number.isSafeInteger(record.total) &&
    record.total >= 0 &&
    typeof record.protocol === 'string' &&
    typeof record.version === 'number' &&
    Number.isSafeInteger(record.version) &&
    record.version > 0
  ) {
    return record as TraceStreamStart
  }
  if (
    record.type === 'chunk' &&
    typeof record.index === 'number' &&
    Number.isSafeInteger(record.index) &&
    record.index >= 0 &&
    typeof record.text === 'string'
  ) {
    return record as TraceStreamChunk
  }
  if (record.type === 'end') return { type: 'end' }
  throw createServerError(null, 'The conversation stream is invalid.')
}

/** Decode only the NDJSON envelope. The text is already formatted and redacted. */
export async function streamConversationTrace(
  id: string,
  options: {
    signal: AbortSignal
    onStart: (start: TraceStreamStart) => void
    onChunk: (chunk: TraceStreamChunk) => void
  }
): Promise<void> {
  const headers = await getFreshAuthHeaders()
  options.signal.throwIfAborted()
  const response = await fetch(
    `/api/conversation-traces/${encodeURIComponent(id)}?view=stream`,
    {
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { ...headers, Accept: 'application/x-ndjson' },
      signal: options.signal,
    }
  )
  if (!response.ok || !response.body) {
    const body: unknown = await response.json().catch(() => null)
    throw createServerError(
      body ?? { status: response.status },
      'Failed to load conversation trace'
    )
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const cancel = () => void reader.cancel().catch(() => undefined)
  options.signal.addEventListener('abort', cancel, { once: true })
  let buffer = ''
  let start: TraceStreamStart | null = null
  let lastRequest = 0
  let trailer = false
  try {
    for (;;) {
      options.signal.throwIfAborted()
      const result = await reader.read()
      options.signal.throwIfAborted()
      buffer += result.done
        ? decoder.decode()
        : decoder.decode(result.value, { stream: true })
      let offset = 0
      for (;;) {
        const newline = buffer.indexOf('\n', offset)
        if (newline === -1 && !result.done) break
        const end = newline === -1 ? buffer.length : newline
        const line = buffer.slice(offset, end)
        offset = end + 1
        if (line.trim()) {
          options.signal.throwIfAborted()
          const record = parseRecord(line)
          if (record.type === 'start') {
            if (start) {
              throw createServerError(
                null,
                'The conversation stream is invalid.'
              )
            }
            start = record
            options.onStart(record)
          } else if (!start) {
            throw createServerError(null, 'The conversation stream is invalid.')
          } else if (record.type === 'chunk') {
            // Multiple chunks may belong to one request. Zero wraps the document.
            if (
              record.index > start.total ||
              (record.index > 0 &&
                (trailer ||
                  record.index < lastRequest ||
                  record.index > lastRequest + 1))
            ) {
              throw createServerError(
                null,
                'The conversation stream is invalid.'
              )
            }
            if (record.index === 0 && lastRequest > 0) trailer = true
            lastRequest = Math.max(lastRequest, record.index)
            options.onChunk(record)
          } else {
            if (lastRequest !== start.total) {
              throw createServerError(
                null,
                'The conversation stream did not finish.'
              )
            }
            return
          }
        }
        if (newline === -1) break
      }
      buffer = buffer.slice(offset)
      if (result.done) {
        throw createServerError(null, 'The conversation stream did not finish.')
      }
    }
  } finally {
    options.signal.removeEventListener('abort', cancel)
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

/** Keep append work bounded and retain only a fragment in the rendered DOM. */
export class TraceTextFragments {
  readonly fragments: string[] = []
  readonly requests = new Map<number, number>()
  characters = 0

  append(text: string, request: number): void {
    let offset = 0
    do {
      let index = Math.max(0, this.fragments.length - 1)
      let current = this.fragments[index] ?? ''
      const first = text.charCodeAt(offset)
      const second = text.charCodeAt(offset + 1)
      const startsWithPair =
        first >= 0xd800 &&
        first <= 0xdbff &&
        second >= 0xdc00 &&
        second <= 0xdfff
      if (
        current.length === TRACE_FRAGMENT_SIZE ||
        (current.length === TRACE_FRAGMENT_SIZE - 1 && startsWithPair)
      ) {
        index += 1
        current = ''
      }
      if (request > 0 && !this.requests.has(request)) {
        this.requests.set(request, index)
      }
      let length = Math.min(
        TRACE_FRAGMENT_SIZE - current.length,
        text.length - offset
      )
      const last = text.charCodeAt(offset + length - 1)
      const next = text.charCodeAt(offset + length)
      if (
        last >= 0xd800 &&
        last <= 0xdbff &&
        next >= 0xdc00 &&
        next <= 0xdfff
      ) {
        length -= 1
      }
      if (length > 0) {
        this.fragments[index] = current + text.slice(offset, offset + length)
      }
      this.characters += length
      offset += length
    } while (offset < text.length)
  }
}
