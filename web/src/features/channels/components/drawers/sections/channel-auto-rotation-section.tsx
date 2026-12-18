/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { RefreshCw, ShieldCheck, AlertTriangle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
  deleteUpstreamCredential,
  detectUpstreamConsole,
  getUpstreamCredential,
  saveUpstreamCredential,
  verifyUpstreamCredential,
  type UpstreamCredentialPayload,
  type UpstreamDetectionKind,
  type UpstreamDetectionResult,
} from '../../../api'

function detectionKindLabel(kind: UpstreamDetectionKind): string {
  switch (kind) {
    case 'newapi':
      return 'New API'
    case 'sub2api':
      return 'Sub2API'
    case 'oneapi':
      return 'OneAPI (New API compatible)'
    case 'aggregator':
      return 'Aggregator (鱼鱼 API / ShareLLM)'
    default:
      return 'Custom / modified'
  }
}

function detectionConfidenceVariant(confidence: string) {
  switch (confidence) {
    case 'high':
      return 'secondary' as const
    case 'medium':
      return 'warning' as const
    default:
      return 'outline' as const
  }
}

type Props = {
  channelId: number | null
  currentType: number
  currentBaseUrl: string
  sensitiveLocked: boolean
  onKeyFilled: (key: string) => void
}

const ROTATION_TYPES = [1, 59, 60]

