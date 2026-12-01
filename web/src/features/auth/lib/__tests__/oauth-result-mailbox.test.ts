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
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import {
  OAUTH_RESULT_MAILBOX_KEY,
  OAUTH_RESULT_MAX_AGE_MS,
  clearOAuthMailboxEntry,
  consumeOAuthMailboxEntry,
  readOAuthMailboxEntry,
  watchOAuthMailbox,
  writeOAuthMailboxEntry,
} from '../oauth-result-mailbox'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

const prebindEntry = {
  intent: 'register_prebind' as const,
  provider: 'github',
  state: 'flow-state',
  success: true,
  data: { register_ticket: 'ticket-1', username: 'octocat' },
}

beforeEach(() => {
  clearOAuthMailboxEntry()
})

afterEach(() => {
  clearOAuthMailboxEntry()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('OAuth result mailbox', () => {
  test('a written entry is readable and carries a creation timestamp', () => {
    const storage = memoryStorage()
    expect(writeOAuthMailboxEntry(prebindEntry, storage)).toBe(true)

    const entry = readOAuthMailboxEntry(() => true, storage)
    expect(entry?.data?.register_ticket).toBe('ticket-1')
    expect(typeof entry?.createdAt).toBe('number')
  })

  test('a non-matching entry is ignored but left in place', () => {
    const storage = memoryStorage()
    writeOAuthMailboxEntry(prebindEntry, storage)

    expect(
      readOAuthMailboxEntry((entry) => entry.state === 'other-state', storage)
    ).toBe(null)
    expect(readOAuthMailboxEntry(() => true, storage)?.state).toBe('flow-state')
  })

  test('consuming removes the entry so it cannot be replayed', () => {
    const storage = memoryStorage()
    writeOAuthMailboxEntry(prebindEntry, storage)

    expect(consumeOAuthMailboxEntry(() => true, storage)?.state).toBe(
      'flow-state'
    )
    expect(readOAuthMailboxEntry(() => true, storage)).toBe(null)
  })

  test('stale entries from an abandoned flow are not returned', () => {
    const storage = memoryStorage()
    const writtenAt = Date.now()
    writeOAuthMailboxEntry(prebindEntry, storage)
    vi.spyOn(Date, 'now').mockReturnValue(
      writtenAt + OAUTH_RESULT_MAX_AGE_MS + 1
    )

    expect(readOAuthMailboxEntry(() => true, storage)).toBe(null)
  })

  test('corrupted storage content degrades to null instead of throwing', () => {
    const storage = memoryStorage()
    storage.setItem(OAUTH_RESULT_MAILBOX_KEY, '{broken')

    expect(readOAuthMailboxEntry(() => true, storage)).toBe(null)
    expect(
      writeOAuthMailboxEntry(prebindEntry, {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota')
        },
        removeItem: () => undefined,
      })
    ).toBe(false)
  })

  test('watching reacts to storage events for the mailbox key only', () => {
    const onEntry = vi.fn()
    const stop = watchOAuthMailbox(onEntry, (entry) => entry.success)

    writeOAuthMailboxEntry(prebindEntry)
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }))
    expect(onEntry).not.toHaveBeenCalled()

    window.dispatchEvent(
      new StorageEvent('storage', { key: OAUTH_RESULT_MAILBOX_KEY })
    )
    expect(onEntry).toHaveBeenCalledTimes(1)

    stop()
    window.dispatchEvent(
      new StorageEvent('storage', { key: OAUTH_RESULT_MAILBOX_KEY })
    )
    expect(onEntry).toHaveBeenCalledTimes(1)
  })
})
