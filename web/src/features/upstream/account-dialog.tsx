/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import {
  Bookmark,
  Boxes,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Server,
  ShieldAlert,
  Sparkles,
  User,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  createUpstreamAccount,
  getUpstreamLoginConfig,
  updateUpstreamAccount,
  type UpstreamAccountDetail,
  type UpstreamAccountPayload,
  type UpstreamAccountType,
  type UpstreamAuthType,
} from './api'
import {
  buildUpstreamCaptureBookmarklet,
  type UpstreamTokenCapture,
} from './token-capture'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  account?: UpstreamAccountDetail | null
  capture?: UpstreamTokenCapture | null
  onSaved: () => void
}

const TYPE_OPTIONS: Array<{
  value: '' | UpstreamAccountType
  label: string
  icon: typeof Server
}> = [
  { value: '', label: 'Auto detect', icon: Sparkles },
  { value: 'newapi', label: 'New API', icon: Server },
  { value: 'oneapi', label: 'OneAPI', icon: Server },
  { value: 'sub2api', label: 'Sub2API', icon: Boxes },
  { value: 'aggregator', label: 'Aggregator Platform', icon: Globe },
]

export function UpstreamAccountDialog({
  open,
  onOpenChange,
  account,
  capture,
  onSaved,
}: Props) {
  const { t } = useTranslation()
  const isEdit = Boolean(account?.id)
  const [name, setName] = useState('')
  const [type, setType] = useState<'' | UpstreamAccountType>('')
  const [baseUrl, setBaseUrl] = useState('')
  const [authType, setAuthType] = useState<UpstreamAuthType>('password')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [accessToken, setAccessToken] = useState('')
  const [sessionCookie, setSessionCookie] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showAccessToken, setShowAccessToken] = useState(false)
  const [turnstileBlocked, setTurnstileBlocked] = useState(false)
  const [saving, setSaving] = useState(false)
  const bookmarkRef = useRef<HTMLAnchorElement | null>(null)

  const captureBookmarklet = useMemo(
    () =>
      buildUpstreamCaptureBookmarklet(
        typeof window !== 'undefined' ? window.location.origin : ''
      ),
    []
  )

  useEffect(() => {
    if (!open) return
    if (capture) {
      setName('')
      setType(capture.upstreamType ?? '')
      setBaseUrl(capture.baseUrl)
      setAuthType('token')
      setUsername(capture.username)
      setPassword('')
      setAccessToken(capture.accessToken)
      setSessionCookie('')
    } else {
      const nextAuth: UpstreamAuthType =
        account?.auth_type === 'token'
          ? 'token'
          : account?.auth_type === 'cookie'
            ? 'cookie'
            : 'password'
      setName(account?.name ?? '')
      setType((account?.upstream_type as UpstreamAccountType) ?? '')
      setBaseUrl(account?.base_url ?? '')
      setAuthType(nextAuth)
      setUsername(account?.username ?? '')
      setPassword(account?.password ?? '')
      setAccessToken(account?.access_token ?? '')
      setSessionCookie(account?.session_cookie ?? '')
    }
    setShowPassword(false)
    setShowAccessToken(false)
    setTurnstileBlocked(false)
  }, [open, account, capture])

  useEffect(() => {
    // The capture card only exists on the token tab, so re-run when the tab
    // changes as well as when the dialog opens.
    if (!open || authType !== 'token' || !bookmarkRef.current) return
    bookmarkRef.current.setAttribute('href', captureBookmarklet)
  }, [open, authType, captureBookmarklet])

  // Probe the upstream's public settings. Third-party Turnstile site keys are
  // restricted to the upstream's own hostname, so the widget cannot be
  // embedded in this panel; guide the admin to the access-token flow instead.
  useEffect(() => {
    if (!open || authType !== 'password') {
      setTurnstileBlocked(false)
      return
    }
    const trimmedUrl = baseUrl.trim().replace(/\/+$/, '')
    if (!/^https?:\/\//i.test(trimmedUrl)) {
      setTurnstileBlocked(false)
      return
    }
    let cancelled = false
    setTurnstileBlocked(false)
    const timer = window.setTimeout(async () => {
      try {
        const res = await getUpstreamLoginConfig({
          base_url: trimmedUrl,
          upstream_type: type || undefined,
        })
        if (cancelled) return
        const data = res?.success ? res.data : null
        setTurnstileBlocked(Boolean(data?.turnstile_enabled))
      } catch {
        if (!cancelled) setTurnstileBlocked(false)
      }
    }, 500)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, authType, baseUrl, type])

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmedUrl = baseUrl.trim().replace(/\/+$/, '')
    if (!trimmedUrl) {
      toast.error(t('Please enter the upstream site URL'))
      return
    }
    if (!/^https?:\/\//i.test(trimmedUrl)) {
      toast.error(t('URL must start with http:// or https://'))
      return
    }
    if (authType === 'token') {
      if (!accessToken.trim()) {
        toast.error(t('Please enter the upstream access token'))
        return
      }
    } else if (authType === 'cookie') {
      if (!sessionCookie.trim()) {
        toast.error(t('Please paste the upstream login session cookie'))
        return
      }
    } else {
      if (!username.trim() || !password) {
        toast.error(t('Please enter the upstream account and password'))
        return
      }
      if (turnstileBlocked) {
        toast.error(
          t(
            'This site requires Cloudflare verification, which cannot run here. Sign in on the upstream site and paste the session cookie, or use an access token instead.'
          )
        )
        return
      }
    }
    const payload: UpstreamAccountPayload = {
      name: name.trim(),
      base_url: trimmedUrl,
      auth_type: authType,
    }
    if (type) payload.upstream_type = type
    if (authType === 'token') {
      payload.access_token = accessToken.trim()
    } else if (authType === 'cookie') {
      payload.session_cookie = sessionCookie.trim()
    } else {
      payload.username = username.trim()
      payload.password = password
    }
    if (
      authType === 'token' &&
      capture &&
      accessToken.trim() === capture.accessToken &&
      capture.refreshToken
    ) {
      payload.refresh_token = capture.refreshToken
      if (capture.sessionExpiresAt > 0) {
        payload.session_expires_at = capture.sessionExpiresAt
      }
    }
    setSaving(true)
    try {
      const res = account?.id
        ? await updateUpstreamAccount(account.id, payload)
        : await createUpstreamAccount(payload)
      const failure = res as typeof res & { turnstile_required?: boolean }
      if (!failure?.success) {
        const message = failure?.message || t('Failed to save the account')
        if (failure?.turnstile_required || /turnstile|captcha/i.test(message)) {
          setTurnstileBlocked(true)
          throw new Error(
            t(
              'This site requires Cloudflare verification, which cannot run here. Sign in on the upstream site and paste the session cookie, or use an access token instead.'
            )
          )
        }
        throw new Error(message)
      }
      toast.success(isEdit ? t('Account updated') : t('Account added'))
      onOpenChange(false)
      onSaved()
    } catch (error) {
      const message =
        (
          error as {
            response?: { data?: { message?: string } }
            message?: string
          }
        )?.response?.data?.message ||
        (error as Error)?.message ||
        t('Failed to save the account')
      if (/turnstile|captcha/i.test(message)) {
        setTurnstileBlocked(true)
      }
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

  const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/, '')
  const upstreamSiteUrl =
    /^https?:\/\//i.test(trimmedBaseUrl) && type !== 'sub2api'
      ? `${trimmedBaseUrl}/security`
      : trimmedBaseUrl
  const showTurnstileBlocked = authType === 'password' && turnstileBlocked

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg'>
        <DialogHeader className='text-start'>
          <div className='flex items-center gap-2.5'>
            <span className='bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg'>
              <Globe className='size-4.5' />
            </span>
            <div className='min-w-0'>
              <DialogTitle className='text-base'>
                {isEdit
                  ? t('Edit Upstream Account')
                  : t('Add Upstream Account')}
              </DialogTitle>
              <DialogDescription className='text-xs'>
                {t(
                  'Connect an upstream site account to manage its profile, keys, models and usage.'
                )}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className='grid gap-4'>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='grid gap-1.5'>
              <Label htmlFor='upstream-name' className='text-xs font-medium'>
                {t('Display name')}
              </Label>
              <Input
                id='upstream-name'
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('Optional, defaults to the site host')}
                className='h-9'
              />
            </div>
            <div className='grid gap-1.5'>
              <Label className='text-xs font-medium'>
                {t('Platform type')}
              </Label>
              <Combobox
                aria-label={t('Platform type')}
                options={TYPE_OPTIONS.map((option) => ({
                  value: option.value || '__auto__',
                  label: t(option.label),
                  icon: (
                    <option.icon className='text-muted-foreground size-3.5' />
                  ),
                }))}
                value={type || '__auto__'}
                onValueChange={(value) =>
                  setType(
                    value === '__auto__' ? '' : (value as UpstreamAccountType)
                  )
                }
                className='h-9 w-full'
              />
            </div>
          </div>

          <div className='grid gap-1.5'>
            <Label htmlFor='upstream-url' className='text-xs font-medium'>
              {t('Site URL')}
            </Label>
            <div className='relative'>
              <Link2 className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
              <Input
                id='upstream-url'
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder='https://upstream.example.com'
                className='h-9 pl-8 font-mono text-xs sm:text-sm'
                autoComplete='url'
                inputMode='url'
              />
            </div>
            <p className='text-muted-foreground text-[11px] leading-relaxed'>
              {t(
                'Use the site origin without a trailing /v1 or /api path; the platform type is detected automatically.'
              )}
            </p>
          </div>

          <div className='bg-border/60 h-px' />

          <div className='grid gap-1.5'>
            <Label className='text-xs font-medium'>
              {t('Authentication method')}
            </Label>
            <div className='bg-muted grid grid-cols-3 gap-1 rounded-lg p-1'>
              <button
                type='button'
                onClick={() => setAuthType('password')}
                className={cn(
                  'flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors',
                  authType === 'password'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Lock className='size-3.5' />
                {t('Account & password')}
              </button>
              <button
                type='button'
                onClick={() => setAuthType('token')}
                className={cn(
                  'flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors',
                  authType === 'token'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <KeyRound className='size-3.5' />
                {t('Access token')}
              </button>
              <button
                type='button'
                onClick={() => setAuthType('cookie')}
                className={cn(
                  'flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors',
                  authType === 'cookie'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <ShieldAlert className='size-3.5' />
                {t('Login session')}
              </button>
            </div>
          </div>

          {authType === 'password' ? (
            <div className='grid gap-3'>
              <div className='grid gap-1.5'>
                <Label
                  htmlFor='upstream-username'
                  className='text-xs font-medium'
                >
                  {t('Account')}
                </Label>
                <div className='relative'>
                  <User className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
                  <Input
                    id='upstream-username'
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t('Username or email')}
                    className='h-9 pl-8'
                    autoComplete='username'
                  />
                </div>
              </div>
              <div className='grid gap-1.5'>
                <Label
                  htmlFor='upstream-password'
                  className='text-xs font-medium'
                >
                  {t('Password')}
                </Label>
                <div className='relative'>
                  <Lock className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
                  <Input
                    id='upstream-password'
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('Upstream login password')}
                    className='h-9 pr-9 pl-8'
                    autoComplete='current-password'
                  />
                  <button
                    type='button'
                    onClick={() => setShowPassword((prev) => !prev)}
                    className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 absolute top-1/2 right-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none'
                    aria-label={
                      showPassword ? t('Hide password') : t('Show password')
                    }
                  >
                    {showPassword ? (
                      <EyeOff className='size-3.5' />
                    ) : (
                      <Eye className='size-3.5' />
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : authType === 'token' ? (
            <div className='grid gap-1.5'>
              <Label
                htmlFor='upstream-access-token'
                className='text-xs font-medium'
              >
                {t('Access token')}
              </Label>
              <div className='relative'>
                <KeyRound className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
                <Input
                  id='upstream-access-token'
                  type={showAccessToken ? 'text' : 'password'}
                  value={accessToken}
                  onChange={(e) => setAccessToken(e.target.value)}
                  placeholder={t(
                    'Paste an access token from the upstream console'
                  )}
                  className='h-9 pr-9 pl-8 font-mono text-xs'
                  autoComplete='off'
                />
                <button
                  type='button'
                  onClick={() => setShowAccessToken((prev) => !prev)}
                  className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 absolute top-1/2 right-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none'
                  aria-label={
                    showAccessToken ? t('Hide password') : t('Show password')
                  }
                >
                  {showAccessToken ? (
                    <EyeOff className='size-3.5' />
                  ) : (
                    <Eye className='size-3.5' />
                  )}
                </button>
              </div>
              <p className='text-muted-foreground text-[11px] leading-relaxed'>
                {t(
                  'Use a personal access token created in the upstream console (for New API: Security & Access). No password or Turnstile verification is needed.'
                )}
              </p>
              {capture && (
                <div className='mt-2 grid gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3'>
                  <div className='flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400'>
                    <CheckCircle2 className='size-3.5' />
                    {t('Login session captured from upstream')}
                  </div>
                  <p className='text-muted-foreground text-[11px] leading-relaxed'>
                    {t(
                      'Access token and refresh token were filled automatically. Review and save the account.'
                    )}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className='grid gap-1.5'>
              <Label
                htmlFor='upstream-session-cookie'
                className='text-xs font-medium'
              >
                {t('Session Cookie')}
              </Label>
              <div className='relative'>
                <ShieldAlert className='text-muted-foreground pointer-events-none absolute top-3 left-2.5 size-3.5' />
                <Textarea
                  id='upstream-session-cookie'
                  value={sessionCookie}
                  onChange={(e) => setSessionCookie(e.target.value)}
                  placeholder={t('Cookie: session=...\nNew-Api-User: ...')}
                  className='min-h-20 pl-8 font-mono text-xs'
                />
              </div>
              <p className='text-muted-foreground text-[11px] leading-relaxed'>
                {t(
                  'Log in to the upstream site in your browser first (complete Cloudflare verification), then open DevTools (F12) → Network, click any /api/user request and copy the entire Cookie request header here. For New API, also copy the New-Api-User header on a second line.'
                )}
              </p>
              <p className='text-muted-foreground text-[11px] leading-relaxed'>
                {t(
                  'The cookie is stored encrypted. When the upstream session expires, repeat these steps and paste a new Cookie header.'
                )}
              </p>
            </div>
          )}

          {authType === 'token' && (
            <div className='bg-muted/30 grid gap-2 rounded-lg border border-dashed p-3'>
              <div className='flex items-center gap-1.5 text-xs font-medium'>
                <Bookmark className='size-3.5' />
                {t(
                  'Sub2API has no access token page? Capture the browser login session instead.'
                )}
              </div>
              <p className='text-muted-foreground text-[11px] leading-relaxed'>
                {t(
                  '1. Open the upstream site and sign in there. 2. Drag the capture button to the bookmarks bar. 3. Click that bookmark on the upstream page to send the token back here.'
                )}
              </p>
              <div className='flex flex-wrap items-center gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={!/^https?:\/\//i.test(trimmedBaseUrl)}
                  onClick={() =>
                    window.open(trimmedBaseUrl, '_blank', 'noopener,noreferrer')
                  }
                  className='h-8 gap-1.5 text-xs'
                >
                  <ExternalLink className='size-3.5' />
                  {t('Open upstream site')}
                </Button>
                <a
                  ref={bookmarkRef}
                  draggable
                  onClick={(event) => {
                    event.preventDefault()
                    toast.info(
                      t(
                        'Drag this button to the bookmarks bar, then click it on the upstream page.'
                      )
                    )
                  }}
                  className='border-primary/40 bg-background hover:bg-accent inline-flex h-8 cursor-grab items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors'
                >
                  <Bookmark className='size-3.5' />
                  {t('Capture login token')}
                </a>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(captureBookmarklet)
                      toast.success(t('Copied capture script'))
                    } catch {
                      toast.error(t('Failed to copy capture script'))
                    }
                  }}
                  className='h-8 gap-1.5 text-xs'
                >
                  <Copy className='size-3.5' />
                  {t('Copy capture script')}
                </Button>
              </div>
              <p className='text-muted-foreground text-[11px] leading-relaxed'>
                {t(
                  'Captured sessions include a refresh token, so the account stays signed in automatically.'
                )}
              </p>
            </div>
          )}

          {showTurnstileBlocked && (
            <div className='grid gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3'>
              <div className='flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400'>
                <ShieldAlert className='size-3.5' />
                {t('Cloudflare verification required')}
              </div>
              <p className='text-muted-foreground text-[11px] leading-relaxed'>
                {t(
                  'The upstream Turnstile widget only works on its own domain, so it cannot be completed in this panel. Sign in on the upstream site, then either create an access token or copy the session Cookie from DevTools and paste it here.'
                )}
              </p>
              <p className='text-muted-foreground text-[11px] leading-relaxed'>
                {t(
                  'On the upstream site, open Security & Access → Access Tokens, create a token, then paste it here.'
                )}
              </p>
              <div className='flex flex-wrap gap-2 pt-0.5'>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={!/^https?:\/\//i.test(trimmedBaseUrl)}
                  onClick={() =>
                    window.open(
                      upstreamSiteUrl,
                      '_blank',
                      'noopener,noreferrer'
                    )
                  }
                  className='h-8 gap-1.5 text-xs'
                >
                  <ExternalLink className='size-3.5' />
                  {t('Open upstream site')}
                </Button>
                <Button
                  type='button'
                  size='sm'
                  onClick={() => setAuthType('cookie')}
                  className='h-8 text-xs'
                >
                  {t('Use login session Cookie')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => setAuthType('token')}
                  className='h-8 text-xs'
                >
                  {t('Use an access token')}
                </Button>
              </div>
            </div>
          )}

          <DialogFooter className='mt-1 gap-2 sm:gap-2'>
            <Button
              type='button'
              variant='outline'
              onClick={() => onOpenChange(false)}
              disabled={saving}
              className='h-9'
            >
              {t('Cancel')}
            </Button>
            <Button type='submit' disabled={saving} className='h-9 min-w-24'>
              {saving && <Loader2 className='size-3.5 animate-spin' />}
              {isEdit ? t('Save changes') : t('Add account')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
