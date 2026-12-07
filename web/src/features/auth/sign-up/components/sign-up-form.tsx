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
import { Loader2, RefreshCw } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { z } from 'zod'

import { PasswordInput } from '@/components/password-input'
import {
  PasswordConfirmationStatus,
  PasswordStrength,
} from '@/components/password-strength'
import { Turnstile } from '@/components/turnstile'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  createOAuthAuthorization,
  getWeChatQRCode,
  queryWeChatScanStatus,
  register,
  wechatRegisterPrebind,
} from '@/features/auth/api'
import { LegalConsent } from '@/features/auth/components/legal-consent'
import { registerFormSchema } from '@/features/auth/constants'
import { useAuthRedirect } from '@/features/auth/hooks/use-auth-redirect'
import { useEmailVerification } from '@/features/auth/hooks/use-email-verification'
import { useTurnstile } from '@/features/auth/hooks/use-turnstile'
import { runOAuthPrebind } from '@/features/auth/lib/oauth-prebind'
import { consumeOAuthMailboxEntry } from '@/features/auth/lib/oauth-result-mailbox'
import {
  getAffiliateCode,
  saveAffiliateCode,
} from '@/features/auth/lib/storage'
import { useStatus } from '@/hooks/use-status'
import { applyAuthBundle, isAuthBundle } from '@/lib/api'
import {
  readRiskBlockedPayload,
  riskBlockedMessage,
} from '@/features/access-v2/lib/gate-messages'
import { handleServerError } from '@/lib/handle-server-error'
import { buildOAuthAuthorizationUrl } from '@/lib/oauth'
import { AuthOperationError } from '@/lib/secure-verification'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { pick } from '@/lib/pick'

const PROVIDER_LABEL: Record<string, string> = {
  github: 'GitHub',
  telegram: 'Telegram',
  wechat: 'WeChat',
}

/** 预绑定失败时把稳定错误码翻成可读文案（错误对象里的英文只作兜底）。 */
const PREBIND_ERROR_KEYS: Record<string, string> = {
  AUTH_POPUP_BLOCKED:
    'OAuth pop-up was blocked. Allow pop-ups for this site and try again.',
  AUTH_TIMEOUT: 'OAuth authorization timed out. Please try again.',
  AUTH_CANCELLED: 'OAuth authorization was cancelled.',
}

