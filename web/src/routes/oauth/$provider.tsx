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
import {
  createFileRoute,
  useNavigate,
  useParams,
  useSearch,
} from '@tanstack/react-router'
import type { AxiosRequestConfig } from 'axios'
import i18next from 'i18next'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { OAuthCallbackScreen } from '@/features/auth/components/oauth-callback-screen'
import {
  OAUTH_POPUP_CALLBACK_MESSAGE,
  OAUTH_POPUP_RESULT_MESSAGE,
} from '@/features/auth/constants'
import { useAuthRedirect } from '@/features/auth/hooks/use-auth-redirect'
import { sanitizeAuthRedirect } from '@/features/auth/lib/auth-redirect'
import {
  parseTelegramBindCallback,
  postTelegramBindResult,
  startOAuthBindResponseDeadline,
} from '@/features/auth/lib/oauth-bind-window'
import {
  getOAuthSessionStorage,
  clearOAuthPopupIntent,
  consumeOAuthLoginRedirect,
  resolveOAuthCallbackMode,
} from '@/features/auth/lib/oauth-callback-mode'
import { writeOAuthMailboxEntry } from '@/features/auth/lib/oauth-result-mailbox'
import type { LoginResponse } from '@/features/auth/types'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { AuthOperationError } from '@/lib/secure-verification'
import { getServerErrorMessageKey } from '@/lib/server-error-message'

type OAuthRequestConfig = AxiosRequestConfig & {
  skipBusinessError?: boolean
  skipAuthRefresh?: boolean
}

interface OAuthPopupResult {
  intent: 'bind' | 'verify' | 'register_prebind'
  type: typeof OAUTH_POPUP_RESULT_MESSAGE
  provider: string
  state: string
  success: boolean
  message?: string
}

