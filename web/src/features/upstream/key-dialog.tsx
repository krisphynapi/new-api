/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { Check, Copy, KeyRound, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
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
  type UpstreamAccountType,
  type UpstreamGroup,
  type UpstreamKey,
  type UpstreamKeyPatch,
  type UpstreamKeyPayload,
} from './api'
import { formatQuota, formatUsd, toNumber } from './format'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  accountId: number
  accountType: UpstreamAccountType
  quotaUnit: number
  groups: UpstreamGroup[]
  keyData?: UpstreamKey | null
  onSaved: (created?: UpstreamKey) => void
}

function splitList(value: string): string[] {
  return value
    .split(/[\s,，;；\n]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function toDatetimeLocal(value: unknown): string {
  const num = toNumber(value)
  if (num === null || num <= 0) return ''
  const date = new Date((num < 1e12 ? num * 1000 : num))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function UpstreamKeyDialog({
  open,
  onOpenChange,
  accountId,
  accountType,
  quotaUnit,
  groups,
  keyData,
  onSaved,
}: Props) {
  const { t } = useTranslation()
  const isEdit = Boolean(keyData?.id)
  const isAggregator = accountType === 'aggregator'
  const [name, setName] = useState('')
  const [groupId, setGroupId] = useState('')
  const [unlimited, setUnlimited] = useState(false)
  const [quota, setQuota] = useState('')
  const [expires, setExpires] = useState('')
  const [rate5h, setRate5h] = useState('')
  const [rate1d, setRate1d] = useState('')
  const [rate7d, setRate7d] = useState('')
  const [modelLimits, setModelLimits] = useState('')
  const [ipWhitelist, setIpWhitelist] = useState('')
  const [ipBlacklist, setIpBlacklist] = useState('')
  const [saving, setSaving] = useState(false)
  const [createdKey, setCreatedKey] = useState<UpstreamKey | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open) return
    setCreatedKey(null)
    setCopied(false)
    setName(keyData?.name ?? '')
    setGroupId(
      keyData?.group_name ?? (keyData?.group_id != null ? String(keyData.group_id) : '')
    )
    setUnlimited(Boolean(keyData?.unlimited_quota))
    setQuota(
      keyData?.quota != null && keyData.quota !== '' ? String(keyData.quota) : ''
    )
    setExpires(toDatetimeLocal(keyData?.expires_at))
    setRate5h(keyData?.rate_limit_5h != null ? String(keyData.rate_limit_5h) : '')
    setRate1d(keyData?.rate_limit_1d != null ? String(keyData.rate_limit_1d) : '')
    setRate7d(keyData?.rate_limit_7d != null ? String(keyData.rate_limit_7d) : '')
    setModelLimits(keyData?.model_limits ?? '')
    setIpWhitelist((keyData?.ip_whitelist ?? []).join(', '))
    setIpBlacklist((keyData?.ip_blacklist ?? []).join(', '))
  }, [open, keyData])

  const quotaPreview = useMemo(() => {
    const raw = toNumber(quota)
    if (raw === null) return ''
    if (quotaUnit <= 1) return t('Equivalent to {{amount}}', { amount: formatUsd(raw) })
    return t('Equivalent to {{amount}}', { amount: formatQuota(raw, quotaUnit) })
  }, [quota, quotaUnit, t])

  const resetClose = (next: boolean) => {
    if (saving) return
    onOpenChange(next)
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      toast.error(t('Please enter a key name'))
      return
    }
    const quotaNumber = quota.trim() === '' ? null : toNumber(quota)
    if (quota.trim() !== '' && (quotaNumber === null || quotaNumber < 0)) {
      toast.error(t('Quota must be a non-negative number'))
      return
    }
    const expiresAt = expires ? Math.floor(new Date(expires).getTime() / 1000) : null
    if (expires && (!expiresAt || expiresAt <= Math.floor(Date.now() / 1000))) {
      toast.error(t('Expiry time must be in the future'))
      return
    }
    const rateValue = (v: string) => (v.trim() === '' ? null : toNumber(v))
    const ipWhitelistList = splitList(ipWhitelist)
    const ipBlacklistList = splitList(ipBlacklist)
    setSaving(true)
    try {
      let res
      if (keyData?.id) {
        const patch: UpstreamKeyPatch = {
          name: name.trim(),
          model_limits: modelLimits.trim(),
          ip_whitelist: ipWhitelistList,
          ip_blacklist: ipBlacklistList,
        }
        if (groupId && !isAggregator) {
          const matched = groups.find(
            (g) => String(g.id) === groupId || g.name === groupId
          )
          patch.group_id = matched ? matched.id : groupId
        }
        if (!isAggregator) {
          if (unlimited) patch.quota = -1
          else if (quotaNumber !== null) patch.quota = quotaNumber
        } else if (quotaNumber !== null) {
          patch.quota = quotaNumber
        }
        if (expiresAt) patch.expires_at = expiresAt
        if (rateValue(rate5h) !== null) patch.rate_limit_5h = rateValue(rate5h)
        if (rateValue(rate1d) !== null) patch.rate_limit_1d = rateValue(rate1d)
        if (rateValue(rate7d) !== null) patch.rate_limit_7d = rateValue(rate7d)
        res = await updateUpstreamKey(accountId, keyData.id, patch)
        if (!res?.success) throw new Error(res?.message || t('Failed to save the key'))
        toast.success(t('Key updated'))
        onSaved()
        onOpenChange(false)
      } else {
        const payload: UpstreamKeyPayload = {
          name: name.trim(),
          model_limits: modelLimits.trim(),
          ip_whitelist: ipWhitelistList,
          ip_blacklist: ipBlacklistList,
        }
        if (groupId && !isAggregator) {
          const matched = groups.find(
            (g) => String(g.id) === groupId || g.name === groupId
          )
          payload.group_id = matched ? matched.id : groupId
        }
        if (!isAggregator) {
          payload.unlimited_quota = unlimited
          if (!unlimited && quotaNumber !== null) payload.quota = quotaNumber
        } else if (quotaNumber !== null) {
          payload.quota = quotaNumber
        }
        if (expiresAt) payload.expires_at = expiresAt
        if (rateValue(rate5h) !== null) payload.rate_limit_5h = rateValue(rate5h)
        if (rateValue(rate1d) !== null) payload.rate_limit_1d = rateValue(rate1d)
        if (rateValue(rate7d) !== null) payload.rate_limit_7d = rateValue(rate7d)
        res = await createUpstreamKey(accountId, payload)
        if (!res?.success) throw new Error(res?.message || t('Failed to create the key'))
        toast.success(t('Key created'))
        onSaved(res.data)
        if (res.data?.key) {
          setCreatedKey(res.data)
        } else {
          onOpenChange(false)
        }
      }
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } }; message?: string })
          ?.response?.data?.message ||
        (error as Error)?.message ||
        t('Failed to save the key')
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

  const copyCreated = async () => {
    if (!createdKey?.key) return
    try {
      await navigator.clipboard.writeText(createdKey.key)
      setCopied(true)
      toast.success(t('Copied'))
      setTimeout(() => setCopied(false), 1600)
    } catch {
      toast.error(t('Copy failed'))
    }
  }

  if (createdKey) {
    return (
      <Dialog open={open} onOpenChange={resetClose}>
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader className='text-start'>
            <DialogTitle className='flex items-center gap-2 text-base'>
              <span className='flex size-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'>
                <Check className='size-4' />
              </span>
              {t('Key created')}
            </DialogTitle>
            <DialogDescription>
              {t('Copy and store the key now; the upstream panel only shows a masked value afterwards.')}
            </DialogDescription>
          </DialogHeader>
          <div className='bg-muted/50 grid gap-2 rounded-lg border p-3'>
            <div className='text-muted-foreground text-xs'>{createdKey.name}</div>
            <div className='flex items-center gap-2'>
              <code className='min-w-0 flex-1 font-mono text-xs break-all select-all'>
                {createdKey.key}
              </code>
              <Button
                type='button'
                size='sm'
                variant='outline'
                className='h-8 shrink-0 gap-1.5'
                onClick={copyCreated}
              >
                {copied ? <Check className='size-3.5' /> : <Copy className='size-3.5' />}
                {t('Copy')}
              </Button>
            </div>
          </div>
          <DialogFooter>
            <Button type='button' className='h-9' onClick={() => onOpenChange(false)}>
              {t('Done')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={resetClose}>
      <DialogContent className='max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl'>
        <DialogHeader className='text-start'>
          <div className='flex items-center gap-2.5'>
            <span className='bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg'>
              <KeyRound className='size-4.5' />
            </span>
            <div className='min-w-0'>
              <DialogTitle className='text-base'>
                {isEdit ? t('Edit Key') : t('Create Key')}
              </DialogTitle>
              <DialogDescription className='text-xs'>
                {isEdit
                  ? t('Update the upstream key limits and routing settings.')
                  : t('Create a new API key on the upstream platform.')}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className='grid gap-4'>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='grid gap-1.5'>
              <Label htmlFor='key-name' className='text-xs font-medium'>
                {t('Key name')}
              </Label>
              <Input
                id='key-name'
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('e.g. production-traffic')}
                className='h-9'
              />
            </div>
            {groups.length > 0 && !isAggregator && (
              <div className='grid gap-1.5'>
                <Label className='text-xs font-medium'>{t('Group')}</Label>
                <Select value={groupId} onValueChange={(value) => setGroupId(value ?? '')}>
                  <SelectTrigger className='h-9 w-full'>
                    <SelectValue placeholder={t('Default group')} />
                  </SelectTrigger>
                  <SelectContent>
                    {groups.map((group) => (
                      <SelectItem key={String(group.id)} value={String(group.id)}>
                        {group.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <div className='grid gap-3 rounded-lg border p-3 sm:p-4'>
            <div className='flex items-center justify-between gap-3'>
              <div className='min-w-0'>
                <div className='text-sm font-medium'>{t('Quota & expiry')}</div>
                <div className='text-muted-foreground text-xs'>
                  {t('Leave quota empty to keep the upstream default.')}
                </div>
              </div>
              {!isAggregator && (
                <label className='flex shrink-0 cursor-pointer items-center gap-2 text-xs'>
                  <span className='text-muted-foreground'>{t('Unlimited')}</span>
                  <Switch checked={unlimited} onCheckedChange={setUnlimited} />
                </label>
              )}
            </div>
            <div className='grid gap-3 sm:grid-cols-2'>
              {!unlimited && (
                <div className='grid gap-1.5'>
                  <Label htmlFor='key-quota' className='text-xs font-medium'>
                    {t('Quota')}
                  </Label>
                  <Input
                    id='key-quota'
                    type='number'
                    min={0}
                    step='any'
                    inputMode='decimal'
                    value={quota}
                    onChange={(e) => setQuota(e.target.value)}
                    placeholder={isAggregator ? '10' : '500000'}
                    className='h-9'
                  />
                  {quotaPreview && (
                    <p className='text-muted-foreground text-[11px]'>{quotaPreview}</p>
                  )}
                </div>
              )}
              <div className='grid gap-1.5'>
                <Label htmlFor='key-expires' className='text-xs font-medium'>
                  {t('Expiry time')}
                </Label>
                <Input
                  id='key-expires'
                  type='datetime-local'
                  value={expires}
                  onChange={(e) => setExpires(e.target.value)}
                  className='h-9'
                />
                <p className='text-muted-foreground text-[11px]'>
                  {t('Leave empty for no expiry.')}
                </p>
              </div>
            </div>
          </div>

          <div className='grid gap-3 rounded-lg border p-3 sm:p-4'>
            <div>
              <div className='text-sm font-medium'>{t('Limits & access control')}</div>
              <div className='text-muted-foreground text-xs'>
                {t('Optional. Separate multiple items with commas or new lines.')}
              </div>
            </div>
            <div className='grid gap-3 sm:grid-cols-3'>
              <div className='grid gap-1.5'>
                <Label htmlFor='key-rate-5h' className='text-xs font-medium'>
                  {t('Limit per 5 hours')}
                </Label>
                <Input
                  id='key-rate-5h'
                  type='number'
                  min={0}
                  value={rate5h}
                  onChange={(e) => setRate5h(e.target.value)}
                  placeholder='—'
                  className='h-9'
                />
              </div>
              <div className='grid gap-1.5'>
                <Label htmlFor='key-rate-1d' className='text-xs font-medium'>
                  {t('Daily limit')}
                </Label>
                <Input
                  id='key-rate-1d'
                  type='number'
                  min={0}
                  value={rate1d}
                  onChange={(e) => setRate1d(e.target.value)}
                  placeholder='—'
                  className='h-9'
                />
              </div>
              <div className='grid gap-1.5'>
                <Label htmlFor='key-rate-7d' className='text-xs font-medium'>
                  {t('Weekly limit')}
                </Label>
                <Input
                  id='key-rate-7d'
                  type='number'
                  min={0}
                  value={rate7d}
                  onChange={(e) => setRate7d(e.target.value)}
                  placeholder='—'
                  className='h-9'
                />
              </div>
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='key-models' className='text-xs font-medium'>
                {t('Allowed models')}
              </Label>
              <Textarea
                id='key-models'
                value={modelLimits}
                onChange={(e) => setModelLimits(e.target.value)}
                placeholder={t('Empty allows all models')}
                rows={2}
                className='min-h-16 resize-y text-xs'
              />
            </div>
            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='grid gap-1.5'>
                <Label htmlFor='key-ip-white' className='text-xs font-medium'>
                  {t('IP whitelist')}
                </Label>
                <Input
                  id='key-ip-white'
                  value={ipWhitelist}
                  onChange={(e) => setIpWhitelist(e.target.value)}
                  placeholder='127.0.0.1, 10.0.0.0/8'
                  className='h-9 font-mono text-xs'
                />
              </div>
              <div className='grid gap-1.5'>
                <Label htmlFor='key-ip-black' className='text-xs font-medium'>
                  {t('IP blacklist')}
                </Label>
                <Input
                  id='key-ip-black'
                  value={ipBlacklist}
                  onChange={(e) => setIpBlacklist(e.target.value)}
                  placeholder='—'
                  className='h-9 font-mono text-xs'
                />
              </div>
            </div>
          </div>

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
              {isEdit ? t('Save changes') : t('Create Key')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
