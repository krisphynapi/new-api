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
import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  getUserGrowth,
  type UserStatsRange,
  type UserStatsGranularity,
} from '@/features/users/stats/api'
import { GRANULARITIES, RANGES } from '@/features/users/stats/constants'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatPercent } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

const UserStatsAreaChart = lazy(() =>
  import('@/features/users/stats').then((m) => ({
    default: m.UserStatsAreaChart,
  }))
)
export default function UserInsights() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [range, setRange] = useState<UserStatsRange>('1w')
  const [granularity, setGranularity] = useState<UserStatsGranularity>('day')
  const statsQ = useQuery({
    queryKey: ['user-stats', 'summary', range, granularity],
    queryFn: async () =>
      requireServerSuccess(await getUserGrowth(range, granularity)),
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const data = statsQ.data?.data
  const overview = data?.overview
  return (
    <div className='space-y-3'>
      <div className='flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:justify-end'>
        <div className='flex w-full flex-wrap gap-1 sm:w-auto'>
          {RANGES.map((item) => (
            <Button
              key={item.value}
              aria-pressed={range === item.value}
              size='sm'
              variant={range === item.value ? 'default' : 'outline'}
              className='h-7 rounded-full px-2.5 text-xs'
              onClick={() => setRange(item.value)}
            >
              {t(item.labelKey)}
            </Button>
          ))}
        </div>
        <div className='flex items-center gap-1.5'>
          <NativeSelect
            size='sm'
            aria-label={t('Granularity')}
            value={granularity}
            onChange={(event) =>
              setGranularity(event.target.value as UserStatsGranularity)
            }
          >
            {GRANULARITIES.map((item) => (
              <NativeSelectOption key={item.value} value={item.value}>
                {t(item.labelKey)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Button
            variant='outline'
            size='sm'
            className='h-7 text-xs'
            onClick={() => void statsQ.refetch()}
            disabled={statsQ.isFetching}
          >
            <RefreshCw
              className={cn('size-3.5', statsQ.isFetching && 'animate-spin')}
            />
            <span className='sr-only sm:not-sr-only'>{t('Refresh')}</span>
          </Button>
        </div>
      </div>

      {statsQ.isLoading && <LoadingState className='min-h-16' />}
      {!statsQ.isLoading && !overview && (
        <ErrorState
          className='min-h-24'
          title={t('Failed to load user statistics')}
          onRetry={() => void statsQ.refetch()}
        />
      )}
      {overview && (
        <div className='grid grid-cols-3 gap-2'>
          <StatCard
            label={t('Total users')}
            value={formatNumber(overview.total_users, locale)}
          />
          <StatCard
            label={t('New users')}
            value={formatNumber(overview.new_users, locale)}
          />
          <StatCard
            label={t('Active users')}
            value={`${formatNumber(overview.active_users, locale)} · ${formatPercent(overview.active_rate * 100)}`}
          />
        </div>
      )}
      {data && data.series?.length > 0 && (
        <Suspense fallback={<LoadingState className='min-h-16' />}>
          <div className='w-full overflow-x-auto'>
            <UserStatsAreaChart series={data.series} />
          </div>
        </Suspense>
      )}
    </div>
  )
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className='bg-muted/30 border-border/60 rounded-lg border px-3 py-2.5'>
      <div className='text-muted-foreground text-[11px]'>{label}</div>
      <div className='mt-0.5 text-sm font-semibold break-words tabular-nums sm:text-lg'>
        {value}
      </div>
    </div>
  )
}
