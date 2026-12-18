/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import {
  Boxes,
  Eye,
  EyeOff,
  Globe,
  Link2,
  Loader2,
  Lock,
  Server,
  Sparkles,
  User,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'

import {
  createUpstreamAccount,
  updateUpstreamAccount,
  type UpstreamAccountDetail,
  type UpstreamAccountPayload,
  type UpstreamAccountType,
} from './api'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  account?: UpstreamAccountDetail | null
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
  onSaved,
}: Props) {
  const { t } = useTranslation()
  const isEdit = Boolean(account?.id)
  const [name, setName] = useState('')
  const [type, setType] = useState<'' | UpstreamAccountType>('')
  const [baseUrl, setBaseUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(account?.name ?? '')
    setType((account?.upstream_type as UpstreamAccountType) ?? '')
    setBaseUrl(account?.base_url ?? '')
    setUsername(account?.username ?? '')
    setPassword(account?.password ?? '')
    setShowPassword(false)
  }, [open, account])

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
    if (!username.trim() || !password) {
      toast.error(t('Please enter the upstream account and password'))
      return
    }
    const payload: UpstreamAccountPayload = {
      name: name.trim(),
      base_url: trimmedUrl,
      username: username.trim(),
      password,
    }
    if (type) payload.upstream_type = type
    setSaving(true)
    try {
      const res = account?.id
        ? await updateUpstreamAccount(account.id, payload)
        : await createUpstreamAccount(payload)
      if (!res?.success) {
        throw new Error(res?.message || t('Failed to save the account'))
      }
      toast.success(isEdit ? t('Account updated') : t('Account added'))
      onOpenChange(false)
      onSaved()
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } }; message?: string })
          ?.response?.data?.message ||
        (error as Error)?.message ||
        t('Failed to save the account')
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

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
                {isEdit ? t('Edit Upstream Account') : t('Add Upstream Account')}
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
              <Label className='text-xs font-medium'>{t('Platform type')}</Label>
              <Select
                value={type || '__auto__'}
                onValueChange={(value) =>
                  setType(value === '__auto__' ? '' : (value as UpstreamAccountType))
                }
              >
                <SelectTrigger className='h-9 w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TYPE_OPTIONS.map((option) => (
                    <SelectItem key={option.value || '__auto__'} value={option.value || '__auto__'}>
                      <span className='flex items-center gap-2'>
                        <option.icon className='text-muted-foreground size-3.5' />
                        {t(option.label)}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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

          <div className='grid gap-3'>
            <div className='grid gap-1.5'>
              <Label htmlFor='upstream-username' className='text-xs font-medium'>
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
              <Label htmlFor='upstream-password' className='text-xs font-medium'>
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
                  aria-label={showPassword ? t('Hide password') : t('Show password')}
                >
                  {showPassword ? <EyeOff className='size-3.5' /> : <Eye className='size-3.5' />}
                </button>
              </div>
            </div>
          </div>

          <DialogFooter className={cn('mt-1 gap-2 sm:gap-2')}>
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
