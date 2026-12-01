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
import { AuthOperationError } from '@/lib/secure-verification'

import {
  OAUTH_POPUP_RESULT_MESSAGE,
  type OAuthPopupResultMessage,
} from '../constants'
import {
  clearOAuthPopupIntent,
  getOAuthSessionStorage,
  markOAuthPopup,
} from './oauth-callback-mode'
import {
  consumeOAuthMailboxEntry,
  readOAuthMailboxEntry,
  watchOAuthMailbox,
  type OAuthMailboxEntry,
} from './oauth-result-mailbox'
import { watchOAuthPopupClosed } from './oauth-bind-window'

export interface OAuthPrebindRequest {
  provider: string
  state: string
  url: string
  signal?: AbortSignal
  timeoutMs?: number
}

export interface OAuthPrebindResult {
  ticket: string
  provider: string
  username?: string
}

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000
const MAILBOX_POLL_MS = 1000

type OAuthPrebindOutcome =
  | { ok: true; result: OAuthPrebindResult }
  | { ok: false; message: string }

/** 把票据字段整理成结果；失败结果带上服务端原因，供调用方直接提示。 */
function readOutcome(
  provider: string,
  success: boolean,
  data?: Record<string, unknown>,
  message?: string
): OAuthPrebindOutcome | null {
  if (!success) {
    return { ok: false, message: message || 'OAuth failed' }
  }
  const ticket = data?.register_ticket
  if (typeof ticket !== 'string' || !ticket) return null
  const username = data?.username
  return {
    ok: true,
    result: {
      ticket,
      provider,
      username: typeof username === 'string' ? username : undefined,
    },
  }
}

function readMailboxOutcome(entry: OAuthMailboxEntry | null): OAuthPrebindOutcome | null {
  if (!entry || entry.intent !== 'register_prebind') return null
  return readOutcome(entry.provider, entry.success, entry.data, entry.message)
}

function readMessageOutcome(
  data: unknown,
  provider: string,
  state: string
): OAuthPrebindOutcome | null {
  if (!data || typeof data !== 'object') return null
  const message = data as Partial<OAuthPopupResultMessage>
  if (
    message.type !== OAUTH_POPUP_RESULT_MESSAGE ||
    message.intent !== 'register_prebind' ||
    message.provider !== provider ||
    message.state !== state ||
    typeof message.success !== 'boolean'
  ) {
    return null
  }
  return readOutcome(provider, message.success, message.data, message.message)
}

/**
 * 注册前的第三方授权（预绑定）。
 *
 * 兑换在回调页完成，票据通过 postMessage 或跨标签页信箱回传：
 * 移动端/内置浏览器会在跳转授权时丢失 `window.opener`，只靠 postMessage
 * 会让父窗口一直等到超时，同时把 state 白白消耗掉。
 */
export function runOAuthPrebind(
  request: OAuthPrebindRequest
): Promise<OAuthPrebindResult> {
  const { provider, state, url } = request
  if (request.signal?.aborted) {
    return Promise.reject(request.signal.reason)
  }

  const popup = window.open('', '_blank')
  if (!popup) {
    return Promise.reject(
      new AuthOperationError(
        'OAuth pop-up was blocked. Allow pop-ups for this site and try again.',
        'AUTH_POPUP_BLOCKED'
      )
    )
  }

  const matchesState = (entry: OAuthMailboxEntry) =>
    entry.intent === 'register_prebind' &&
    entry.provider === provider &&
    entry.state === state

  return new Promise<OAuthPrebindResult>((resolve, reject) => {
    let settled = false
    let pollTimer: ReturnType<typeof setInterval> | undefined = undefined
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined = undefined
    let stopWatchingMailbox: () => void = () => undefined
    let stopWatchingClose: () => void = () => undefined

    const cleanup = () => {
      window.removeEventListener('message', onMessage)
      request.signal?.removeEventListener('abort', onAbort)
      stopWatchingMailbox()
      stopWatchingClose()
      if (pollTimer !== undefined) clearInterval(pollTimer)
      if (deadlineTimer !== undefined) clearTimeout(deadlineTimer)
      if (!popup.closed) popup.close()
    }
    const succeed = (result: OAuthPrebindResult) => {
      if (settled) return
      settled = true
      consumeOAuthMailboxEntry(matchesState)
      cleanup()
      resolve(result)
    }
    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      reject(AuthOperationError.from(error))
    }
    const applyOutcome = (outcome: OAuthPrebindOutcome | null) => {
      if (!outcome) return false
      if (outcome.ok) {
        succeed(outcome.result)
      } else {
        fail(new AuthOperationError(outcome.message, 'AUTH_PROVIDER_ERROR'))
      }
      return true
    }
    const settleFromMailbox = () =>
      applyOutcome(readMailboxOutcome(readOAuthMailboxEntry(matchesState)))
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin) return
      applyOutcome(readMessageOutcome(event.data, provider, state))
    }
    const onAbort = () => fail(request.signal?.reason)

    window.addEventListener('message', onMessage)
    request.signal?.addEventListener('abort', onAbort, { once: true })
    stopWatchingMailbox = watchOAuthMailbox(
      (entry) => applyOutcome(readMailboxOutcome(entry)),
      matchesState
    )
    // `storage` events are reliable in practice but not guaranteed on every
    // mobile webview; polling keeps the fallback deterministic.
    pollTimer = setInterval(settleFromMailbox, MAILBOX_POLL_MS)
    deadlineTimer = setTimeout(() => {
      if (settleFromMailbox()) return
      fail(
        new AuthOperationError(
          'OAuth authorization timed out. Please try again.',
          'AUTH_TIMEOUT'
        )
      )
    }, request.timeoutMs ?? DEFAULT_TIMEOUT_MS)

    if (
      !markOAuthPopup(
        getOAuthSessionStorage(popup),
        provider,
        state,
        'register_prebind'
      )
    ) {
      fail(
        new AuthOperationError(
          'OAuth popup storage is unavailable.',
          'AUTH_POPUP_STORAGE_UNAVAILABLE'
        )
      )
      return
    }
    stopWatchingClose = watchOAuthPopupClosed(popup, () => {
      // Closing the popup may happen right after the callback page wrote the
      // ticket, so give the mailbox one last look before failing.
      if (settleFromMailbox()) return
      clearOAuthPopupIntent(getOAuthSessionStorage(window), provider)
      fail(
        new AuthOperationError(
          'OAuth authorization was cancelled.',
          'AUTH_CANCELLED'
        )
      )
    })
    popup.location.replace(url)
  })
}
