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
import { HardHat, ShieldAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  SideDrawerSection,
  SideDrawerSectionHeader,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

import type { ApiKeyFormValues } from '../lib/api-key-form'
import {
  CACHE_PROBE_MAX_HEIGHT,
  CACHE_PROBE_SLOT_COUNT,
  cacheProbeHeight,
  cacheProbeTone,
  fillCacheProbeSlots,
  splitGuardDuration,
  type CacheProbeTone,
} from '../lib/monitor-visuals'
import type { TokenMonitorCacheSample } from '../types'

interface ApiKeyMonitorSectionProps {
  triggeredRule?: string
  monitorStartedAt?: number
  cacheSamples?: TokenMonitorCacheSample[]
}

function MonitorSwitchItem(props: {
  name: 'monitor_config.billing_enabled' | 'monitor_config.cache_enabled'
  label: string
  description: string
}) {
  const { t } = useTranslation()
  const { control } = useFormContext<ApiKeyFormValues>()
  return (
    <FormField
      control={control}
      name={props.name}
      render={({ field }) => (
        <FormItem className={sideDrawerSwitchItemClassName()}>
          <div className='flex flex-col gap-0.5'>
            <FormLabel className='text-sm'>{t(props.label)}</FormLabel>
            <FormDescription className='text-xs'>
              {t(props.description)}
            </FormDescription>
          </div>
          <FormControl>
            <Switch
              checked={!!field.value}
              onCheckedChange={field.onChange}
              aria-label={t(props.label)}
            />
          </FormControl>
        </FormItem>
      )}
    />
  )
}

function MonitorNumberField(props: {
  name:
    | 'monitor_config.billing_window_n'
    | 'monitor_config.billing_max_high'
    | 'monitor_config.billing_threshold_usd'
    | 'monitor_config.cache_window_n'
    | 'monitor_config.cache_max_low'
    | 'monitor_config.cache_hit_threshold_percent'
  label: string
  min: number
  step?: number
  integer?: boolean
}) {
  const { t } = useTranslation()
  const { control } = useFormContext<ApiKeyFormValues>()
  return (
    <FormField
      control={control}
      name={props.name}
      render={({ field }) => (
        <FormItem className='min-w-0'>
          <FormLabel className='text-xs leading-5'>{t(props.label)}</FormLabel>
          <FormControl>
            <Input
              {...field}
              type='number'
              min={props.min}
              step={props.step ?? (props.integer ? 1 : 0.01)}
              inputMode={props.integer ? 'numeric' : 'decimal'}
              onChange={(event) => {
                const parsed = props.integer
                  ? Number.parseInt(event.target.value, 10) || 0
                  : Number.parseFloat(event.target.value) || 0
                field.onChange(parsed)
              }}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

function guardianDurationLabel(
  elapsedSeconds: number,
  t: (key: string, options?: Record<string, unknown>) => string
) {
  if (elapsedSeconds < 60) return t('Less than 1 min')
  const { days, hours, minutes } = splitGuardDuration(elapsedSeconds)
  if (days > 0) return t('{{days}}d {{hours}}h', { days, hours })
  if (hours > 0) return t('{{hours}}h {{minutes}}m', { hours, minutes })
  return t('{{minutes}}m', { minutes })
}

/** Tiny worker mascot that shows how long billing monitoring has guarded the key. */
function MonitorGuardianBadge(props: { active: boolean; startedAt?: number }) {
  const { t } = useTranslation()
  const { active, startedAt } = props
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))

  useEffect(() => {
    if (!active || !startedAt) return
    setNow(Math.floor(Date.now() / 1000))
    const timer = setInterval(() => {
      setNow(Math.floor(Date.now() / 1000))
    }, 60_000)
    return () => clearInterval(timer)
  }, [active, startedAt])

  let status = t('Guardian is off')
  if (active) {
    status =
      startedAt && startedAt > 0
        ? t('Guarding you for {{duration}}', {
            duration: guardianDurationLabel(
              Math.max(0, now - startedAt),
              t as (key: string, options?: Record<string, unknown>) => string
            ),
          })
        : t('Starts guarding after saving')
  }

  return (
    <div
      role='status'
      className={cn(
        'flex items-center gap-2.5 rounded-lg border px-2.5 py-2',
        active ? 'border-emerald-500/25 bg-emerald-500/[0.06]' : 'bg-muted/30'
      )}
    >
      <span
        aria-hidden='true'
        className={cn(
          'inline-flex size-7 shrink-0 items-center justify-center rounded-full',
          active
            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            : 'bg-muted text-muted-foreground'
        )}
      >
        <HardHat className='size-4' />
      </span>
      <div className='min-w-0 text-xs leading-4'>
        <div className='font-medium'>{t('Guardian worker')}</div>
        <div className='text-muted-foreground tabular-nums'>{status}</div>
      </div>
    </div>
  )
}

const PROBE_BAR_CLASSES: Record<CacheProbeTone, string> = {
  green: 'bg-emerald-500/80',
  yellow: 'bg-amber-400/90',
  red: 'bg-red-500/80',
}
const PROBE_DOT_CLASSES: Record<CacheProbeTone, string> = {
  green: 'bg-emerald-500',
  yellow: 'bg-amber-400',
  red: 'bg-red-500',
}
const PROBE_TEXT_CLASSES: Record<CacheProbeTone, string> = {
  green: 'text-emerald-600 dark:text-emerald-400',
  yellow: 'text-amber-600 dark:text-amber-400',
  red: 'text-red-600 dark:text-red-400',
}

/** Mini probe strip: bar height tracks cache hit rate, color follows 85/75 bands. */
function CacheHitProbe(props: {
  active: boolean
  samples?: TokenMonitorCacheSample[]
}) {
  const { t } = useTranslation()
  const { active } = props
  const samples = props.samples ?? []
  const slots = fillCacheProbeSlots(samples, CACHE_PROBE_SLOT_COUNT)
  const latest = samples.length > 0 ? samples[samples.length - 1] : null
  const latestTone = latest ? cacheProbeTone(latest.rate) : null

  return (
    <div className='bg-muted/20 rounded-lg border p-2.5'>
      <div className='flex items-center justify-between gap-2'>
        <span className='text-muted-foreground text-[11px]'>
          {t('Recent cache hit-rate probes')}
        </span>
        {latest && latestTone ? (
          <span
            className={cn(
              'text-xs font-semibold tabular-nums',
              PROBE_TEXT_CLASSES[latestTone]
            )}
          >
            {latest.rate.toFixed(1)}%
          </span>
        ) : (
          <span className='text-muted-foreground text-xs'>—</span>
        )}
      </div>
      <div
        role='img'
        aria-label={`${t('Recent cache hit rates')}: ${
          latest ? `${latest.rate.toFixed(1)}%` : t('No data')
        }`}
        className='mt-2 flex items-end gap-[3px]'
        style={{ height: `${CACHE_PROBE_MAX_HEIGHT}px` }}
      >
        {slots.map((sample, index) =>
          sample ? (
            <span
              // Probe slots are positional (oldest → newest), so index is the key.
              // eslint-disable-next-line react/no-array-index-key
              key={`cache-probe-${index}-${sample.at ?? ''}`}
              title={`${t('Cache hit rate')}: ${sample.rate.toFixed(1)}%`}
              className={cn(
                'w-[5px] rounded-sm transition-colors',
                PROBE_BAR_CLASSES[cacheProbeTone(sample.rate)]
              )}
              style={{ height: `${cacheProbeHeight(sample.rate)}px` }}
            />
          ) : (
            <span
              // eslint-disable-next-line react/no-array-index-key
              key={`cache-probe-empty-${index}`}
              title={t('No data')}
              className='bg-border h-1.5 w-[5px] rounded-sm'
            />
          )
        )}
      </div>
      {!active ? (
        <div className='text-muted-foreground mt-2 text-[11px]'>
          {t('Turn on cache monitoring to collect probes.')}
        </div>
      ) : samples.length === 0 ? (
        <div className='text-muted-foreground mt-2 text-[11px]'>
          {t('Waiting for the first reliable cache sample.')}
        </div>
      ) : null}
      <div className='text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]'>
        <span className='inline-flex items-center gap-1'>
          <span
            aria-hidden='true'
            className={cn('size-1.5 rounded-full', PROBE_DOT_CLASSES.green)}
          />
          {t('Green: 85% and above')}
        </span>
        <span className='inline-flex items-center gap-1'>
          <span
            aria-hidden='true'
            className={cn('size-1.5 rounded-full', PROBE_DOT_CLASSES.yellow)}
          />
          {t('Yellow: 75% to below 85%')}
        </span>
        <span className='inline-flex items-center gap-1'>
          <span
            aria-hidden='true'
            className={cn('size-1.5 rounded-full', PROBE_DOT_CLASSES.red)}
          />
          {t('Red: below 75%')}
        </span>
      </div>
    </div>
  )
}

export function ApiKeyMonitorSection(props: ApiKeyMonitorSectionProps) {
  const { t } = useTranslation()
  const { control } = useFormContext<ApiKeyFormValues>()
  const monitor = useWatch({ control, name: 'monitor_config' })
  const billingWindowN = monitor?.billing_window_n ?? 10
  const billingMaxHigh = monitor?.billing_max_high ?? 4
  const billingThreshold = monitor?.billing_threshold_usd ?? 1.5
  const cacheWindowN = monitor?.cache_window_n ?? 10
  const cacheMaxLow = monitor?.cache_max_low ?? 4
  const cacheThreshold = monitor?.cache_hit_threshold_percent ?? 50
  const billingActive = !!monitor?.billing_enabled
  const cacheActive = !!monitor?.cache_enabled

  let triggeredMessage = ''
  if (props.triggeredRule === 'both') {
    triggeredMessage = t(
      'This API key was disabled automatically because both monitoring rules were triggered.'
    )
  } else if (props.triggeredRule === 'usage_charge') {
    triggeredMessage = t(
      'This API key was disabled automatically by usage billing monitoring.'
    )
  } else if (props.triggeredRule === 'cache_hit_rate') {
    triggeredMessage = t(
      'This API key was disabled automatically by cache hit-rate monitoring.'
    )
  }

  return (
    <SideDrawerSection>
      <SideDrawerSectionHeader
        title={t('Auto-disable monitoring')}
        description={t(
          'Automatically disable this API key when enabled monitoring rules detect repeated anomalies. Applies to unlimited-quota keys as well.'
        )}
        icon={<ShieldAlert className='size-4' />}
        iconTone='warning'
      />
      {triggeredMessage ? (
        <div
          role='status'
          className='border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-xs leading-5'
        >
          {triggeredMessage}
        </div>
      ) : null}
      <p className='text-muted-foreground text-xs leading-5'>
        {t(
          'When both rules are enabled, the key is disabled only when both rules trigger. When only one rule is enabled, that rule alone decides. When both rules are disabled, neither rule will disable the key. Requests without reliable cache data (including requests with no input tokens) are not counted in the cache window. Changing either rule restarts the statistics.'
        )}
      </p>

      <div className='rounded-lg border p-3'>
        <div className='flex flex-col gap-3'>
          <MonitorSwitchItem
            name='monitor_config.billing_enabled'
            label='Abnormal billing monitoring'
            description='Monitor abnormally high charges.'
          />
          <div className='grid gap-3 sm:grid-cols-3'>
            <MonitorNumberField
              name='monitor_config.billing_window_n'
              label='Recent requests (n)'
              min={1}
              integer
            />
            <MonitorNumberField
              name='monitor_config.billing_max_high'
              label='Allowed high-charge requests (k)'
              min={0}
              integer
            />
            <MonitorNumberField
              name='monitor_config.billing_threshold_usd'
              label='Single-charge threshold (USD)'
              min={0}
              step={0.01}
            />
          </div>
          <p className='text-muted-foreground text-xs leading-5'>
            {t(
              'When more than {{k}} of the last {{n}} requests are charged more than {{threshold}} USD, this key is disabled. Charges equal to the threshold do not count as anomalies. You can re-enable the key or turn off monitoring on the API keys page.',
              {
                n: billingWindowN,
                k: billingMaxHigh,
                threshold: billingThreshold,
              }
            )}
          </p>
          <MonitorGuardianBadge
            active={billingActive}
            startedAt={props.monitorStartedAt}
          />
        </div>
      </div>

      <div className='rounded-lg border p-3'>
        <div className='flex flex-col gap-3'>
          <MonitorSwitchItem
            name='monitor_config.cache_enabled'
            label='Cache hit-rate monitoring'
            description='Monitor requests with a low cache hit rate.'
          />
          <div className='grid gap-3 sm:grid-cols-3'>
            <MonitorNumberField
              name='monitor_config.cache_window_n'
              label='Cache requests (n)'
              min={1}
              integer
            />
            <MonitorNumberField
              name='monitor_config.cache_max_low'
              label='Allowed low-hit requests (k)'
              min={0}
              integer
            />
            <MonitorNumberField
              name='monitor_config.cache_hit_threshold_percent'
              label='Cache hit-rate threshold (%)'
              min={0}
              step={0.1}
            />
          </div>
          <p className='text-muted-foreground text-xs leading-5'>
            {t(
              'When more than {{k}} of the last {{n}} requests have a cache hit rate below {{threshold}}%, this key is disabled. A hit rate equal to the threshold does not count as an anomaly.',
              { n: cacheWindowN, k: cacheMaxLow, threshold: cacheThreshold }
            )}
          </p>
          <CacheHitProbe active={cacheActive} samples={props.cacheSamples} />
        </div>
      </div>
    </SideDrawerSection>
  )
}