export function SignUpForm({
  className,
  ...props
}: React.HTMLAttributes<HTMLFormElement>) {
  const { t } = useTranslation()
  const [isLoading, setIsLoading] = useState(false)
  const [verificationCode, setVerificationCode] = useState('')
  const [agreedToLegal, setAgreedToLegal] = useState(false)
  const [turnstileWidgetKey, setTurnstileWidgetKey] = useState(0)
  // 注册向导（Krisphyn）：1=邮箱注册，2=绑定 OAuth，3=外国人认证
  const [stepIndex, setStepIndex] = useState(0)
  // 注册前置 OAuth 预绑定票据：开启「注册必须绑定 OAuth」时，先绑定拿到票据再提交注册。
  const [prebindTicket, setPrebindTicket] = useState('')
  const [prebindProvider, setPrebindProvider] = useState('')
  const [prebinding, setPrebinding] = useState(false)
  // spec243：注册前微信扫码预绑定
  const [wechatDialogOpen, setWechatDialogOpen] = useState(false)
  const [wechatQrContent, setWechatQrContent] = useState('')
  const [wechatOtpId, setWechatOtpId] = useState('')
  const [wechatScanState, setWechatScanState] = useState('')
  const [wechatScanHint, setWechatScanHint] = useState('')
  const [wechatPrebinding, setWechatPrebinding] = useState(false)
  // 两段式：先异步准备 state，再由用户第二次点击同步打开弹窗（避免被浏览器拦截）。
  const [preparedPrebind, setPreparedPrebind] = useState<{
    provider: string
    state: string
    url: string
  } | null>(null)
  // 第 1 步校验通过后暂存表单，第 4 步才真正建号。
  const [pendingForm, setPendingForm] = useState<{
    username: string
    password: string
    email?: string
    verificationCode?: string
    turnstile?: string
  } | null>(null)
  const [declarationAccepted, setDeclarationAccepted] = useState(false)
  const legalConsentErrorMessage = t('Please agree to the legal terms first')

  const { status } = useStatus()
  const {
    isTurnstileEnabled,
    turnstileSiteKey,
    turnstileToken,
    setTurnstileToken,
    validateTurnstile,
  } = useTurnstile()
  const { redirectToLogin } = useAuthRedirect()
  const {
    isSending: isSendingCode,
    secondsLeft,
    isActive,
    sendCode,
  } = useEmailVerification({
    turnstileToken,
    validateTurnstile,
  })

  const form = useForm<z.infer<typeof registerFormSchema>>({
    resolver: zodResolver(registerFormSchema),
    defaultValues: {
      username: '',
      email: '',
      password: '',
      confirmPassword: '',
    },
  })
  const passwordValue = useWatch({ control: form.control, name: 'password' })
  const confirmationValue = useWatch({
    control: form.control,
    name: 'confirmPassword',
  })

  const emailValue = form.watch('email')
  const emailVerificationRequired = !!status?.email_verification
  const hasUserAgreement = Boolean(status?.user_agreement_enabled)
  const hasPrivacyPolicy = Boolean(status?.privacy_policy_enabled)
  const requiresLegalConsent = hasUserAgreement || hasPrivacyPolicy
  const turnstileReady = !isTurnstileEnabled || Boolean(turnstileToken)
  // 是否需要注册前完成 OAuth 预绑定（由系统设置下发）
  const oauthRequired =
    (status?.register_oauth_required ??
      status?.data?.register_oauth_required) === true
  // spec 281：注册向导步骤动态化——按系统设置决定显示哪些步骤。
  //   1 表单（用户名/密码，邮箱验证字段另受 emailVerificationRequired 控制）
  //   2 绑定第三方（仅 oauthRequired）
  //   3 身份声明（仅 oauthRequired）
  //   4 建号确认（始终）
  // 关掉 OAuth 后只剩「表单 → 建号」两步，极简模式表单提交即建号。
  const stepKeys = useMemo<string[]>(() => {
    const keys = ['form']
    if (oauthRequired) keys.push('oauth', 'declaration')
    keys.push('confirm')
    return keys
  }, [oauthRequired])
  // 当前步骤 key 与位置
  const currentStep = stepKeys[Math.min(stepIndex, stepKeys.length - 1)]
  const goNextStep = () =>
    setStepIndex((i) => Math.min(i + 1, stepKeys.length - 1))
  const goPrevStep = () => setStepIndex((i) => Math.max(i - 1, 0))
  const isLastFormStep = stepKeys[stepIndex] === 'form' && stepIndex === stepKeys.length - 1
  // Krisphyn：注册三步配置（随系统设置变化）
  const emailWhitelist = String(
    status?.register_email_whitelist ??
      status?.data?.register_email_whitelist ??
      ''
  )

  useEffect(() => {
    if (requiresLegalConsent) {
      setAgreedToLegal(false)
    } else {
      setAgreedToLegal(true)
    }
  }, [requiresLegalConsent])

  useEffect(() => {
    const aff = new URLSearchParams(window.location.search).get('aff')?.trim()
    if (aff) {
      saveAffiliateCode(aff)
    }
  }, [])

  // 回调页在没有 opener 的浏览器里会把票据留在信箱并跳回本页；
  // 挂载时取一次，用户就不必重新授权。
  useEffect(() => {
    const entry = consumeOAuthMailboxEntry(
      (candidate) => candidate.intent === 'register_prebind'
    )
    if (!entry) return
    const ticket = entry.data?.register_ticket
    if (entry.success && typeof ticket === 'string' && ticket) {
      // 只恢复票据，不跳步：本页状态（账号密码）在跳转中已丢失，
      // 用户仍需从第 1 步重新填写，第 2 步会直接显示已绑定。
      setPrebindTicket(ticket)
      setPrebindProvider(entry.provider)
      setPreparedPrebind(null)
      toast.success(t('Third-party account bound'))
    }
  }, [t])

  // 只展示后端真正可用的第三方渠道：微信走的是扫码登录/绑定，没有 OAuth
  // provider，注册前置绑定无法使用，避免用户点了必然报「无效的参数」。
  const prebindProviders: Array<[string, string]> = []
  if (status?.github_oauth) prebindProviders.push(['github', 'GitHub'])
  if (status?.telegram_oauth_configured ?? status?.telegram_oauth) {
    prebindProviders.push(['telegram', 'Telegram'])
  }

  /**
   * 注册前的第三方账号授权：只完成 OAuth 授权并换取一次性票据，不创建账号。
   * 票据随注册请求提交，服务端据此建号并直接写入绑定。
   */
  async function handlePrebind(provider: string) {
    if (prebinding) return
    setPrebinding(true)
    try {
      const authorization = await createOAuthAuthorization(
        provider,
        'register_prebind'
      )
      const url =
        authorization.authorizationUrl ??
        buildOAuthAuthorizationUrl(provider, authorization.state, status ?? {})
      setPreparedPrebind({ provider, state: authorization.state, url })
    } catch (error) {
      toast.error((error as Error)?.message || t('Failed to bind account'))
    } finally {
      setPrebinding(false)
    }
  }

  // spec243：微信扫码预绑定。
  //
  // 流程与登录页一致：拉二维码 → 轮询状态 → verified 后用 otp_id 换 register_ticket。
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
      } else {
        setWechatScanState('error')
        setWechatScanHint(res?.message || t('Failed to load QR code'))
      }
    } catch (e) {
      setWechatScanState('error')
      setWechatScanHint(
        e instanceof Error ? e.message : t('Failed to load QR code')
      )
    }
  }, [t])

  const handleWeChatPrebind = useCallback(
    async (code: string) => {
      if (wechatPrebinding) return
      setWechatPrebinding(true)
      try {
        const res = await wechatRegisterPrebind(code)
        if (res?.success && res.data?.register_ticket) {
          setPrebindTicket(res.data.register_ticket)
          setPrebindProvider('wechat')
          setWechatDialogOpen(false)
          toast.success(t('Third-party account bound'))
        } else {
          setWechatScanHint(res?.message || t('Failed to bind account'))
          setWechatScanState('error')
        }
      } catch (e) {
        setWechatScanHint(
          e instanceof Error ? e.message : t('Failed to bind account')
        )
        setWechatScanState('error')
      } finally {
        setWechatPrebinding(false)
      }
    },
    [t, wechatPrebinding]
  )

  // 扫码状态轮询：仅在弹窗打开且有 otp_id 时运行。
  useEffect(() => {
    if (!wechatDialogOpen || !wechatOtpId || wechatScanState !== 'pending') {
      return
    }
    let cancelled = false
    const timer = window.setInterval(async () => {
      try {
        const res = await queryWeChatScanStatus(wechatOtpId)
        if (cancelled) return
        const next = res?.data?.status
        if (next === 'verified') {
          setWechatScanState('verified')
          await handleWeChatPrebind(wechatOtpId)
        } else if (next === 'rejected') {
          setWechatScanState('rejected')
          setWechatScanHint(t('Verification failed or cancelled'))
        }
      } catch {
        // 轮询失败忽略，等下一轮
      }
    }, 1500)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [wechatDialogOpen, wechatOtpId, wechatScanState, handleWeChatPrebind, t])

  // 第二次点击：同步打开弹窗（保留用户手势），回调页完成兑换后回传票据。
  async function completePrebind() {
    if (!preparedPrebind || prebinding) return
    const prepared = preparedPrebind
    setPrebinding(true)
    try {
      const result = await runOAuthPrebind({
        provider: prepared.provider,
        state: prepared.state,
        url: prepared.url,
      })
      setPrebindTicket(result.ticket)
      setPrebindProvider(result.provider)
      setPreparedPrebind(null)
      toast.success(t('Third-party account bound'))
    } catch (error) {
      const failure = AuthOperationError.from(
        error,
        t('Failed to bind account')
      )
      const messageKey = failure.code
        ? PREBIND_ERROR_KEYS[failure.code]
        : undefined
      toast.error(messageKey ? t(messageKey) : failure.message)
    } finally {
      setPrebinding(false)
    }
  }

  // 第 1 步：只校验邮箱与表单完整性，暂存后进入第 2 步，不建号。
  async function onSubmit(data: z.infer<typeof registerFormSchema>) {
    if (requiresLegalConsent && !agreedToLegal) {
      toast.error(legalConsentErrorMessage)
      return
    }
    if (emailVerificationRequired) {
      if (!data.email) {
        toast.error(t('Please enter your email'))
        return
      }
      if (!verificationCode) {
        toast.error(t('Please enter the verification code'))
        return
      }
    }
    if (!validateTurnstile()) return

    setPendingForm({
      username: data.username,
      password: data.password,
      email: data.email || undefined,
      verificationCode: verificationCode || undefined,
      turnstile: turnstileToken,
    })
    // 极简模式（无 OAuth/声明/确认步骤）：表单提交即建号
    if (isLastFormStep) {
      void createAccountWith({
        username: data.username,
        password: data.password,
        email: data.email || undefined,
        verificationCode: verificationCode || undefined,
        turnstile: turnstileToken,
      })
      return
    }
    goNextStep()
  }

  // 第 4 步：建立账户（此时才真正调用注册接口）。
  async function createAccount() {
    if (!pendingForm) {
      setStepIndex(0)
      return
    }
    // 硬拦截：开启强绑 OAuth 时，必须先在注册前完成第三方授权拿到票据。
    if (oauthRequired && !prebindTicket) {
      toast.error(t('Please bind a third-party account first'))
      goNextStep()
      return
    }
    await createAccountWith(pendingForm)
  }

  // 用给定表单数据建号（极简模式直接从表单调用）。
  async function createAccountWith(form: {
    username: string
    password: string
    email?: string
    verificationCode?: string
    turnstile?: string
  }) {
    setIsLoading(true)
    try {
      const res = await register({
        username: form.username,
        password: form.password,
        email: form.email,
        verification_code: form.verificationCode,
        aff_code: getAffiliateCode(),
        turnstile: form.turnstile,
        register_ticket: oauthRequired ? prebindTicket : undefined,
        declaration_accepted: declarationAccepted || !oauthRequired,
      })

      if (res?.success) {
        // 注册成功后端已自动登录（返回会话）。前端建立会话但不跳转，
        // 让用户在同一向导里继续完成 Part 2（绑定第三方账号）与 Part 3（身份声明）。
        if (isAuthBundle(res.data)) {
          applyAuthBundle(res.data)
          toast.success(t('Account created!'))
        } else {
          // 兜底（例如需要二次验证）：回到登录页
          toast.success(t('Account created! Please sign in'))
          redirectToLogin()
        }
      } else if (res?.code === 'RISK_BLOCKED') {
        // spec 268：被风控拦下时必须说清「为什么」——
        // 后端只给原因分类（不暴露精确阈值，避免教人绕过），文案在这里本地化。
        const data = res.data as
          | { reason_kind?: string; retry_after_hours?: number; permanent?: boolean }
          | undefined
        toast.error(
          riskBlockedMessage(t, {
            reasonKind: data?.reason_kind,
            retryAfterHours: data?.retry_after_hours,
            permanent: data?.permanent,
          }),
          { duration: 8000 }
        )
        setStepIndex(0)
        toast.error(t('Registration was blocked. Please try again later.'))
      } else {
        handleServerError(createServerError(res, t('Failed to create account')))
      }
    } catch (error) {
      // 风控拦截走 HTTP 403，会被 axios 抛成异常：这里单独识别并给出本地化原因。
      const riskPayload = readRiskBlockedPayload(error)
      if (riskPayload) {
        toast.error(riskBlockedMessage(t, riskPayload), { duration: 8000 })
        setStepIndex(0)
        return
      }
      handleServerError(
        AuthOperationError.from(error, t('Failed to create account'))
      )
    } finally {
      setIsLoading(false)
    }
  }

  async function handleSendVerificationCode() {
    if (await sendCode(emailValue || '')) {
      setTurnstileToken('')
      setTurnstileWidgetKey((current) => current + 1)
    }
  }

  let verificationCodeAction: ReactNode = t('Send code')
  if (isActive) {
    verificationCodeAction = t('Resend ({{seconds}}s)', {
      seconds: secondsLeft,
    })
  } else if (isSendingCode) {
    verificationCodeAction = <Loader2 className='h-4 w-4 animate-spin' />
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className={cn('grid gap-4', className)}
        {...props}
      >
        {/* 注册步骤：按系统设置动态显示（关掉邮箱验证/OAuth 后步骤自动减少） */}
        {stepKeys.length > 1 ? (
          <ol className='mb-1 list-none'>
            {stepKeys.map((key, i) => {
              const title = pick(
                  [
                    [
                      key === 'form' && emailVerificationRequired,
                      t('Step 1 · Email verification'),
                    ],
                    [key === 'form', t('Step 1 · Account')],
                    [key === 'oauth', t('Step 2 · Third-party account')],
                    [key === 'declaration', t('Step 3 · Identity declaration')],
                  ],
                  t('Create account')
                )
              const active = stepIndex === i
              const done = stepIndex > i
              let stepCircle = 'bg-muted text-muted-foreground'
              if (done) stepCircle = 'bg-primary text-primary-foreground'
              else if (active) {
                stepCircle = 'bg-primary/15 text-primary ring-1 ring-primary/40'
              }
              return (
                <li key={key} className='flex gap-3'>
                  <div className='flex flex-col items-center'>
                    <span
                      className={cn(
                        'flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold transition-colors',
                        stepCircle
                      )}
                    >
                      {done ? '✓' : i + 1}
                    </span>
                    {i < stepKeys.length - 1 ? (
                      <span
                        className={cn(
                          'mt-1 w-px flex-1',
                          done ? 'bg-primary/50' : 'bg-border'
                        )}
                      />
                    ) : null}
                  </div>
                  <div
                    className={cn(
                      'flex items-center text-sm',
                      i < stepKeys.length - 1 ? 'pb-4' : 'pb-0',
                      active || done
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground'
                    )}
                  >
                    {title}
                  </div>
                </li>
              )
            })}
          </ol>
        ) : null}
        {currentStep === 'form' && (
          <>
            {/* 邮箱白名单提醒（随系统设置变化） */}
            {emailWhitelist ? (
              <p className='text-muted-foreground text-xs leading-5'>
                {t(
                  'Only email addresses on the registration whitelist can sign up. Whitelist: {{list}}',
                  { list: emailWhitelist }
                )}
              </p>
            ) : null}
            {/* Username Field */}
            <FormField
              control={form.control}
              name='username'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Username')}</FormLabel>
                  <FormControl>
                    <Input placeholder={t('Enter your username')} {...field} />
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
                <FormItem>
                  <FormLabel>{t('Password')}</FormLabel>
                  <FormControl describedBy='sign-up-password-strength'>
                    <PasswordInput
                      placeholder={t('Enter password (8–128 characters)')}
                      autoComplete='new-password'
                      {...field}
                    />
                  </FormControl>
                  <PasswordStrength
                    id='sign-up-password-strength'
                    value={passwordValue}
                  />
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Confirm Password Field */}
            <FormField
              control={form.control}
              name='confirmPassword'
              render={({ field, fieldState }) => (
                <FormItem>
                  <FormLabel>{t('Confirm password')}</FormLabel>
                  <FormControl describedBy='sign-up-password-confirmation-status'>
                    <PasswordInput
                      placeholder={t('Confirm password')}
                      autoComplete='new-password'
                      {...field}
                    />
                  </FormControl>
                  <PasswordConfirmationStatus
                    id='sign-up-password-confirmation-status'
                    password={passwordValue}
                    confirmation={confirmationValue}
                    hasFieldError={!!fieldState.error}
                  />
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Email Verification Section */}
            {emailVerificationRequired && (
              <>
                {/* Email Field */}
                <FormField
                  control={form.control}
                  name='email'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t('Email (required for verification)')}
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t('name@example.com')}
                          type='email'
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {/* Verification Code Field */}
                <div className='flex items-end gap-2'>
                  <div className='flex-1'>
                    <Input
                      placeholder={t('Verification code')}
                      value={verificationCode}
                      onChange={(e) => setVerificationCode(e.target.value)}
                    />
                  </div>
                  <Button
                    variant='outline'
                    type='button'
                    disabled={
                      isLoading ||
                      isSendingCode ||
                      isActive ||
                      !emailValue ||
                      !turnstileReady
                    }
                    onClick={handleSendVerificationCode}
                  >
                    {verificationCodeAction}
                  </Button>
                </div>
              </>
            )}

            {/* Turnstile */}
            {isTurnstileEnabled && (
              <div className='mt-2'>
                <Turnstile
                  key={turnstileWidgetKey}
                  siteKey={turnstileSiteKey}
                  onVerify={setTurnstileToken}
                />
              </div>
            )}

            <LegalConsent
              status={status}
              checked={agreedToLegal}
              onCheckedChange={setAgreedToLegal}
              className='mt-1'
            />

            {/* 第 1 步按钮：下一步（仅校验邮箱，不建号） */}
            <Button
              type='submit'
              className='mt-2 w-full justify-center gap-2'
              disabled={
                isLoading ||
                (requiresLegalConsent && !agreedToLegal) ||
                !turnstileReady
              }
            >
              {isLoading ? <Loader2 className='h-4 w-4 animate-spin' /> : null}
              {t('Next')}
            </Button>
          </>
        )}

        {currentStep === 'oauth' && (
          <OAuthBindStep
            status={status}
            oauthRequired={oauthRequired}
            providers={prebindProviders}
            wechatAvailable={Boolean(status?.wechat_login)}
            prebindTicket={prebindTicket}
            prebindProvider={prebindProvider}
            preparedPrebind={preparedPrebind}
            prebinding={prebinding}
            onPrepare={handlePrebind}
            onComplete={completePrebind}
            onWeChatPrebind={handleWeChatPrebind}
            onOpenWeChatDialog={() => {
              setWechatDialogOpen(true)
              void loadWeChatQrCode()
            }}
            wechatPrebinding={wechatPrebinding}
            wechatScanError={wechatScanHint}
            onCancel={() => setPreparedPrebind(null)}
            onNext={goNextStep}
            onBack={goPrevStep}
          />
        )}

        <Dialog
          open={wechatDialogOpen}
          onOpenChange={(open) => {
            setWechatDialogOpen(open)
            if (!open) {
              setWechatScanState('')
              setWechatScanHint('')
              setWechatQrContent('')
              setWechatOtpId('')
            }
          }}
        >
          <DialogContent className='sm:max-w-sm'>
            <DialogHeader>
              <DialogTitle>{t('Bind WeChat')}</DialogTitle>
              <DialogDescription>
                {t('Open the app and scan to sign in')}
              </DialogDescription>
            </DialogHeader>
            {wechatQrContent ? (
              <div className='flex flex-col items-center gap-3'>
                <div className='relative'>
                  <QRCodeSVG
                    value={wechatQrContent}
                    size={176}
                    marginSize={1}
                    className='rounded-md border bg-white p-2'
                  />
                  {wechatScanState === 'verified' ? (
                    <div className='bg-background/85 absolute inset-0 flex items-center justify-center rounded-md'>
                      <span className='text-sm font-medium'>
                        {t('Scanned. Signing in…')}
                      </span>
                    </div>
                  ) : null}
                  {wechatScanState === 'rejected' ? (
                    <div className='bg-background/85 absolute inset-0 flex items-center justify-center rounded-md p-3 text-center'>
                      <span className='text-destructive text-sm'>
                        {wechatScanHint ||
                          t('Verification failed or cancelled')}
                      </span>
                    </div>
                  ) : null}
                </div>
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  className='h-6 gap-1 px-2 text-xs'
                  onClick={() => void loadWeChatQrCode()}
                  disabled={wechatScanState === 'loading' || wechatPrebinding}
                >
                  <RefreshCw className='h-3 w-3' />
                  {t('Refresh')}
                </Button>
              </div>
            ) : (
              <p className='text-muted-foreground text-sm'>
                {wechatScanState === 'loading'
                  ? t('Loading QR code…')
                  : wechatScanHint ||
                    t('QR code is not configured. Please contact support.')}
              </p>
            )}
          </DialogContent>
        </Dialog>

        {currentStep === 'declaration' && (
          <IdentityStep
            accepted={declarationAccepted}
            onAcceptedChange={setDeclarationAccepted}
            onNext={goNextStep}
            onBack={goPrevStep}
          />
        )}

        {currentStep === 'confirm' && (
          <ConfirmStep
            username={pendingForm?.username ?? ''}
            email={pendingForm?.email ?? ''}
            provider={prebindProvider}
            accepted={declarationAccepted}
            submitting={isLoading}
            onSubmit={createAccount}
            onBack={goPrevStep}
          />
        )}
      </form>
    </Form>
  )
}

