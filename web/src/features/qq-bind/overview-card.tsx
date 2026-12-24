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
import { Activity, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'

import { adminListQQBind } from './api'

export function QQBindingOverview() {
  const { t } = useTranslation()
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['qq-admin', 'overview'],
    queryFn: () => adminListQQBind({ p: 1, page_size: 1 }),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  })
  const stats = data?.stats

  if (isLoading) return <LoadingState className='min-h-16' />
  if (!stats) {
    return <ErrorState className='min-h-24' onRetry={() => void refetch()} />
  }
  return (
    <div className='grid gap-2 sm:grid-cols-3'>
      <div className='bg-muted/40 rounded-lg border p-3'>
        <div className='text-muted-foreground flex items-center gap-2 text-xs'>
          <Users className='size-4' />
          {t('Bound accounts')}
        </div>
        <div className='mt-1 text-2xl font-semibold tabular-nums'>
          {stats.bound_total}
        </div>
      </div>
      <div className='bg-muted/40 rounded-lg border p-3'>
        <div className='text-muted-foreground flex items-center gap-2 text-xs'>
          <Activity className='size-4' />
          {t("Today's check-ins")}
        </div>
        <div className='mt-1 text-2xl font-semibold tabular-nums'>
          {stats.today_checked_in}
        </div>
      </div>
      <div className='bg-muted/40 rounded-lg border p-3'>
        <div className='text-muted-foreground flex items-center gap-2 text-xs'>
          <Activity className='size-4' />
          {t("Today's check-in rate")}
        </div>
        <div className='mt-1 text-2xl font-semibold tabular-nums'>
          {stats.today_checkin_rate.toFixed(1)}%
        </div>
      </div>
    </div>
  )
}
