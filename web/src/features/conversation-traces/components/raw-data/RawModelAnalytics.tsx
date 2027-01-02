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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import dayjs from '@/lib/dayjs'

import {
  getRawAnalytics,
  getRawStorageStatus,
  getTraceSettings,
  rawAnalyticsQueryKey,
  rawStorageQueryKey,
  traceSettingsQueryKey,
} from '../../api'
import { RawLifecycleOverview } from './RawLifecycleOverview'
import { RawModelTable } from './RawModelTable'

export function RawModelAnalytics() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)

  const analyticsQuery = useQuery({
    queryKey: rawAnalyticsQueryKey,
    queryFn: () => getRawAnalytics(),
    retry: false,
    meta: { errorToast: false },
    refetchInterval: 30000,
  })
  const settingsQuery = useQuery({
    queryKey: traceSettingsQueryKey,
    queryFn: getTraceSettings,
    retry: false,
    meta: { errorToast: false },
  })
  const storageQuery = useQuery({
    queryKey: rawStorageQueryKey,
    queryFn: getRawStorageStatus,
    retry: false,
    meta: { errorToast: false },
    refetchInterval: 15000,
  })

  const data = analyticsQuery.data
  const models = useMemo(() => data?.models ?? [], [data])
  const totals = data?.totals

  async function handleRefresh() {
    setRefreshing(true)
    try {
      const fresh = await getRawAnalytics(true)
      queryClient.setQueryData(rawAnalyticsQueryKey, fresh)
    } finally {
      setRefreshing(false)
    }
  }

  if (analyticsQuery.isLoading) {
    return (
      <section aria-label={t('Pipeline overview')} className='space-y-4'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='space-y-2'>
            <Skeleton className='h-6 w-48' />
            <Skeleton className='h-4 w-96 max-w-full' />
          </div>
          <Skeleton className='h-9 w-28' />
        </div>
        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5'>
          {['capture', 'history', 'local', 's3', 'archive'].map((key) => (
            <Skeleton key={key} className='h-32' />
          ))}
        </div>
        <Skeleton className='h-64 w-full' />
      </section>
    )
  }

  if (analyticsQuery.error) {
    return (
      <section aria-label={t('Pipeline overview')} className='space-y-4'>
        <Alert variant='destructive'>
          <AlertTitle>{t('Model analytics refresh failed')}</AlertTitle>
          <AlertDescription className='flex justify-end'>
            <Button
              size='sm'
              variant='outline'
              onClick={() => void analyticsQuery.refetch()}
            >
              {t('Retry')}
            </Button>
          </AlertDescription>
        </Alert>
      </section>
    )
  }

  const sources = data?.sources
  const unknownRecordFiles =
    (totals?.s3_unknown_record_files ?? 0) +
    (totals?.archive_unknown_record_files ?? 0)
  const showUnknownRecords = unknownRecordFiles > 0
  const showS3Unavailable =
    sources?.s3_configured === true && sources.s3_reachable !== true
  const showArchiveUnavailable =
    sources?.archive_configured === true && sources.archive_reachable !== true

  return (
    <div className='space-y-4'>
      <header className='flex flex-wrap items-start justify-between gap-3'>
        <div className='space-y-1'>
          <h2 className='text-lg font-semibold'>{t('Pipeline overview')}</h2>
          <p className='text-muted-foreground max-w-2xl text-sm'>
            {t(
              'Model analytics are built from local raw records, upload chunks, S3 inventory, and the archive server.'
            )}
          </p>
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          {data?.generated_at ? (
            <span className='text-muted-foreground text-xs tabular-nums'>
              {t('Updated at')}:{' '}
              {dayjs(data.generated_at).format('YYYY-MM-DD HH:mm:ss')}
            </span>
          ) : null}
          <Button
            size='sm'
            variant='outline'
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw aria-hidden='true' />
            {refreshing ? t('Loading...') : t('Refresh')}
          </Button>
        </div>
      </header>

      <RawLifecycleOverview
        analytics={data}
        settings={settingsQuery.data}
        storage={storageQuery.data}
      />

      {(showS3Unavailable || showArchiveUnavailable || showUnknownRecords) && (
        <div className='space-y-2'>
          {showS3Unavailable && (
            <Alert>
              <AlertDescription>
                {t('S3 inventory unavailable; S3 totals may be incomplete.')}
              </AlertDescription>
            </Alert>
          )}
          {showArchiveUnavailable && (
            <Alert>
              <AlertDescription>
                {t(
                  'Archive inventory unavailable; backup totals may be incomplete.'
                )}
              </AlertDescription>
            </Alert>
          )}
          {showUnknownRecords && (
            <div>
              <Badge variant='secondary'>
                {t('Some legacy files have unknown record counts.')}
              </Badge>
            </div>
          )}
        </div>
      )}

      <div className='space-y-2'>
        <h3 className='text-base font-semibold'>{t('Model distribution')}</h3>
        {models.length === 0 ? (
          <EmptyState
            title={t('No model statistics yet')}
            description={t(
              'Model analytics are built from local raw records, upload chunks, S3 inventory, and the archive server.'
            )}
          />
        ) : (
          <RawModelTable models={models} />
        )}
      </div>
    </div>
  )
}
