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
import { afterEach, expect, it, vi } from 'vitest'

import { AuthOperationError } from '@/lib/secure-verification'

import { OAUTH_POPUP_RESULT_MESSAGE } from '../../constants'
import { runOAuthPrebind } from '../oauth-prebind'
import {
  clearOAuthMailboxEntry,
  writeOAuthMailboxEntry,
} from '../oauth-result-mailbox'

function popupWindow() {
  const storage = new Map<string, string>()
  const popup = {
    closed: false,
    location: { replace: vi.fn() },
    sessionStorage: {
      setItem: (key: string, value: string) => storage.set(key, value),
      getItem: (key: string) => storage.get(key) ?? null,
    },
    close: vi.fn(() => {
      popup.closed = true
    }),
    postMessage: vi.fn(),
  }
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
  return popup
}

const request = {
  provider: 'github',
  state: 'prebind-state',
  url: 'https://github.com/login/oauth/authorize',
}

afterEach(() => {
  clearOAuthMailboxEntry()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('resolves the ticket posted by the callback page', async () => {
  const popup = popupWindow()
  const pending = runOAuthPrebind(request)

  const event = new MessageEvent('message', {
    origin: window.location.origin,
    data: {
      type: OAUTH_POPUP_RESULT_MESSAGE,
      intent: 'register_prebind',
      provider: 'github',
      state: 'prebind-state',
      success: true,
      data: { register_ticket: 'ticket-from-popup', username: 'octocat' },
    },
  })
  Object.defineProperty(event, 'source', { value: popup })
  window.dispatchEvent(event)

  await expect(pending).resolves.toEqual({
    ticket: 'ticket-from-popup',
    provider: 'github',
    username: 'octocat',
  })
  expect(popup.closed).toBe(true)
})

it('resolves from the cross-tab mailbox when the popup lost its opener', async () => {
  // 移动端换 App 后 opener 消失，回调页只能把票据留在信箱里；
  // 这里没有任何 postMessage，父页仍必须拿到票据而不是等到超时。
  const popup = popupWindow()
  const pending = runOAuthPrebind(request)

  writeOAuthMailboxEntry({
    intent: 'register_prebind',
    provider: 'github',
    state: 'prebind-state',
    success: true,
    data: { register_ticket: 'ticket-from-mailbox' },
  })
  window.dispatchEvent(
    new StorageEvent('storage', { key: 'krisphyn:oauth:result' })
  )

  await expect(pending).resolves.toEqual({
    ticket: 'ticket-from-mailbox',
    provider: 'github',
    username: undefined,
  })
  expect(popup.closed).toBe(true)
})

it('ignores mailbox results that belong to another state', async () => {
  popupWindow()
  const pending = runOAuthPrebind(request)

  writeOAuthMailboxEntry({
    intent: 'register_prebind',
    provider: 'github',
    state: 'other-state',
    success: true,
    data: { register_ticket: 'wrong-ticket' },
  })
  window.dispatchEvent(
    new StorageEvent('storage', { key: 'krisphyn:oauth:result' })
  )

  const settled = await Promise.race([
    pending.then(() => 'resolved'),
    new Promise((resolve) => setTimeout(() => resolve('pending'), 30)),
  ])
  expect(settled).toBe('pending')
})

it('reports a blocked pop-up instead of waiting forever', async () => {
  vi.spyOn(window, 'open').mockReturnValue(null)

  await expect(runOAuthPrebind(request)).rejects.toMatchObject({
    code: 'AUTH_POPUP_BLOCKED',
  })
  await expect(runOAuthPrebind(request)).rejects.toBeInstanceOf(
    AuthOperationError
  )
})

it('surfaces the provider failure posted by the callback page', async () => {
  const popup = popupWindow()
  const pending = runOAuthPrebind(request)

  const event = new MessageEvent('message', {
    origin: window.location.origin,
    data: {
      type: OAUTH_POPUP_RESULT_MESSAGE,
      intent: 'register_prebind',
      provider: 'github',
      state: 'prebind-state',
      success: false,
      message: 'GitHub token exchange failed',
    },
  })
  Object.defineProperty(event, 'source', { value: popup })
  window.dispatchEvent(event)

  await expect(pending).rejects.toMatchObject({
    code: 'AUTH_PROVIDER_ERROR',
    message: 'GitHub token exchange failed',
  })
  expect(popup.closed).toBe(true)
})

it('surfaces a failure left in the mailbox by the callback page', async () => {
  popupWindow()
  const pending = runOAuthPrebind(request)

  writeOAuthMailboxEntry({
    intent: 'register_prebind',
    provider: 'github',
    state: 'prebind-state',
    success: false,
    message: '该第三方账号已绑定其它用户，请换一个账号',
  })
  window.dispatchEvent(
    new StorageEvent('storage', { key: 'krisphyn:oauth:result' })
  )

  await expect(pending).rejects.toMatchObject({
    message: '该第三方账号已绑定其它用户，请换一个账号',
  })
})
