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

const OAUTH_POPUP_FLOW_KEY_PREFIX = 'oauth_popup_flow:'

export function rememberOAuthLoginRedirect(
  state: string,
  redirect?: string
): void {
  if (!redirect) return
  try {
    window.sessionStorage.setItem(`oauth_login_redirect:${state}`, redirect)
  } catch {
    // Login can still complete using the default destination.
  }
}

export function consumeOAuthLoginRedirect(state: string): string | null {
  try {
    const key = `oauth_login_redirect:${state}`
    const redirect = window.sessionStorage.getItem(key)
    window.sessionStorage.removeItem(key)
    return redirect
  } catch {
    return null
  }
}

/** Minimal shape of `sessionStorage`, kept structural so tests can fake it. */
export interface OAuthModeStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem?: (key: string) => void
}

/** Minimal owner shape for safely accessing `sessionStorage`. */
export interface OAuthSessionStorageOwner {
  readonly sessionStorage: OAuthModeStorage
}

/** Minimal shape of `window.opener`. */
export interface OAuthModeOpener {
  closed: boolean
}

export interface OAuthCallbackModeContext {
  /** Kept for callers that still pass it; intent no longer depends on it. */
  opener?: OAuthModeOpener | null
  storage: OAuthModeStorage | null | undefined
}

export type OAuthCallbackMode = 'login' | 'bind' | 'verify' | 'register_prebind'

/**
 * Access `sessionStorage` without letting browser privacy settings crash the
 * OAuth page or binding action.
 */
export function getOAuthSessionStorage(
  owner: OAuthSessionStorageOwner | null | undefined
): OAuthModeStorage | null {
  try {
    return owner?.sessionStorage ?? null
  } catch {
    return null
  }
}

/**
 * Stamp a freshly opened, still same-origin popup as an OAuth popup flow.
 * Call this before navigating the popup to the provider.
 */
export function markOAuthPopup(
  storage: OAuthModeStorage | null | undefined,
  provider: string,
  state: string,
  intent: 'bind' | 'verify' | 'register_prebind'
): boolean {
  if (!storage || !provider || !state) return false

  try {
    const key = `${OAUTH_POPUP_FLOW_KEY_PREFIX}${provider}`
    const marker = JSON.stringify({
      state,
      intent: intent === 'register_prebind' ? 'verify' : intent,
      register_prebind: intent === 'register_prebind',
    })
    storage.setItem(key, marker)
    return storage.getItem(key) === marker
  } catch {
    return false
  }
}

/**
 * Read the intent stamped for this provider+state, if any.
 *
 * The stamp alone is proof enough: only our own page writes it, and it carries
 * the exact state we are looking at. Whether an opener still exists is a
 * transport question (postMessage vs. a cross-tab mailbox), not an intent one —
 * mobile browsers and in-app webviews routinely drop `window.opener` after an
 * app switch, and treating that as "this must be a login" makes the callback
 * page consume a bind/prebind state and time the parent window out.
 */
export function readOAuthPopupIntent(
  storage: OAuthModeStorage | null | undefined,
  provider: string,
  state: string
): 'bind' | 'verify' | 'register_prebind' | null {
  if (!storage || !provider || !state) return null

  try {
    const value = storage.getItem(`${OAUTH_POPUP_FLOW_KEY_PREFIX}${provider}`)
    if (!value) return null
    const marker: unknown = JSON.parse(value)
    if (!marker || typeof marker !== 'object') return null

    // 兼容两种标记形态：
    //   { state, intent }                       单流程（普通绑定/验证）
    //   { state, intent, register_prebind:true } 注册前预绑定（未登录）
    const markerState = (marker as { state?: unknown }).state
    const markerIntent = (marker as { intent?: unknown }).intent
    const registerPrebind =
      (marker as { register_prebind?: unknown }).register_prebind === true
    if (typeof markerState !== 'string' || markerState !== state) return null
    if (registerPrebind) return 'register_prebind'
    if (markerIntent === 'bind' || markerIntent === 'verify') {
      return markerIntent
    }
  } catch {
    return null
  }
  return null
}

/** Drop the stamp once the flow has been handled so it cannot leak into a retry. */
export function clearOAuthPopupIntent(
  storage: OAuthModeStorage | null | undefined,
  provider: string
): void {
  if (!storage || !provider) return
  try {
    storage.removeItem?.(`${OAUTH_POPUP_FLOW_KEY_PREFIX}${provider}`)
  } catch {
    // Nothing to clean up when storage is unavailable.
  }
}

/**
 * Resolve how a callback on `/oauth/:provider` should be handled.
 *
 * A stamped flow keeps its own intent even when the opener is gone; anything
 * else falls back to login, which recovers on its own.
 */
export function resolveOAuthCallbackMode(
  provider: string,
  state: string,
  { storage }: OAuthCallbackModeContext
): OAuthCallbackMode {
  return readOAuthPopupIntent(storage, provider, state) ?? 'login'
}
