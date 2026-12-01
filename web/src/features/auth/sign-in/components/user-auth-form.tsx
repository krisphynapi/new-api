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
import { zodResolver } from '@hookform/resolvers/zod'
import { Link } from '@tanstack/react-router'
import { Loader2, LogIn, KeyRound, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { z } from 'zod'

import { QRCodeSVG } from 'qrcode.react'

import { Dialog } from '@/components/dialog'
import { PasswordInput } from '@/components/password-input'
import { Turnstile } from '@/components/turnstile'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  getWeChatQRCode,
  login,
  queryWeChatScanStatus,
  wechatLoginByCode,
} from '@/features/auth/api'
import { LegalConsent } from '@/features/auth/components/legal-consent'
import { OAuthProviders } from '@/features/auth/components/oauth-providers'
import { loginFormSchema } from '@/features/auth/constants'
import { useAuthRedirect } from '@/features/auth/hooks/use-auth-redirect'
import { useTurnstile } from '@/features/auth/hooks/use-turnstile'
import { beginPasskeyLogin, finishPasskeyLogin } from '@/features/auth/passkey'
import {
  requestPasskeyAssertion,
  rememberPasskeyRPID,
  type PasskeyDomains,
} from '@/features/auth/passkey/assertion'
import { PasskeyDomainSelector } from '@/features/auth/passkey/components/passkey-domain-selector'
import type { AuthFormProps } from '@/features/auth/types'
import { useStatus } from '@/hooks/use-status'
import { handleServerError } from '@/lib/handle-server-error'
import {
  clearLoginPrefs,
  loadLoginPrefs,
  saveLoginPrefs,
} from '@/lib/login-prefs'
import { isPasskeySupported as detectPasskeySupport } from '@/lib/passkey'
import { AuthOperationError } from '@/lib/secure-verification'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { pick } from '@/lib/pick'