export function ChannelAutoRotationSection(props: Props) {
  const { t } = useTranslation()
  const [upstreamType, setUpstreamType] = useState<'newapi' | 'sub2api'>('newapi')
  const [baseUrl, setBaseUrl] = useState(props.currentBaseUrl || '')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [rotateHours, setRotateHours] = useState(168)
  const [verifying, setVerifying] = useState(false)
  const [detecting, setDetecting] = useState(false)
  const [detection, setDetection] = useState<UpstreamDetectionResult | null>(null)
  const [verified, setVerified] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [keyName, setKeyName] = useState('')
  const [lastRotateAt, setLastRotateAt] = useState(0)

  useEffect(() => {
    let alive = true
    if (props.channelId == null) return
    getUpstreamCredential(props.channelId)
      .then((res) => {
        if (!alive || !res.success || !res.data) return
        const d = res.data
        if (!d.enabled) return
        if (d.upstream_type === 'sub2api') setUpstreamType('sub2api')
        else setUpstreamType('newapi')
        if (d.base_url) setBaseUrl(d.base_url)
        if (typeof d.username === 'string') setUsername(d.username)
        if (typeof d.password === 'string') setPassword(d.password)
        if (d.rotate_hours && d.rotate_hours > 0) setRotateHours(d.rotate_hours)
        if (d.key_id) setKeyName(d.key_id)
        if (d.last_rotate_at) setLastRotateAt(d.last_rotate_at)
        setVerified(true)
        setEnabled(true)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [props.channelId])

  if (!ROTATION_TYPES.includes(props.currentType)) return null

  const payload: UpstreamCredentialPayload = {
    channel_id: props.channelId ?? undefined,
    upstream_type: upstreamType,
    base_url: (baseUrl || props.currentBaseUrl || '').trim(),
    username: username.trim(),
    password,
    rotate_hours: rotateHours,
  }

  async function handleVerifyAndApply() {
    if (!payload.base_url || !payload.username || !payload.password) {
      toast.error(t('Please fill base URL, account and password'))
      return
    }
    setVerifying(true)
    setVerified(false)
    try {
      const res = await verifyUpstreamCredential(payload)
      if (!res.success || !res.data?.keys?.length) {
        toast.error(res.message || t('Verification failed'))
        return
      }
      const first = res.data.keys[0]
      if (first.key) {
        props.onKeyFilled(first.key)
      }
      setKeyName(first.name || first.id)
      setVerified(true)
      toast.success(t('Verified. First upstream key applied to this channel.'))
    } catch (e) {
      toast.error(t('Verification failed'))
    } finally {
      setVerifying(false)
    }
  }

  async function handleDetect() {
    if (!payload.base_url) {
      toast.error(t('Please fill the upstream base URL first'))
      return
    }
    setDetecting(true)
    setDetection(null)
    try {
      const res = await detectUpstreamConsole({
        base_url: payload.base_url,
        username: payload.username || undefined,
        password: payload.password || undefined,
      })
      if (!res.success || !res.data) {
        toast.error(res.message || t('Detection failed'))
        return
      }
      setDetection(res.data)
      if (res.data.kind === 'newapi' || res.data.kind === 'oneapi') {
        setUpstreamType('newapi')
      } else if (res.data.kind === 'sub2api') {
        setUpstreamType('sub2api')
      }
      if (res.data.authenticated) {
        toast.success(t(res.data.message))
      } else {
        toast.info(t(res.data.message))
      }
    } catch (e) {
      toast.error(t('Detection failed'))
    } finally {
      setDetecting(false)
    }
  }

  async function handleSaveRotation() {
    if (!props.channelId) {
      toast.error(t('Save the channel first, then configure rotation'))
      return
    }
    if (!verified) {
      toast.error(t('Verify credentials before saving rotation'))
      return
    }
    try {
      const res = await saveUpstreamCredential(props.channelId, payload)
      if (res.success) {
        setEnabled(true)
        toast.success(t('Auto rotation enabled'))
      } else {
        toast.error(res.message || t('Failed to save rotation'))
      }
    } catch (e) {
      toast.error(t('Failed to save rotation'))
    }
  }

  async function handleDisable() {
    if (!props.channelId) return
    try {
      const res = await deleteUpstreamCredential(props.channelId)
      if (res.success) {
        setEnabled(false)
        setVerified(false)
        toast.success(t('Auto rotation disabled'))
      } else {
        toast.error(res.message || t('Failed to save rotation'))
      }
    } catch (e) {
      toast.error(t('Failed to save rotation'))
    }
  }

  const statusPill = enabled ? (
    <span className='inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-600'>
      <ShieldCheck className='size-3.5' aria-hidden='true' />
      {t('Enabled')}
    </span>
  ) : (
    <span className='bg-muted text-muted-foreground inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium'>
      {t('Disabled')}
    </span>
  )

  return (
    <div className='space-y-4 rounded-lg border border-dashed border-border/70 p-4'>
      <div className='flex items-center justify-between gap-2'>
        <div className='flex items-center gap-2'>
          <RefreshCw className='size-4 text-muted-foreground' aria-hidden='true' />
          <span className='text-sm font-medium'>{t('Auto Key Rotation')}</span>
        </div>
        {statusPill}
      </div>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Log in to the upstream console with your account to auto-rotate its API key periodically. Credentials are encrypted at rest.'
        )}
      </p>
      <fieldset
        disabled={props.sensitiveLocked || verifying}
        className='space-y-3 disabled:opacity-60'
      >
        <div className='grid gap-3 sm:grid-cols-3'>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Upstream Type')}</Label>
            <Select
              value={upstreamType}
              onValueChange={(v) => setUpstreamType(v as 'newapi' | 'sub2api')}
            >
              <SelectTrigger className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='newapi'>New API</SelectItem>
                <SelectItem value='sub2api'>Sub2API</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Rotation Interval (hours)')}</Label>
            <Input
              type='number'
              min={0}
              value={rotateHours}
              onChange={(e) => setRotateHours(Number(e.target.value))}
            />
          </div>
          <div className='space-y-1'>
            <Label className='text-xs'>{t('Upstream Base URL')}</Label>
            <Input
              placeholder='https://example.com'
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </div>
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
        {verified && keyName && (
          <div className='flex items-center gap-2 text-xs text-emerald-600'>
            <ShieldCheck className='size-3.5' aria-hidden='true' />
            {t('Verified')}: {keyName}
          </div>
        )}
        {detection && (
          <div className='space-y-1.5 text-xs'>
            <div className='flex flex-wrap items-center gap-2'>
              <span className='text-muted-foreground'>{t('Detected type')}:</span>
              <Badge variant='outline'>
                {t(detectionKindLabel(detection.kind))}
              </Badge>
              <Badge variant={detectionConfidenceVariant(detection.confidence)}>
                {t(detection.confidence)}
              </Badge>
            </div>
            {detection.message && (
              <div className='text-muted-foreground'>{detection.message}</div>
            )}
            {detection.evidence.length > 0 && (
              <ul className='text-muted-foreground list-inside list-disc space-y-0.5'>
                {detection.evidence.map((ev) => (
                  <li key={ev}>{ev}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className='flex flex-wrap items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={handleDetect}
            disabled={detecting}
          >
            {detecting ? t('Detecting...') : t('Detect type')}
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={handleVerifyAndApply}
          >
            {verifying ? t('Verifying...') : t('Verify and apply key')}
          </Button>
          <Button
            type='button'
            variant='secondary'
            size='sm'
            disabled={!props.channelId || !verified}
            onClick={handleSaveRotation}
          >
            {enabled ? t('Update configuration') : t('Enable auto rotation')}
          </Button>
          {enabled && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='text-destructive'
              onClick={handleDisable}
            >
              {t('Disable')}
            </Button>
          )}
        </div>
        {!props.channelId && (
          <div className='flex items-start gap-1.5 text-xs text-amber-600'>
            <AlertTriangle className='mt-0.5 size-3.5 shrink-0' aria-hidden='true' />
            {t('Save this channel first; auto rotation can be enabled afterwards.')}
          </div>
        )}
        {enabled && lastRotateAt > 0 && (
          <p className='text-muted-foreground text-xs'>
            {t('Last rotated at')}: {new Date(lastRotateAt * 1000).toLocaleString()}
          </p>
        )}
      </fieldset>
    </div>
  )
}
