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
import { HardHat } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { CollapsibleCard } from '@/components/collapsible-card'
import {
  SideDrawerSection,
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
  monitorTriggeredMessageKey,
  splitGuardDuration,
  type CacheProbeTone,
} from '../lib/monitor-visuals'
import {
  DEFAULT_TOKEN_MONITOR_CONFIG,
  type TokenMonitorCacheSample,
} from '../types'

interface ApiKeyMonitorSectionProps {
  open: boolean
  onOpenChange: (open: boolean) => void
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
    | 'monitor_config.cache_consecutive_low'
    | 'monitor_config.cache_window_n'
    | 'monitor_config.cache_max_low'
    | 'monitor_config.cache_hit_threshold_percent'
  label: string
  min: number
  max?: number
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
              max={props.max}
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

const PROBE_TONE_CLASSES: Record<
  CacheProbeTone,
  { bar: string; dot: string; text: string }
> = {
  green: {
    bar: 'bg-emerald-500/80',
    dot: 'bg-emerald-500',
    text: 'text-emerald-600 dark:text-emerald-400',
  },
  yellow: {
    bar: 'bg-amber-400/90',
    dot: 'bg-amber-400',
    text: 'text-amber-600 dark:text-amber-400',
  },
  red: {
    bar: 'bg-red-500/80',
    dot: 'bg-red-500',
    text: 'text-red-600 dark:text-red-400',
  },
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
  const latest = samples.at(-1)
  const latestTone = latest ? cacheProbeTone(latest.rate) : null
  let hint = ''
  if (!active) {
    hint = t('Turn on cache monitoring to collect probes.')
  } else if (samples.length === 0) {
    hint = t('Waiting for the first reliable cache sample.')
  }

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
              PROBE_TONE_CLASSES[latestTone].text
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
                PROBE_TONE_CLASSES[cacheProbeTone(sample.rate)].bar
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
      {hint && (
        <div className='text-muted-foreground mt-2 text-[11px]'>{hint}</div>
      )}
      <div className='text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]'>
        <span className='inline-flex items-center gap-1'>
          <span
            aria-hidden='true'
            className={cn(
              'size-1.5 rounded-full',
              PROBE_TONE_CLASSES.green.dot
            )}
          />
          {t('Green: 85% and above')}
        </span>
        <span className='inline-flex items-center gap-1'>
          <span
            aria-hidden='true'
            className={cn(
              'size-1.5 rounded-full',
              PROBE_TONE_CLASSES.yellow.dot
            )}
          />
          {t('Yellow: 75% to below 85%')}
        </span>
        <span className='inline-flex items-center gap-1'>
          <span
            aria-hidden='true'
            className={cn('size-1.5 rounded-full', PROBE_TONE_CLASSES.red.dot)}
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
  const config = monitor ?? DEFAULT_TOKEN_MONITOR_CONFIG
  const billingWindowN = config.billing_window_n
  const billingMaxHigh = config.billing_max_high
  const billingThreshold = config.billing_threshold_usd
  const consecutiveLow = config.cache_consecutive_low
  const cacheWindowN = config.cache_window_n
  const cacheMaxLow = config.cache_max_low
  const cacheThreshold = config.cache_hit_threshold_percent
  const billingActive = config.billing_enabled
  const cacheActive = config.cache_enabled

  const triggeredMessageKey = monitorTriggeredMessageKey(props.triggeredRule)
  const triggeredMessage = triggeredMessageKey ? t(triggeredMessageKey) : ''

  return (
    <SideDrawerSection>
      {triggeredMessage ? (
        <div
          role='status'
          className='border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-xs leading-5'
        >
          {triggeredMessage}
        </div>
      ) : null}
      <CollapsibleCard
        open={props.open}
        onOpenChange={props.onOpenChange}
        title={t('Auto-disable monitoring')}
        description={t(
          'Automatically disable this API key when enabled monitoring rules detect repeated anomalies. Applies to unlimited-quota keys as well.'
        )}
      >
        <div className='flex flex-col gap-4'>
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
              <div className='grid gap-3 sm:grid-cols-2'>
                <MonitorNumberField
                  name='monitor_config.cache_hit_threshold_percent'
                  label='Cache hit-rate threshold (%)'
                  min={0}
                  max={100}
                  step={0.1}
                />
                <MonitorNumberField
                  name='monitor_config.cache_consecutive_low'
                  label='Consecutive low-hit requests'
                  min={0}
                  max={1000}
                  integer
                />
              </div>
              <p className='text-muted-foreground text-xs leading-5'>
                {t(
                  'Set consecutive low-hit requests to 0 to use a rolling window instead.'
                )}
              </p>
              {consecutiveLow > 0 ? (
                <p className='text-muted-foreground text-xs leading-5'>
                  {t(
                    'This rule triggers after {{count}} consecutive requests below {{threshold}}%. A hit rate at or above the threshold resets the count.',
                    { count: consecutiveLow, threshold: cacheThreshold }
                  )}
                </p>
              ) : (
                <>
                  <div className='grid gap-3 sm:grid-cols-2'>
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
                  </div>
                  <p className='text-muted-foreground text-xs leading-5'>
                    {t(
                      'When more than {{k}} of the last {{n}} requests have a cache hit rate below {{threshold}}%, this key is disabled. A hit rate equal to the threshold does not count as an anomaly.',
                      {
                        n: cacheWindowN,
                        k: cacheMaxLow,
                        threshold: cacheThreshold,
                      }
                    )}
                  </p>
                </>
              )}
              <CacheHitProbe
                active={cacheActive}
                samples={props.cacheSamples}
              />
            </div>
          </div>
        </div>
      </CollapsibleCard>
    </SideDrawerSection>
  )
}