type RewardTierItem = { completed: number; quota: number }

function parseRewardTierList(raw: unknown): RewardTierItem[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => ({
          completed: Number((item as RewardTierItem)?.completed) || 0,
          quota: Number((item as RewardTierItem)?.quota) || 0,
        }))
        .filter((item) => item.completed > 0)
    }
  } catch {
    /* ignore */
  }
  return []
}

/** Part 2 梯度奖励说明：展示「绑定 N 个账号 → 奖励额度」。 */
function RewardTiersHint(props: { status: unknown }) {
  const { t } = useTranslation()
  const s = props.status as Record<string, unknown> | undefined
  const data = s?.data as Record<string, unknown> | undefined
  const tiers = parseRewardTierList(
    s?.invitee_reward_tiers ?? data?.invitee_reward_tiers
  )
  if (tiers.length === 0) return null
  return (
    <div className='rounded-md border border-dashed p-3'>
      <div className='text-xs font-medium'>{t('Binding reward tiers')}</div>
      <ul className='text-muted-foreground mt-1 space-y-0.5 text-xs'>
        {tiers.map((tier) => (
          <li key={tier.completed}>
            {t('Bind {{count}} account(s) to earn {{quota}}', {
              count: tier.completed,
              quota: tier.quota,
            })}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 第 2 步：第三方账号绑定（独立页面）。 */
function OAuthBindStep(props: {
  status: unknown
  oauthRequired: boolean
  providers: Array<[string, string]>
  wechatAvailable: boolean
  prebindTicket: string
  prebindProvider: string
  preparedPrebind: { provider: string; state: string; url: string } | null
  prebinding: boolean
  onPrepare: (provider: string) => void | Promise<void>
  onComplete: () => void | Promise<void>
  onCancel: () => void
  onNext: () => void
  onBack: () => void
  /** spec243：微信扫码注册前预绑定 */
  onWeChatPrebind: (code: string) => void | Promise<void>
  onOpenWeChatDialog: () => void
  wechatPrebinding: boolean
  wechatScanError: string
}) {
  const { t } = useTranslation()
  const [attempted, setAttempted] = useState(false)
  const bound = Boolean(props.prebindTicket)
  return (
    <div className='space-y-4 border-t pt-4'>
      <div>
        <h4 className='text-sm font-semibold'>
          {t('Step 2 · Bind a third-party account')}
        </h4>
        <p className='text-muted-foreground text-xs leading-5'>
          {t(
            'Bind at least one of GitHub / Telegram / WeChat. Binding more accounts unlocks higher reward tiers.'
          )}
        </p>
      </div>
      <RewardTiersHint status={props.status} />

      {bound && (
        <p className='text-xs text-emerald-600'>
          {t('Bound {{provider}} successfully.', {
            provider:
              PROVIDER_LABEL[props.prebindProvider] ?? props.prebindProvider,
          })}
        </p>
      )}

      {!bound && props.preparedPrebind && (
        <div className='space-y-2'>
          <Button
            type='button'
            className='w-full'
            disabled={props.prebinding}
            onClick={() => void props.onComplete()}
          >
            {props.prebinding ? (
              <Loader2 className='mr-1 h-3.5 w-3.5 animate-spin' />
            ) : null}
            {t('Continue binding {{provider}}', {
              provider:
                PROVIDER_LABEL[props.preparedPrebind.provider] ??
                props.preparedPrebind.provider,
            })}
          </Button>
          <Button
            type='button'
            variant='outline'
            className='w-full'
            disabled={props.prebinding}
            onClick={props.onCancel}
          >
            {t('Cancel')}
          </Button>
        </div>
      )}

      {!bound && !props.preparedPrebind && props.wechatAvailable && (
        <div className='flex flex-col gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={props.wechatPrebinding}
            onClick={() => {
              props.onOpenWeChatDialog()
            }}
          >
            {props.wechatPrebinding ? (
              <Loader2 className='mr-1 h-3.5 w-3.5 animate-spin' />
            ) : null}
            {t('Bind WeChat by scanning the QR code')}
          </Button>
          {props.wechatScanError ? (
            <p className='text-destructive text-xs leading-5'>
              {props.wechatScanError}
            </p>
          ) : null}
        </div>
      )}

      {!bound && !props.preparedPrebind && props.providers.length > 0 && (
        <div className='flex flex-col gap-2'>
          {props.providers.map(([key, label]) => (
            <Button
              key={key}
              type='button'
              variant='outline'
              disabled={props.prebinding}
              onClick={() => void props.onPrepare(key)}
            >
              {props.prebinding ? (
                <Loader2 className='mr-1 h-3.5 w-3.5 animate-spin' />
              ) : null}
              {t('Bind {{provider}}', { provider: label })}
            </Button>
          ))}
        </div>
      )}

      {!bound && !props.preparedPrebind && props.providers.length === 0 && (
        <p className='text-destructive text-xs leading-5'>
          {t(
            'No third-party login method is available yet. Please contact the administrator.'
          )}
        </p>
      )}

      {props.oauthRequired && !bound && attempted && (
        <p className='text-destructive text-xs'>
          {t('Please bind at least one account to continue.')}
        </p>
      )}

      <div className='flex gap-2'>
        <Button
          type='button'
          variant='outline'
          className='flex-1'
          onClick={props.onBack}
        >
          {t('Back')}
        </Button>
        <Button
          type='button'
          className='flex-1'
          onClick={() => {
            if (props.oauthRequired && !bound) {
              setAttempted(true)
              return
            }
            props.onNext()
          }}
        >
          {t('Next')}
        </Button>
      </div>
    </div>
  )
}

/** 第 3 步：非中国大陆用户身份声明。 */
function IdentityStep(props: {
  accepted: boolean
  onAcceptedChange: (value: boolean) => void
  onNext: () => void
  onBack: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className='space-y-4 border-t pt-4'>
      <div>
        <h4 className='text-sm font-semibold'>
          {t('Step 3 · Identity declaration')}
        </h4>
        <p className='text-muted-foreground text-xs leading-5'>
          {t(
            'Confirm that you are not located in mainland China. This declaration is recorded on your account.'
          )}
        </p>
      </div>
      <label className='flex items-start gap-2.5 text-sm'>
        <input
          type='checkbox'
          checked={props.accepted}
          onChange={(e) => props.onAcceptedChange(e.target.checked)}
          className='mt-1 h-4 w-4'
        />
        <span className='text-muted-foreground leading-5'>
          {t(
            'I declare that I am not located in mainland China and will comply with the applicable laws and regulations.'
          )}
        </span>
      </label>
      <div className='flex gap-2'>
        <Button
          type='button'
          variant='outline'
          className='flex-1'
          onClick={props.onBack}
        >
          {t('Back')}
        </Button>
        <Button
          type='button'
          className='flex-1'
          disabled={!props.accepted}
          onClick={props.onNext}
        >
          {t('Next')}
        </Button>
      </div>
    </div>
  )
}

/** 第 4 步：确认信息并建立账户。 */
function ConfirmStep(props: {
  username: string
  email: string
  provider: string
  accepted: boolean
  submitting: boolean
  onSubmit: () => void | Promise<void>
  onBack: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className='space-y-4 border-t pt-4'>
      <div>
        <h4 className='text-sm font-semibold'>
          {t('Step 4 · Create account')}
        </h4>
        <p className='text-muted-foreground text-xs leading-5'>
          {t('Review the information below, then create your account.')}
        </p>
      </div>
      <dl className='space-y-1.5 rounded-md border p-3 text-xs'>
        <div className='flex justify-between gap-3'>
          <dt className='text-muted-foreground'>{t('Username')}</dt>
          <dd className='truncate font-medium'>{props.username}</dd>
        </div>
        <div className='flex justify-between gap-3'>
          <dt className='text-muted-foreground'>{t('Email')}</dt>
          <dd className='truncate font-medium'>{props.email || '—'}</dd>
        </div>
        <div className='flex justify-between gap-3'>
          <dt className='text-muted-foreground'>{t('Third-party account')}</dt>
          <dd className='font-medium'>
            {props.provider
              ? (PROVIDER_LABEL[props.provider] ?? props.provider)
              : '—'}
          </dd>
        </div>
        <div className='flex justify-between gap-3'>
          <dt className='text-muted-foreground'>{t('Identity declaration')}</dt>
          <dd className='font-medium'>
            {props.accepted ? t('Confirmed') : t('Not confirmed')}
          </dd>
        </div>
      </dl>
      <div className='flex gap-2'>
        <Button
          type='button'
          variant='outline'
          className='flex-1'
          disabled={props.submitting}
          onClick={props.onBack}
        >
          {t('Back')}
        </Button>
        <Button
          type='button'
          className='flex-1'
          disabled={props.submitting}
          onClick={() => void props.onSubmit()}
        >
          {props.submitting ? (
            <Loader2 className='mr-1 h-3.5 w-3.5 animate-spin' />
          ) : null}
          {t('Create account')}
        </Button>
      </div>
    </div>
  )
}
