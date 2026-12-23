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
import { ShieldAlert } from 'lucide-react'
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

import type { ApiKeyFormValues } from '../lib/api-key-form'

interface ApiKeyMonitorSectionProps {
  triggeredRule?: string
}

function MonitorSwitchItem(props: {
  name:
    | 'monitor_config.enabled'
    | 'monitor_config.billing_enabled'
    | 'monitor_config.cache_enabled'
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
        title={t('Abnormal billing monitoring')}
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
      <MonitorSwitchItem
        name='monitor_config.enabled'
        label='Abnormal billing monitoring'
        description='Automatically disable this API key when enabled monitoring rules detect repeated anomalies. Applies to unlimited-quota keys as well.'
      />
      <p className='text-muted-foreground text-xs leading-5'>
        {t(
          'When both rules are enabled, the key is disabled only when both rules trigger. When only one rule is enabled, that rule alone decides. When both rules are disabled, neither rule will disable the key. Requests without reliable cache data (including requests with no input tokens) are not counted in the cache window. Changing either rule restarts the statistics.'
        )}
      </p>

      <div className='rounded-lg border p-3'>
        <div className='flex flex-col gap-3'>
          <MonitorSwitchItem
            name='monitor_config.billing_enabled'
            label='Usage billing monitoring'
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
        </div>
      </div>
    </SideDrawerSection>
  )
}
