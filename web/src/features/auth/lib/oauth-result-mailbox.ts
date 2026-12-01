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

/**
 * Cross-tab handoff for OAuth results.
 *
 * `postMessage` needs a live `window.opener`, which mobile browsers and in-app
 * webviews drop as soon as the user leaves for the provider (app switch, tab
 * discard). The callback page then has no way to reach the page that started
 * the flow, so it parks the outcome here and the waiting page picks it up
 * through the `storage` event (or on mount, if it was reloaded in the
 * meantime). Only non-secret values are stored: the prebind ticket, the
 * provider, and a display message.
 */

export type OAuthMailboxIntent = 'bind' | 'verify' | 'register_prebind'

export interface OAuthMailboxEntry {
  intent: OAuthMailboxIntent
  provider: string
  state: string
  success: boolean
  data?: Record<string, unknown>
  message?: string
  createdAt: number
}

interface MailboxStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export const OAUTH_RESULT_MAILBOX_KEY = 'krisphyn:oauth:result'
/** Results older than this are treated as leftovers from an abandoned flow. */
export const OAUTH_RESULT_MAX_AGE_MS = 15 * 60 * 1000

function getMailboxStorage(): MailboxStorage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function isMailboxEntry(value: unknown): value is OAuthMailboxEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<OAuthMailboxEntry>
  return (
    typeof entry.intent === 'string' &&
    typeof entry.provider === 'string' &&
    typeof entry.state === 'string' &&
    typeof entry.success === 'boolean' &&
    typeof entry.createdAt === 'number'
  )
}

export function writeOAuthMailboxEntry(
  entry: Omit<OAuthMailboxEntry, 'createdAt'>,
  storage: MailboxStorage | null = getMailboxStorage()
): boolean {
  if (!storage) return false
  try {
    storage.setItem(
      OAUTH_RESULT_MAILBOX_KEY,
      JSON.stringify({ ...entry, createdAt: Date.now() })
    )
    return true
  } catch {
    return false
  }
}

/**
 * Read the pending entry without consuming it, so a page reload can still see
 * it after the originating tab already reacted to the `storage` event.
 */
export function readOAuthMailboxEntry(
  match: (entry: OAuthMailboxEntry) => boolean = () => true,
  storage: MailboxStorage | null = getMailboxStorage()
): OAuthMailboxEntry | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(OAUTH_RESULT_MAILBOX_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isMailboxEntry(parsed)) return null
    if (Date.now() - parsed.createdAt > OAUTH_RESULT_MAX_AGE_MS) return null
    return match(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function consumeOAuthMailboxEntry(
  match: (entry: OAuthMailboxEntry) => boolean = () => true,
  storage: MailboxStorage | null = getMailboxStorage()
): OAuthMailboxEntry | null {
  const entry = readOAuthMailboxEntry(match, storage)
  if (!entry || !storage) return entry
  try {
    storage.removeItem(OAUTH_RESULT_MAILBOX_KEY)
  } catch {
    // A leftover entry only expires; it cannot be replayed.
  }
  return entry
}

export function clearOAuthMailboxEntry(
  storage: MailboxStorage | null = getMailboxStorage()
): void {
  if (!storage) return
  try {
    storage.removeItem(OAUTH_RESULT_MAILBOX_KEY)
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

/**
 * Watch for entries written by the callback page in another tab. Returns an
 * unsubscribe function; safe to call in environments without `window`.
 */
export function watchOAuthMailbox(
  onEntry: (entry: OAuthMailboxEntry) => void,
  match: (entry: OAuthMailboxEntry) => boolean = () => true
): () => void {
  if (typeof window === 'undefined' || !window.addEventListener) {
    return () => undefined
  }
  const listener = (event: Event) => {
    const storageEvent = event as StorageEvent
    if (storageEvent.key && storageEvent.key !== OAUTH_RESULT_MAILBOX_KEY) {
      return
    }
    const entry = readOAuthMailboxEntry(match)
    if (entry) onEntry(entry)
  }
  window.addEventListener('storage', listener)
  return () => window.removeEventListener('storage', listener)
}
