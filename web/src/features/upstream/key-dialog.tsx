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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import {
  createUpstreamKey,
  updateUpstreamKey,
  type UpstreamGroup,
  type UpstreamKey,
  type UpstreamKeyPatch,
  type UpstreamKeyPayload,
} from './api'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  accountId: number
  groups: UpstreamGroup[]
  record?: UpstreamKey | null
  onSaved: () => void
}

function toList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

export function UpstreamKeyDialog({ open, onOpenChange, accountId, groups, record, onSaved }: Props) {
  const { t } = useTranslation()
  const editing = Boolean(record)
  const [name, setName] = useState('')
  const [groupId, setGroupId] = useState<string>('')
  const [unlimited, setUnlimited] = useState(false)
  const [quota, setQuota] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [whitelist, setWhitelist] = useState('')
  const [blacklist, setBlacklist] = useState('')
  const [modelLimits, setModelLimits] = useState('')
  const [rate5h, setRate5h] = useState('')
  const [rate1d, setRate1d] = useState('')
  const [rate7d, setRate7d] = useState('')
  const [customKey, setCustomKey] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(record?.name ?? '')
    setGroupId(record?.group_id != null ? String(record.group_id) : '')
    setUnlimited(record?.unlimited_quota ?? false)
    setQuota(record?.quota != null ? String(record.quota) : '')
    setExpiresAt(record?.expires_at != null ? String(record.expires_at) : '')
    setWhitelist((record?.ip_whitelist ?? []).join(', '))
    setBlacklist((record?.ip_blacklist ?? []).join(', '))
    setModelLimits(record?.model_limits ?? '')
    setRate5h(record?.rate_limit_5h != null ? String(record.rate_limit_5h) : '')
    setRate1d(record?.rate_limit_1d != null ? String(record.rate_limit_1d) : '')
    setRate7d(record?.rate_limit_7d != null ? String(record.rate_limit_7d) : '')
    setCustomKey('')
  }, [open, record])

  function numeric(value: string): unknown {
    if (value.trim() === '') return undefined
    const num = Number(value)
    return Number.isFinite(num) ? num : value
  }

  async function handleSubmit() {
    if (!name.trim()) {
      toast.error(t('Key name is required'))
      return
    }
    setSubmitting(true)
    try {
      if (editing && record) {
        const patch: UpstreamKeyPatch = {
          name: name.trim(),
          group_id: groupId || undefined,
          ip_whitelist: toList(whitelist),
          ip_blacklist: toList(blacklist),
          quota: unlimited ? undefined : numeric(quota),
          expires_at: expiresAt || undefined,
          model_limits: modelLimits.trim(),
          rate_limit_5h: numeric(rate5h),
          rate_limit_1d: numeric(rate1d),
          rate_limit_7d: numeric(rate7d),
        }
        const res = await updateUpstreamKey(accountId, record.id, patch)
        if (!res.success) {
          toast.error(res.message || t('Save failed'))
          return
        }
      } else {
        const payload: UpstreamKeyPayload = {
          name: name.trim(),
          group_id: groupId || undefined,
          ip_whitelist: toList(whitelist),
          ip_blacklist: toList(blacklist),
          quota: unlimited ? undefined : numeric(quota),
          expires_at: expiresAt || undefined,
          model_limits: modelLimits.trim(),
          unlimited_quota: unlimited,
          rate_limit_5h: numeric(rate5h),
          rate_limit_1d: numeric(rate1d),
          rate_limit_7d: numeric(rate7d),
          custom_key: customKey.trim() || undefined,
        }
        const res = await createUpstreamKey(accountId, payload)
        if (!res.success) {
          toast.error(res.message || t('Save failed'))
          return
        }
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
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{editing ? t('Edit Key') : t('Create Key')}</DialogTitle>
          <DialogDescription>
            {t('Create or update an API key on the upstream console.')}
          </DialogDescription>
        </DialogHeader>
        <div className='space-y-3'>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Key Name')}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Group')}</Label>
              <Select value={groupId} onValueChange={(v) => setGroupId(v ?? '')}>
                <SelectTrigger className='w-full'>
                  <SelectValue placeholder={t('Default group')} />
                </SelectTrigger>
                <SelectContent>
                  {groups.map((g) => (
                    <SelectItem key={String(g.id)} value={String(g.id)}>
                      {g.name || String(g.id)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
            <Label className='text-xs'>{t('Unlimited quota')}</Label>
            <Switch checked={unlimited} onCheckedChange={setUnlimited} />
          </div>

          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Quota')}</Label>
              <Input
                type='number'
                min={0}
                disabled={unlimited}
                value={quota}
                onChange={(e) => setQuota(e.target.value)}
              />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Expires At')}</Label>
              <Input
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                placeholder={t('Timestamp or datetime')}
              />
            </div>
          </div>

          <div className='space-y-1'>
            <Label className='text-xs'>{t('Model Limits')}</Label>
            <Input
              value={modelLimits}
              onChange={(e) => setModelLimits(e.target.value)}
              placeholder={t('Comma-separated model names')}
            />
          </div>

          <div className='space-y-1'>
            <Label className='text-xs'>{t('IP Whitelist')}</Label>
            <Textarea
              rows={2}
              value={whitelist}
              onChange={(e) => setWhitelist(e.target.value)}
              placeholder={t('Comma-separated IP addresses')}
            />
          </div>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('IP Blacklist')}</Label>
            <Textarea
              rows={2}
              value={blacklist}
              onChange={(e) => setBlacklist(e.target.value)}
              placeholder={t('Comma-separated IP addresses')}
            />
          </div>

          <div className='grid gap-3 sm:grid-cols-3'>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Rate Limit 5h')}</Label>
              <Input value={rate5h} onChange={(e) => setRate5h(e.target.value)} />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Rate Limit 1d')}</Label>
              <Input value={rate1d} onChange={(e) => setRate1d(e.target.value)} />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Rate Limit 7d')}</Label>
              <Input value={rate7d} onChange={(e) => setRate7d(e.target.value)} />
            </div>
          </div>

          {!editing && (
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Custom Key')}</Label>
              <Input
                value={customKey}
                onChange={(e) => setCustomKey(e.target.value)}
                placeholder={t('Optional custom key prefix')}
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting && <Loader2 className='size-4 animate-spin' />}
            {editing ? t('Update') : t('Create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
