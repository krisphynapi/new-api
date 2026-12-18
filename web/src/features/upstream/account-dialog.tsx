/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { Loader2 } from 'lucide-react'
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

const TYPE_OPTIONS: Array<{ value: '' | UpstreamAccountType; label: string }> = [
  { value: '', label: 'Auto detect' },
  { value: 'newapi', label: 'New API' },
  { value: 'oneapi', label: 'OneAPI (New API compatible)' },
  { value: 'sub2api', label: 'Sub2API' },
  { value: 'aggregator', label: 'Aggregator (鱼鱼 API / ShareLLM)' },
]

export function UpstreamAccountDialog({ open, onOpenChange, account, onSaved }: Props) {
  const { t } = useTranslation()
  const editing = Boolean(account)
  const [name, setName] = useState('')
  const [type, setType] = useState<'' | UpstreamAccountType>('')
  const [baseUrl, setBaseUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(account?.name ?? '')
    setType((account?.upstream_type ?? '') as '' | UpstreamAccountType)
    setBaseUrl(account?.base_url ?? '')
    setUsername(account?.username ?? '')
    setPassword(account?.password ?? '')
  }, [open, account])

  async function handleSubmit() {
    if (!baseUrl.trim() || !username.trim() || password === '') {
      toast.error(t('Please fill base URL, account and password'))
      return
    }
    const payload: UpstreamAccountPayload = {
      name: name.trim() || undefined,
      upstream_type: type || undefined,
      base_url: baseUrl.trim(),
      username: username.trim(),
      password,
    }
    setSubmitting(true)
    try {
      const res = account
        ? await updateUpstreamAccount(account.id, payload)
        : await createUpstreamAccount(payload)
      if (!res.success) {
        toast.error(res.message || t('Save failed'))
        return
      }
      toast.success(t('Saved'))
      onOpenChange(false)
      onSaved()
    } catch {
      toast.error(t('Save failed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>
            {editing ? t('Edit Upstream Account') : t('Add Upstream Account')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'Save the upstream console credentials; the admin console proxies account and key management through them.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className='space-y-3'>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Name')}</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('Display name')}
            />
          </div>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Upstream Type')}</Label>
            <Select
              value={type}
              onValueChange={(v) => setType(v as '' | UpstreamAccountType)}
            >
              <SelectTrigger className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value || 'auto'} value={opt.value}>
                    {t(opt.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Upstream Base URL')}</Label>
            <Input
              placeholder='https://example.com'
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </div>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Account')}</Label>
              <Input
                autoComplete='off'
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Password')}</Label>
              <Input
                type='password'
                autoComplete='new-password'
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting && <Loader2 className='size-4 animate-spin' />}
            {editing ? t('Update') : t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