export function UserAuthForm({
  className,
  redirectTo,
  ...props
}: AuthFormProps) {
  const { t } = useTranslation()
  const [isLoading, setIsLoading] = useState(false)
  const [rememberPassword, setRememberPassword] = useState(false)
  const [autoLogin, setAutoLogin] = useState(false)
  const autoLoginTriggered = useRef(false)
  const [wechatCode, setWeChatCode] = useState('')
  const [agreedToLegal, setAgreedToLegal] = useState(false)
  const [passkeySupported, setPasskeySupported] = useState(false)
  const [isPasskeyLoading, setIsPasskeyLoading] = useState(false)
  const [passkeyDomains, setPasskeyDomains] = useState<PasskeyDomains | null>(
    null
  )
  const [passkeyRPID, setPasskeyRPID] = useState<string>()
  const passkeyOperation = useRef<AbortController | null>(null)
  useEffect(() => () => passkeyOperation.current?.abort(), [])
  const [isWeChatDialogOpen, setIsWeChatDialogOpen] = useState(false)
  const [isWeChatSubmitting, setIsWeChatSubmitting] = useState(false)
  // ---- spec 051：扫码登录（Simpass 适配服务）新增状态 ----
  // 动态二维码内容（从后端 /api/oauth/wechat/qrcode 拿，非静态图片 URL）
  const [wechatQrContent, setWechatQrContent] = useState('')
  // 当前扫码会话的 otp_id —— 轮询与最终登录都用它
  const [wechatOtpId, setWechatOtpId] = useState('')
  // 扫码状态：'' | 'loading' | 'pending' | 'verified' | 'rejected' | 'error'
  const [wechatScanState, setWechatScanState] = useState('')
  const [wechatScanHint, setWechatScanHint] = useState('')
  const [turnstileWidgetKey, setTurnstileWidgetKey] = useState(0)
  const legalConsentErrorMessage = t('Please agree to the legal terms first')
  const loginFailedMessage = t('Login failed')

  const { status } = useStatus()
  const passkeyLoginEnabled = Boolean(
    status?.passkey_login ?? status?.data?.passkey_login
  )
  const passwordLoginEnabled =
    (status?.password_login_enabled ??
      status?.data?.password_login_enabled ??
      true) !== false
  const passwordLoginEncryptionEnabled =
    (status?.password_login_encryption_enabled ??
      status?.data?.password_login_encryption_enabled ??
      false) === true
  const {
    isTurnstileEnabled,
    turnstileSiteKey,
    turnstileToken,
    setTurnstileToken,
    validateTurnstile,
  } = useTurnstile()
  const { handleLoginResult } = useAuthRedirect()

  const hasUserAgreement = Boolean(status?.user_agreement_enabled)
  const hasPrivacyPolicy = Boolean(status?.privacy_policy_enabled)
  const requiresLegalConsent = hasUserAgreement || hasPrivacyPolicy
  const passkeyButtonDisabled =
    isPasskeyLoading ||
    !passkeySupported ||
    (requiresLegalConsent && !agreedToLegal)
  const hasWeChatLogin = Boolean(status?.wechat_login)
  const hasOAuthLogin = Boolean(
    status?.github_oauth ||
    status?.discord_oauth ||
    status?.oidc_enabled ||
    status?.linuxdo_oauth ||
    status?.telegram_oauth ||
    (status?.custom_oauth_providers?.length ?? 0) > 0
  )
  const hasAlternativeLogin =
    passkeyLoginEnabled || hasWeChatLogin || hasOAuthLogin

  useEffect(() => {
    if (requiresLegalConsent) {
      setAgreedToLegal(false)
    } else {
      setAgreedToLegal(true)
    }
  }, [requiresLegalConsent])

  useEffect(() => {
    detectPasskeySupport()
      .then(setPasskeySupported)
      .catch(() => setPasskeySupported(false))
  }, [])

  const form = useForm<z.infer<typeof loginFormSchema>>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: {
      username: '',
      password: '',
    },
  })

  const wechatQrCodeUrl = useMemo(() => {
    return (
      status?.wechat_qrcode ||
      status?.wechat_qr_code ||
      status?.wechat_qrcode_image_url ||
      status?.wechat_qr_code_image_url ||
      status?.wechat_account_qrcode_image_url ||
      status?.WeChatAccountQRCodeImageURL ||
      status?.data?.wechat_qrcode ||
      status?.data?.WeChatAccountQRCodeImageURL ||
      ''
    )
  }, [status])

  async function onSubmit(
    data: z.infer<typeof loginFormSchema>,
    options?: { skipClientGuards?: boolean }
  ) {
    // 自动登录时跳过前端守卫：用户此前已用同样凭据成功登录过，
    // 隐含已同意条款并通过人机验证，无需再拦。
    if (!options?.skipClientGuards) {
      if (requiresLegalConsent && !agreedToLegal) {
        toast.error(legalConsentErrorMessage)
        return
      }

      if (!validateTurnstile()) return
    }

    const submittedTurnstileToken = turnstileToken
    if (isTurnstileEnabled) {
      setTurnstileToken('')
      setTurnstileWidgetKey((current) => current + 1)
    }

    setIsLoading(true)
    try {
      const res = await login({
        username: data.username,
        password: data.password,
        turnstile: submittedTurnstileToken,
        passwordEncryptionEnabled: passwordLoginEncryptionEnabled,
      })

      if (res.success) {
        // 记住密码 / 自动登录：登录成功后按勾选写入或清除本地凭据
        if (rememberPassword) {
          saveLoginPrefs({
            remember: true,
            auto: autoLogin,
            username: data.username,
            password: data.password,
          })
        } else {
          clearLoginPrefs()
        }
        form.setValue('password', '')
        if (await handleLoginResult(res.data, redirectTo)) {
          toast.success(t('Welcome back!'))
        }
      } else {
        handleServerError(createServerError(res, loginFailedMessage))
      }
    } catch (error: unknown) {
      handleServerError(AuthOperationError.from(error, loginFailedMessage))
    } finally {
      setIsLoading(false)
    }
  }

  // 「记住密码 / 自动登录」：挂载时回填本地凭据；勾选了自动登录则直接登录。
  useEffect(() => {
    if (!passwordLoginEnabled) return
    const prefs = loadLoginPrefs()
    if (!prefs) return
    setRememberPassword(prefs.remember)
    setAutoLogin(prefs.auto)
    if (prefs.username) form.setValue('username', prefs.username)
    if (prefs.password) form.setValue('password', prefs.password)
    if (prefs.remember && prefs.auto && prefs.username && prefs.password) {
      if (autoLoginTriggered.current) return
      autoLoginTriggered.current = true
      void onSubmit(
        { username: prefs.username, password: prefs.password },
        { skipClientGuards: true }
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passwordLoginEnabled])

  /**
   * 拉取/刷新二维码（spec 051）。
   *
   * 每次调用都会向后端申请一个**新的** otp_id（旧的自然作废）。
   * 失败时把错误放到 hint 上，让用户知道是"服务不可用"而不是"扫码没反应"。
   */
  const loadWeChatQrCode = useCallback(async () => {
    setWechatScanState('loading')
    setWechatScanHint('')
    setWechatQrContent('')
    setWechatOtpId('')
    try {
      const res = await getWeChatQRCode()
      if (res?.success && res.data?.qr_content) {
        setWechatQrContent(res.data.qr_content)
        setWechatOtpId(res.data.otp_id)
        setWechatScanState('pending')
        setWechatScanHint('')
      } else {
        setWechatScanState('error')
        setWechatScanHint(res?.message || t('Failed to load QR code'))
      }
    } catch (e) {
      setWechatScanState('error')
      setWechatScanHint(e instanceof Error ? e.message : t('Failed to load QR code'))
    }
  }, [t])

  const handleOpenWeChatDialog = () => {
    if (requiresLegalConsent && !agreedToLegal) {
      toast.error(legalConsentErrorMessage)
      return
    }

    setIsWeChatDialogOpen(true)
    // 默认走扫码（spec 051）：打开即拉二维码
    void loadWeChatQrCode()
  }

  const handleWeChatDialogChange = (open: boolean) => {
    setIsWeChatDialogOpen(open)
    if (!open) {
      setWeChatCode('')
      setIsWeChatSubmitting(false)
      // 关闭时清理扫码会话，避免定时器继续跑
      setWechatScanState('')
      setWechatScanHint('')
      setWechatQrContent('')
      setWechatOtpId('')
    }
  }

  /**
   * 轮询扫码状态（spec 051）。
   *
   * 设计要点：
   *  - **只在弹窗打开 + 有 otpId + 状态为 pending 时轮询**，其余情况自动停；
   *  - 间隔 1.5 秒：Simpass 那边用户扫码是秒级操作，1.5s 足够灵敏
   *    又不会把后端打爆（后端还会查适配服务的内存缓存）；
   *  - 一旦 verified，立刻**自己停掉定时器**再触发登录，避免重复登录；
   *  - 组件卸载 / 弹窗关闭时清理定时器（返回的 cleanup 保证）。
   */
  useEffect(() => {
    if (!isWeChatDialogOpen || !wechatOtpId || wechatScanState !== 'pending') {
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const poll = async () => {
      if (cancelled) return
      try {
        const res = await queryWeChatScanStatus(wechatOtpId)
        if (cancelled) return
        const st = res?.data?.status
        if (st === 'verified') {
          setWechatScanState('verified')
          setWechatScanHint(t('Scanned. Signing in…'))
          // 自动完成登录（用 otp_id 当 code 传给 New API）
          void finishWeChatScanLogin(wechatOtpId)
          return // 不再继续轮询
        }
        if (st === 'rejected') {
          setWechatScanState('rejected')
          setWechatScanHint(res?.message || t('Verification failed or cancelled'))
          return
        }
        // 仍是 pending → 继续
      } catch {
        // 单次查询失败不终止轮询（网络抖动），下一次继续
      }
      if (!cancelled) {
        timer = setTimeout(poll, 1500)
      }
    }

    timer = setTimeout(poll, 1200) // 首次稍等，给用户一点反应时间
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWeChatDialogOpen, wechatOtpId, wechatScanState])

  /**
   * 扫码确认后完成登录（spec 051）。
   *
   * 把 otp_id 当作 code 传给 New API 的 /api/oauth/wechat —— 后端会再向
   * 适配服务查一次状态（命中缓存，秒回），然后建号/登录并下发 token。
   */
  const finishWeChatScanLogin = useCallback(
    async (otpId: string) => {
      setIsWeChatSubmitting(true)
      try {
        const res = await wechatLoginByCode(otpId)
        if (res?.success) {
          handleWeChatDialogChange(false)
          if (await handleLoginResult(res.data, redirectTo)) {
            toast.success(t('Signed in via WeChat'))
          }
        } else {
          setWechatScanState('rejected')
          setWechatScanHint(res?.message || loginFailedMessage)
        }
      } catch (error: unknown) {
        handleServerError(
          new AuthOperationError(loginFailedMessage, undefined, { cause: error })
        )
      } finally {
        setIsWeChatSubmitting(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [handleLoginResult, redirectTo, t]
  )

  async function handleWeChatLogin() {
    if (!wechatCode.trim()) {
      toast.error(t('Please enter the verification code'))
      return
    }

    setIsWeChatSubmitting(true)
    try {
      const res = await wechatLoginByCode(wechatCode)
      if (res?.success) {
        handleWeChatDialogChange(false)
        if (await handleLoginResult(res.data, redirectTo)) {
          toast.success(t('Signed in via WeChat'))
        }
      } else {
        handleServerError(createServerError(res, loginFailedMessage))
      }
    } catch (error: unknown) {
      handleServerError(
        new AuthOperationError(loginFailedMessage, undefined, { cause: error })
      )
    } finally {
      setIsWeChatSubmitting(false)
    }
  }

  async function handlePasskeyLogin() {
    if (requiresLegalConsent && !agreedToLegal) {
      toast.error(legalConsentErrorMessage)
      return
    }

    if (!passkeySupported) {
      toast.error(t('Passkey is not supported on this device'))
      return
    }

    if (!navigator?.credentials) {
      toast.error(t('Passkey is not available in this browser'))
      return
    }

    if (passkeyOperation.current) return
    const controller = new AbortController()
    passkeyOperation.current = controller
    setIsPasskeyLoading(true)
    try {
      const passkey = await requestPasskeyAssertion(
        (rpID) => beginPasskeyLogin(rpID, controller.signal),
        controller.signal,
        { rpID: passkeyRPID, onDomains: setPasskeyDomains }
      )
      const finish = await finishPasskeyLogin(
        passkey.flowToken,
        passkey.assertion,
        controller.signal
      )
      controller.signal.throwIfAborted()
      if (!finish.success) {
        throw createServerError(finish, t('Failed to complete Passkey login'))
      }

      rememberPasskeyRPID(passkey.rpID)
      if (await handleLoginResult(finish.data, redirectTo)) {
        toast.success(t('Signed in with Passkey'))
      }
    } catch (error: unknown) {
      if (controller.signal.aborted) return
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        toast.info(t('Passkey login was cancelled or timed out'))
      } else if (error instanceof Error) {
        handleServerError(AuthOperationError.from(error))
      } else {
        handleServerError(
          AuthOperationError.from(error, t('Passkey login failed'))
        )
      }
    } finally {
      if (passkeyOperation.current === controller) {
        passkeyOperation.current = null
      }
      setIsPasskeyLoading(false)
    }
  }

  const alternativeLoginMethods = (
    <>
      {passkeyLoginEnabled && (
        <div className='mt-2 space-y-1'>
          <Button
            type='button'
            variant='outline'
            disabled={passkeyButtonDisabled}
            onClick={handlePasskeyLogin}
            className='h-11 w-full justify-center gap-2 rounded-lg'
          >
            {isPasskeyLoading ? (
              <Loader2 className='h-4 w-4 animate-spin' />
            ) : (
              <KeyRound className='h-4 w-4' />
            )}
            {t('Sign in with Passkey')}
          </Button>
          <PasskeyDomainSelector
            domains={passkeyDomains}
            value={passkeyRPID}
            onChange={setPasskeyRPID}
            disabled={passkeyButtonDisabled}
          />
          {!passkeySupported && (
            <p className='text-muted-foreground text-xs'>
              {t('Passkey is not supported on this device.')}
            </p>
          )}
        </div>
      )}

      {/* OAuth Providers */}
      <OAuthProviders
        status={status}
        redirectTo={redirectTo}
        disabled={isLoading || (requiresLegalConsent && !agreedToLegal)}
        onWeChatLogin={hasWeChatLogin ? handleOpenWeChatDialog : undefined}
        isWeChatLoading={isWeChatSubmitting}
      />
    </>
  )

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit((data) => onSubmit(data))}
        className={cn('grid gap-4', className)}
        {...props}
      >
        {hasAlternativeLogin && alternativeLoginMethods}

        {passwordLoginEnabled && (
          <>
            {/* Username Field */}
            <FormField
              control={form.control}
              name='username'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Username or Email')}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t('Enter your username or email')}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Password Field */}
            <FormField
              control={form.control}
              name='password'
              render={({ field }) => (
                <FormItem className='relative'>
                  <FormLabel>{t('Password')}</FormLabel>
                  <FormControl>
                    <PasswordInput
                      placeholder={t('Enter password')}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                  <Link
                    to='/forgot-password'
                    className='text-muted-foreground absolute end-0 -top-0.5 z-10 text-sm font-medium hover:opacity-75'
                  >
                    {t('Forgot password?')}
                  </Link>
                </FormItem>
              )}
            />

            {/* 记住密码 / 自动登录 */}
            <div className='flex items-center justify-between gap-4'>
              <div className='flex items-center gap-2'>
                <Checkbox
                  id='remember-password'
                  checked={rememberPassword}
                  onCheckedChange={(checked) => {
                    const next = checked === true
                    setRememberPassword(next)
                    // 取消「记住密码」时，同步取消「自动登录」
                    if (!next) setAutoLogin(false)
                  }}
                />
                <Label
                  htmlFor='remember-password'
                  className='text-muted-foreground cursor-pointer text-sm font-normal'
                >
                  {t('Remember password')}
                </Label>
              </div>
              <div className='flex items-center gap-2'>
                <Checkbox
                  id='auto-login'
                  checked={autoLogin}
                  disabled={!rememberPassword}
                  onCheckedChange={(checked) => setAutoLogin(checked === true)}
                />
                <Label
                  htmlFor='auto-login'
                  className={cn(
                    'text-sm font-normal',
                    rememberPassword
                      ? 'text-muted-foreground cursor-pointer'
                      : 'text-muted-foreground/50 cursor-not-allowed'
                  )}
                >
                  {t('Auto login')}
                </Label>
              </div>
            </div>

            {/* Submit Button */}
            <Button
              type='submit'
              className='mt-2 w-full justify-center gap-2'
              disabled={isLoading || (requiresLegalConsent && !agreedToLegal)}
            >
              {isLoading ? <Loader2 className='animate-spin' /> : <LogIn />}
              {t('Sign in')}
            </Button>

            {/* Turnstile */}
            {isTurnstileEnabled && (
              <div className='mt-2'>
                <Turnstile
                  key={turnstileWidgetKey}
                  siteKey={turnstileSiteKey}
                  onVerify={setTurnstileToken}
                  onExpire={() => setTurnstileToken('')}
                />
              </div>
            )}
          </>
        )}

        <LegalConsent
          status={status}
          checked={agreedToLegal}
          onCheckedChange={setAgreedToLegal}
          className='mt-1'
        />

        {!hasAlternativeLogin && alternativeLoginMethods}
      </form>

      {hasWeChatLogin && (
        <Dialog
          open={isWeChatDialogOpen}
          onOpenChange={handleWeChatDialogChange}
          title={t('WeChat sign in')}
          description={t(
            'Scan the QR code to follow the official account and reply with “验证码” to receive your verification code.'
          )}
          contentClassName='max-w-sm'
          headerClassName='text-left'
          contentHeight='auto'
          bodyClassName='space-y-4'
          footer={
            <>
              <Button
                type='button'
                variant='outline'
                onClick={() => handleWeChatDialogChange(false)}
                disabled={isWeChatSubmitting}
              >
                {t('Cancel')}
              </Button>
              <Button
                type='button'
                onClick={handleWeChatLogin}
                disabled={
                  isWeChatSubmitting ||
                  !wechatCode.trim() ||
                  (requiresLegalConsent && !agreedToLegal)
                }
                className='gap-2'
              >
                {isWeChatSubmitting ? (
                  <Loader2 className='h-4 w-4 animate-spin' />
                ) : null}
                {t('Confirm')}
              </Button>
            </>
          }
        >
          {/* ===== spec 051：扫码区（默认交互）=====
              优先展示动态二维码（后端向 Simpass 申请）；
              扫码区不可用（未配置/服务异常）时自动降级为静态图片 URL，
              再不行则提示走下方的手输验证码 —— 三层降级保证总能登录。 */}
          {wechatQrContent && (
            <div className='flex flex-col items-center gap-3'>
              <div className='relative'>
                <QRCodeSVG
                  value={wechatQrContent}
                  size={176}
                  marginSize={1}
                  className='rounded-md border bg-white p-2'
                />
                {/* 已扫码/失败时在二维码上盖一层遮罩，给出明确反馈 */}
                {wechatScanState === 'verified' && (
                  <div className='absolute inset-0 flex items-center justify-center rounded-md bg-background/85'>
                    <span className='text-sm font-medium'>
                      {t('Scanned. Signing in…')}
                    </span>
                  </div>
                )}
                {wechatScanState === 'rejected' && (
                  <div className='absolute inset-0 flex items-center justify-center rounded-md bg-background/85 p-3 text-center'>
                    <span className='text-destructive text-sm'>
                      {wechatScanHint || t('Verification failed or cancelled')}
                    </span>
                  </div>
                )}
              </div>
              <div className='flex items-center gap-3'>
                <span className='text-muted-foreground text-xs'>
                  {pick(
                      [
                        [
                          wechatScanState === 'verified',
                          t('Scanned. Signing in…'),
                        ],
                        [
                          wechatScanState === 'rejected',
                          t('Verification failed or cancelled'),
                        ],
                      ],
                      t('Open the app and scan to sign in')
                    )}
                </span>
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  className='h-6 gap-1 px-2 text-xs'
                  onClick={() => void loadWeChatQrCode()}
                  disabled={wechatScanState === 'loading' || isWeChatSubmitting}
                >
                  <RefreshCw className='h-3 w-3' />
                  {t('Refresh')}
                </Button>
              </div>
            </div>
          )}
{!wechatQrContent && wechatQrCodeUrl && (
            /* 降级 1：管理员配置的静态二维码图片 */
            <div className='flex justify-center'>
              <img
                src={wechatQrCodeUrl}
                alt={t('WeChat login QR code')}
                className='h-40 w-40 rounded-md border object-contain'
              />
            </div>
          )}
{!wechatQrContent && !wechatQrCodeUrl && (
            /* 降级 2：二维码不可用 → 提示用手输验证码 */
            <p className='text-muted-foreground text-sm'>
              {wechatScanState === 'loading'
                ? t('Loading QR code…')
                : wechatScanHint || t('QR code is not configured. Please contact support.')}
            </p>
          )}

          {/* ===== 手输验证码（A1，始终保留作为兜底通道）===== */}
          <div className='grid gap-2'>
            <Label htmlFor='wechat-code'>{t('Verification code')}</Label>
            <Input
              id='wechat-code'
              placeholder={t('Enter the verification code')}
              value={wechatCode}
              onChange={(event) => setWeChatCode(event.target.value)}
              autoComplete='one-time-code'
            />
          </div>
        </Dialog>
      )}
    </Form>
  )
}
