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
import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { Loader2, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatLogQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

import { useLogStatistics } from '../lib/use-log-statistics'
import { useLogsViewScope, useUsageLogsContext } from './usage-logs-provider'

const route = getRouteApi('/_authenticated/usage-logs/$section')

function formatCompactCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return String(value)
  if (value < 1_000_000) {
    return `${(value / 1000).toFixed(value < 10_000 ? 2 : 1).replace(/\.0+$|(\.[0-9]*?)0+$/u, '$1')}K`
  }
  return `${(value / 1_000_000).toFixed(2).replace(/\.?0+$/u, '')}M`
}

function StatItem(props: {
  label: string
  value: string | number
  accent: string
  title?: string
}) {
  return (
    <span
      title={props.title}
      className='border-border/60 bg-muted/25 inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11px] leading-none whitespace-nowrap'
    >
      <span className={cn('h-2.5 w-0.5 rounded-full', props.accent)} />
      <span className='text-muted-foreground'>{props.label}</span>
      <span className='text-foreground/85 font-mono font-semibold tabular-nums'>
        {props.value}
      </span>
    </span>
  )
}

function StatBadge(props: {
  label: string
  value: string | number
  accent: string
  tone: 'sky' | 'rose' | 'violet' | 'amber' | 'emerald'
  route?: boolean
}) {
  const routeTone = {
    sky: 'border-sky-500/35 bg-sky-500/10',
    rose: 'border-rose-500/35 bg-rose-500/10',
    violet: 'border-violet-500/35 bg-violet-500/10',
    amber: 'border-amber-500/35 bg-amber-500/10',
    emerald: 'border-emerald-500/35 bg-emerald-500/10',
  }[props.tone]
  return (
    <span
      className={cn(
        'inline-flex h-7 items-center gap-2 rounded-md border px-2.5 text-xs shadow-xs',
        props.route ? routeTone : 'border-border/60 bg-muted/25'
      )}
    >
      <span className={cn('h-3.5 w-0.5 rounded-full', props.accent)} />
      <span className='text-muted-foreground'>{props.label}</span>
      <span
        className={cn(
          'font-mono font-semibold tabular-nums',
          props.route ? 'text-foreground' : 'text-foreground/85'
        )}
      >
        {props.value}
      </span>
    </span>
  )
}

export function CommonLogsStats(props: {
  live?: boolean
  variant?: 'default' | 'route'
  showSearch?: boolean
}) {
  const { t } = useTranslation()
  const { isAdminView: isAdmin } = useLogsViewScope()
  const searchParams = route.useSearch()
  const { sensitiveVisible } = useUsageLogsContext()
  const queryClient = useQueryClient()
  const {
    data: stats,
    isLoading,
    isFetching,
  } = useLogStatistics(isAdmin, searchParams, true, Boolean(props.live))

  if (isLoading) {
    return props.variant === 'route' ? (
      <div className='flex items-center gap-2'>
        <Skeleton className='h-7 w-[150px] rounded-md' />
        <Skeleton className='h-7 w-[100px] rounded-md' />
        <Skeleton className='h-7 w-[120px] rounded-md' />
      </div>
    ) : (
      <div className='flex items-center gap-1.5'>
        <Skeleton className='h-6 w-24 rounded-md' />
        <Skeleton className='h-6 w-20 rounded-md' />
        <Skeleton className='h-6 w-20 rounded-md' />
      </div>
    )
  }

  if (props.variant === 'route') {
    return (
      <div className='flex flex-wrap items-center gap-2'>
        <StatBadge
          label={t('Total')}
          value={stats?.total || 0}
          accent='bg-emerald-500'
          tone='emerald'
          route
        />
        <StatBadge
          label={t('Usage')}
          value={sensitiveVisible ? formatLogQuota(stats?.quota || 0) : '••••'}
          accent='bg-sky-500'
          tone='sky'
          route
        />
        <StatBadge
          label={t('RPM')}
          value={stats?.rpm || 0}
          accent='bg-rose-500'
          tone='rose'
          route
        />
        <StatBadge
          label={t('TPM')}
          value={stats?.tpm || 0}
          accent='bg-violet-500'
          tone='violet'
          route
        />
        <StatBadge
          label={t('Quota per minute')}
          value={sensitiveVisible ? formatLogQuota(stats?.qpm || 0) : '••••'}
          accent='bg-amber-500'
          tone='amber'
          route
        />
        {props.showSearch !== false && (
          <Button
            type='button'
            size='sm'
            className='h-7 gap-1.5 px-2.5 text-xs'
            aria-label={t('Refresh')}
            title={t('Refresh')}
            disabled={isFetching}
            onClick={() => {
              void queryClient.invalidateQueries({
                queryKey: ['usage-logs-stats'],
              })
            }}
          >
            {isFetching ? (
              <Loader2 className='size-3.5 animate-spin' />
            ) : (
              <Search className='size-3.5' />
            )}
            <span>{t('Search')}</span>
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className='flex flex-wrap items-center gap-1.5'>
      <StatItem
        label={t('Total')}
        value={(stats?.total || 0).toLocaleString('en-US')}
        accent='bg-emerald-500'
      />
      <StatItem
        label={t('Usage')}
        value={sensitiveVisible ? formatLogQuota(stats?.quota || 0) : '••••'}
        accent='bg-sky-500'
      />
      <StatItem label={t('RPM')} value={stats?.rpm || 0} accent='bg-rose-500' />
      <StatItem
        label={t('TPM')}
        value={formatCompactCount(stats?.tpm || 0)}
        accent='bg-violet-500'
        title={String(stats?.tpm || 0)}
      />
      <StatItem
        label={t('Quota per minute')}
        value={sensitiveVisible ? formatLogQuota(stats?.qpm || 0) : '••••'}
        accent='bg-amber-500'
      />
      {props.showSearch !== false && (
        <Button
          type='button'
          size='sm'
          className='h-6 gap-1 px-2 text-xs'
          aria-label={t('Refresh')}
          title={t('Refresh')}
          disabled={isFetching}
          onClick={() => {
            void queryClient.invalidateQueries({
              queryKey: ['usage-logs-stats'],
            })
          }}
        >
          {isFetching ? (
            <Loader2 className='size-3 animate-spin' />
          ) : (
            <Search className='size-3' />
          )}
          <span>{t('Search')}</span>
        </Button>
      )}
    </div>
  )
}