function OAuthCallback() {
  const navigate = useNavigate()
  const { handleLoginResult } = useAuthRedirect()
  const loginExchange = useRef<{
    key: string
    request: Promise<{ data: LoginResponse }>
  } | null>(null)
  const completedLogin = useRef<string | null>(null)
  const { provider } = useParams({ from: '/oauth/$provider' }) as {
    provider: string
  }
  const search = useSearch({ from: '/oauth/$provider' }) as {
    code?: string
    state?: string
    error?: string
    error_description?: string
    redirect?: string
    telegram_bind?: string
    flow_token?: string
    error_code?: string
  }
  const callbackState = search.state ?? ''
  const isTelegramBindCallback =
    provider === 'telegram' &&
    (search.telegram_bind === 'success' || search.telegram_bind === 'error')
  const popupMode = useRef<'bind' | 'verify' | 'register_prebind' | null>(null)
  const [resolvedMode, setResolvedMode] = useState<
    'bind' | 'verify' | 'register_prebind' | null
  >(null)
  const intentProbeKey = useRef<string | null>(null)
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  const handledPrebindState = useRef<string | null>(null)
  // 意图未知时不能先走登录兑换，否则会把 bind/prebind 的 state 提前消费掉。
  const [intentChecked, setIntentChecked] = useState(false)
  const [prebindOutcome, setPrebindOutcome] = useState<{
    status: 'processing' | 'success' | 'error'
    message?: string
  }>({ status: 'processing' })
  if (typeof window !== 'undefined' && !isTelegramBindCallback) {
    const resolved = resolveOAuthCallbackMode(provider, callbackState, {
      opener: window.opener,
      storage: getOAuthSessionStorage(window),
    })
    if (resolved !== 'login') popupMode.current = resolved
  }
  const mode: 'login' | 'bind' | 'verify' | 'register_prebind' =
    popupMode.current ?? resolvedMode ?? 'login'

  // GitHub 等提供方在已授权时会直接 302 回来，不产生新的授权页，
  // 弹窗内的 opener 与标记都可能拿不到。此时以服务端记录的 state 意图为准。
  useEffect(() => {
    if (typeof window === 'undefined') return
    const state = callbackState
    // 弹窗内回调页绝不能做登录跳转：父页负责预绑定/绑定兑换。
    // 一旦误走 login 分支，/api/oauth/github 会把 state 消费掉，父页随后兑换时报「state 参数为空或不匹配」。
    // 移动端/内置浏览器跳转授权后会丢掉 window.opener，所以这里不能以 opener 存在为前提。
    if (isTelegramBindCallback || popupMode.current !== null) {
      setIntentChecked(true)
      return
    }
    if (!state) {
      setIntentChecked(true)
      return
    }
    if (!search.code && !search.error) {
      setIntentChecked(true)
      return
    }
    intentProbeKey.current = `${provider}:${state}`
    let active = true
    void (async () => {
      try {
        const res = await api.get<{ data?: { intent?: string } }>(
          '/api/oauth/state/intent',
          {
            params: { provider, state },
            skipBusinessError: true,
            skipErrorHandler: true,
            disableDuplicate: true,
          }
        )
        if (!active) return
        const intent = res.data?.data?.intent
        if (intent === 'register_prebind') {
          popupMode.current = 'register_prebind'
          setResolvedMode('register_prebind')
        } else if (intent === 'bind' || intent === 'verify') {
          popupMode.current = intent
          setResolvedMode(intent)
        }
      } catch {
        // 探测失败时保持默认登录流程。
      } finally {
        if (active) setIntentChecked(true)
      }
    })()
    return () => {
      active = false
    }
  }, [callbackState, isTelegramBindCallback, provider, search.code, search.error])

  // 注册前预绑定：兑换一律由回调页完成，票据通过 postMessage 或跨标签页信箱
  // 回传。这样即使 opener 丢失（移动端换 App、标签页被回收）也不会把 state
  // 白耗掉、让发起页一直等到超时。
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (mode !== 'register_prebind') return
    const state = callbackState
    const opener = window.opener as Window | null
    const code = search.code ?? ''
    // 同一 state 只兑换一次：重复兑换会把已消费的 state 变成错误结果，
    // 覆盖掉刚写入信箱的成功票据。
    if (handledPrebindState.current === state) return
    handledPrebindState.current = state
    if (!state) {
      setPrebindOutcome({
        status: 'error',
        message: i18next.t('State parameter is empty or mismatched'),
      })
      return
    }
    let active = true
    void (async () => {
      const deliver = (payload: {
        success: boolean
        message?: string
        data?: Record<string, unknown>
      }) => {
        writeOAuthMailboxEntry({
          intent: 'register_prebind',
          provider,
          state,
          success: payload.success,
          message: payload.message,
          data: payload.data,
        })
        if (opener && !opener.closed) {
          opener.postMessage(
            {
              type: OAUTH_POPUP_RESULT_MESSAGE,
              intent: 'register_prebind',
              provider,
              state,
              ...payload,
            },
            window.location.origin
          )
        }
      }
      try {
        const res = await api.get<{
          success?: boolean
          message?: string
          data?: Record<string, unknown>
        }>(`/api/oauth/${provider}`, {
          params: {
            state,
            code: code || undefined,
            error: search.error,
            error_description: search.error_description,
          },
          skipBusinessError: true,
          skipErrorHandler: true,
          disableDuplicate: true,
        })
        if (!active) return
        const ticket = res.data?.data?.register_ticket
        if (!res.data?.success || typeof ticket !== 'string' || !ticket) {
          const message = res.data?.message || i18next.t('OAuth failed')
          deliver({ success: false, message })
          setPrebindOutcome({ status: 'error', message })
          return
        }
        deliver({ success: true, data: res.data.data })
        clearOAuthPopupIntent(getOAuthSessionStorage(window), provider)
        setPrebindOutcome({ status: 'success' })
        // 没有 opener 时无法通知发起页，直接带着票据回到注册页。
        if (!opener || opener.closed) {
          window.setTimeout(() => {
            void navigateRef.current({ to: '/sign-up', replace: true })
          }, 1500)
        }
      } catch (error: unknown) {
        if (!active) return
        const message = AuthOperationError.from(
          error,
          i18next.t('OAuth failed')
        ).message
        deliver({ success: false, message })
        setPrebindOutcome({ status: 'error', message })
      }
    })()
    return () => {
      active = false
    }
  }, [
    callbackState,
    mode,
    provider,
    search.code,
    search.error,
    search.error_description,
  ])


  useEffect(() => {
    if (typeof window === 'undefined') return

    const code = search.code ?? ''
    const state = callbackState
    const telegramCallback =
      provider === 'telegram'
        ? parseTelegramBindCallback({
            telegram_bind: search.telegram_bind,
            flow_token: search.flow_token,
            error_code: search.error_code,
          })
        : null
    if (telegramCallback) {
      const opener = window.opener
      if (
        !postTelegramBindResult(
          telegramCallback,
          opener,
          window.location.origin
        )
      ) {
        toast.error(i18next.t('Telegram binding failed. Please try again.'))
        const closeTimeout = window.setTimeout(() => window.close(), 1500)
        return () => window.clearTimeout(closeTimeout)
      }
      window.close()
      return
    }

    if (mode === 'bind' || mode === 'verify') {
      const opener = window.opener
      if (!opener || opener.closed) {
        toast.error(i18next.t('OAuth window is no longer available.'))
        return
      }

      let cancelResultTimeout: () => void = () => undefined
      let delayedClose: number | undefined
      const handleBindingResult = (event: MessageEvent<unknown>) => {
        if (
          event.origin !== window.location.origin ||
          event.source !== opener
        ) {
          return
        }
        const result = event.data as Partial<OAuthPopupResult> | null
        if (
          !result ||
          result.type !== OAUTH_POPUP_RESULT_MESSAGE ||
          result.intent !== mode ||
          result.provider !== provider ||
          result.state !== state
        ) {
          return
        }
        cancelResultTimeout()
        if (result.success) {
          if (mode === 'bind') toast.success(i18next.t('Binding successful!'))
          window.close()
          return
        }
        handleServerError(result, i18next.t('OAuth failed'))
        delayedClose = window.setTimeout(() => window.close(), 1500)
      }

      window.addEventListener('message', handleBindingResult)
      cancelResultTimeout = startOAuthBindResponseDeadline(() => {
        toast.error(
          i18next.t('OAuth authorization timed out. Please try again.')
        )
        delayedClose = window.setTimeout(() => window.close(), 1500)
      })
      opener.postMessage(
        {
          type: OAUTH_POPUP_CALLBACK_MESSAGE,
          intent: mode,
          provider,
          code,
          state,
          error: search.error,
          errorDescription: search.error_description,
        },
        window.location.origin
      )
      return () => {
        window.removeEventListener('message', handleBindingResult)
        cancelResultTimeout()
        if (delayedClose !== undefined) window.clearTimeout(delayedClose)
      }
    }

    // 预绑定由上面的独立 effect 处理：兑换后走信箱/postMessage 回传票据，
    // 绝不能落到登录分支把 state 消费掉。
    if (mode !== 'login') return
    // 还没判定 state 意图时先等待，避免抢在预绑定/绑定之前把 state 兑换掉。
    if (popupMode.current === null && !intentChecked) return

    const safeNavigate = (target: unknown, fallback = '/dashboard') => {
      const href =
        sanitizeAuthRedirect(target, window.location.origin) ?? fallback
      void navigate({ href, replace: true })
    }

    if (!code && !search.error) {
      toast.error(i18next.t('Missing code'))
      safeNavigate('/sign-in', '/sign-in')
      return
    }

    const loginKey = `${provider}:${state}:${code}`
    if (completedLogin.current === loginKey) return
    let active = true
    void (async () => {
      try {
        const config: OAuthRequestConfig = {
          params: {
            code: code || undefined,
            state,
            error: search.error,
            error_description: search.error_description,
          },
          skipBusinessError: true,
          skipAuthRefresh: true,
        }
        if (loginExchange.current?.key !== loginKey) {
          loginExchange.current = {
            key: loginKey,
            request: api.get<LoginResponse>(`/api/oauth/${provider}`, config),
          }
        }
        const response = await loginExchange.current.request
        if (!active) return
        if (response.data?.success) {
          completedLogin.current = loginKey
          if (
            await handleLoginResult(
              response.data.data,
              search.redirect ?? consumeOAuthLoginRedirect(state) ?? undefined
            )
          ) {
            toast.success(i18next.t('Signed in successfully!'))
          }
          return
        }
        const messageKey = getServerErrorMessageKey(response.data)
        handleServerError(
          response.data,
          messageKey
            ? i18next.t(messageKey)
            : response.data?.message || i18next.t('OAuth failed')
        )
      } catch (error: unknown) {
        if (!active) return
        handleServerError(
          AuthOperationError.from(error, i18next.t('OAuth failed'))
        )
      }
      safeNavigate('/sign-in', '/sign-in')
    })()
    return () => {
      active = false
    }
  }, [
    callbackState,
    intentChecked,
    mode,
    resolvedMode,
    navigate,
    handleLoginResult,
    provider,
    search.code,
    search.error,
    search.error_code,
    search.error_description,
    search.flow_token,
    search.redirect,
    search.telegram_bind,
  ])

  return (
    <OAuthCallbackScreen
      provider={provider}
      mode={mode}
      outcome={mode === 'register_prebind' ? prebindOutcome : undefined}
    />
  )
}

export const Route = createFileRoute('/oauth/$provider')({
  component: OAuthCallback,
})
