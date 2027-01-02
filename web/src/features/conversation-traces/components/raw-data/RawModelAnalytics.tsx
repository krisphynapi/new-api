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
import {
  Archive,
  CloudUpload,
  Database,
  Package,
  RefreshCw,
  TrendingUp,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import dayjs from '@/lib/dayjs'
import { formatBytes, formatNumber } from '@/lib/format'

import {
  getRawAnalytics,
  rawAnalyticsQueryKey,
  type RawAnalyticsMetrics,
  type RawModelAnalytics,
} from '../../api'
import {
  clampPercent,
  EMPTY_PLACEHOLDER,
  MetricCard,
  MetricDetail,
  MetricValue,
} from './shared'

const TREND_DAYS = 14

function sharePercent(metrics: RawAnalyticsMetrics): number {
  return clampPercent((metrics.share ?? 0) * 100)
}

function shareLabel(metrics: RawAnalyticsMetrics): string {
  return `${sharePercent(metrics).toFixed(1)}%`
}

function MetricLines(props: {
  primary: string
  secondary?: string
  align?: 'left' | 'right'
}) {
  return (
    <div
      className={`space-y-0.5 ${props.align === 'right' ? 'text-right' : ''}`}
    >
      <div className='text-sm font-medium tabular-nums'>{props.primary}</div>
      {props.secondary ? (
        <div className='text-muted-foreground text-xs tabular-nums'>
          {props.secondary}
        </div>
      ) : null}
    </div>
  )
}

function DeliveryLines(props: {
  bytes: number
  files: number
  records: number
  unknownFiles: number
  locale: string | undefined
  t: ReturnType<typeof useTranslation>['t']
}) {
  const recordSuffix = props.unknownFiles > 0 ? '*' : ''
  return (
    <MetricLines
      primary={formatBytes(props.bytes, props.locale)}
      secondary={`${formatNumber(props.files, props.locale)} ${props.t('Files')} · ${formatNumber(props.records, props.locale)}${recordSuffix} ${props.t('Records')}`}
      align='right'
    />
  )
}

export function RawModelAnalytics() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)

  const analyticsQuery = useQuery({
    queryKey: rawAnalyticsQueryKey,
    queryFn: () => getRawAnalytics(),
    retry: false,
    meta: { errorToast: false },
    refetchInterval: 30000,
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

  const trendDays = useMemo(
    () => (data?.timeline ?? []).slice(-TREND_DAYS),
    [data]
  )
  const maxTrendBytes = useMemo(
    () => Math.max(1, ...trendDays.map((day) => day.collected_bytes)),
    [trendDays]
  )

  if (analyticsQuery.isLoading) {
    return (
      <section aria-label={t('Model distribution')} className='space-y-4'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='space-y-2'>
            <Skeleton className='h-6 w-48' />
            <Skeleton className='h-4 w-96 max-w-full' />
          </div>
          <Skeleton className='h-9 w-28' />
        </div>
        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4'>
          {['history', 'current', 's3', 'archive'].map((key) => (
            <Skeleton key={key} className='h-28' />
          ))}
        </div>
        <Skeleton className='h-64 w-full' />
      </section>
    )
  }

  if (analyticsQuery.error) {
    return (
      <section aria-label={t('Model distribution')} className='space-y-4'>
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
    <section aria-label={t('Model distribution')} className='space-y-4'>
      <header className='flex flex-wrap items-start justify-between gap-3'>
        <div className='space-y-1'>
          <h2 className='text-lg font-semibold'>{t('Model distribution')}</h2>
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
          ) : (
            <span className='text-muted-foreground text-xs'>
              {EMPTY_PLACEHOLDER}
            </span>
          )}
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

      <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4'>
        <MetricCard title={t('Historical collected')} icon={Database}>
          <MetricValue>
            {totals
              ? formatBytes(totals.collected_bytes, locale)
              : EMPTY_PLACEHOLDER}
          </MetricValue>
          <MetricDetail>
            {totals
              ? `${formatNumber(totals.collected_records, locale)} ${t('records')}`
              : EMPTY_PLACEHOLDER}
          </MetricDetail>
          <MetricDetail>
            {totals
              ? `${t('Current local')}: ${formatNumber(totals.current_records, locale)} ${t('records')} · ${formatBytes(totals.current_bytes, locale)}`
              : EMPTY_PLACEHOLDER}
          </MetricDetail>
        </MetricCard>

        <MetricCard title={t('Current local')} icon={Package}>
          <MetricValue>
            {totals
              ? formatBytes(totals.current_bytes, locale)
              : EMPTY_PLACEHOLDER}
          </MetricValue>
          <MetricDetail>
            {totals
              ? `${formatNumber(totals.current_records, locale)} ${t('records')}`
              : EMPTY_PLACEHOLDER}
          </MetricDetail>
          <MetricDetail>
            {totals
              ? `${t('Current unpackaged')}: ${formatNumber(totals.unexported_records, locale)} ${t('records')} · ${formatBytes(totals.unexported_bytes, locale)}`
              : EMPTY_PLACEHOLDER}
          </MetricDetail>
        </MetricCard>

        <MetricCard title={t('Uploaded to S3')} icon={CloudUpload}>
          <MetricValue>
            {totals ? formatBytes(totals.s3_bytes, locale) : EMPTY_PLACEHOLDER}
          </MetricValue>
          <MetricDetail>
            {totals
              ? `${formatNumber(totals.s3_files, locale)} ${t('Files')} · ${formatNumber(totals.s3_records, locale)}${totals.s3_unknown_record_files > 0 ? '*' : ''} ${t('Records')}`
              : EMPTY_PLACEHOLDER}
          </MetricDetail>
        </MetricCard>

        <MetricCard title={t('Disk backup')} icon={Archive}>
          <MetricValue>
            {totals
              ? formatBytes(totals.archive_bytes, locale)
              : EMPTY_PLACEHOLDER}
          </MetricValue>
          <MetricDetail>
            {totals
              ? `${formatNumber(totals.archive_files, locale)} ${t('Files')} · ${formatNumber(totals.archive_records, locale)}${totals.archive_unknown_record_files > 0 ? '*' : ''} ${t('Records')}`
              : EMPTY_PLACEHOLDER}
          </MetricDetail>
        </MetricCard>
      </div>

      {models.length === 0 ? (
        <EmptyState
          title={t('No model statistics yet')}
          description={t(
            'Model analytics are built from local raw records, upload chunks, S3 inventory, and the archive server.'
          )}
        />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className='text-sm'>
                {t('Collected bytes share')}
              </CardTitle>
            </CardHeader>
            <CardContent className='space-y-3'>
              {models.map((model) => (
                <div
                  key={model.model}
                  className='grid grid-cols-[minmax(0,160px)_1fr_auto] items-center gap-3'
                >
                  <span className='truncate text-sm' title={model.model}>
                    {model.model || t('Unknown')}
                  </span>
                  <Progress
                    value={sharePercent(model)}
                    aria-label={`${model.model}: ${shareLabel(model)}`}
                  />
                  <span className='text-muted-foreground text-xs tabular-nums'>
                    {formatBytes(model.collected_bytes, locale)}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Model')}</TableHead>
                  <TableHead className='text-right'>
                    {t('Historical collected')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Current local')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Current unpackaged')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Uploaded to S3')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Disk backup')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Share of collected')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {totals && (
                  <TableRow className='font-medium'>
                    <TableCell>{t('Total')}</TableCell>
                    <TableCell className='text-right'>
                      <MetricLines
                        align='right'
                        primary={formatBytes(totals.collected_bytes, locale)}
                        secondary={`${formatNumber(totals.collected_records, locale)} ${t('records')}`}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <MetricLines
                        align='right'
                        primary={formatBytes(totals.current_bytes, locale)}
                        secondary={`${formatNumber(totals.current_records, locale)} ${t('records')}`}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <MetricLines
                        align='right'
                        primary={formatBytes(totals.unexported_bytes, locale)}
                        secondary={`${formatNumber(totals.unexported_records, locale)} ${t('records')}`}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <DeliveryLines
                        bytes={totals.s3_bytes}
                        files={totals.s3_files}
                        records={totals.s3_records}
                        unknownFiles={totals.s3_unknown_record_files}
                        locale={locale}
                        t={t}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <DeliveryLines
                        bytes={totals.archive_bytes}
                        files={totals.archive_files}
                        records={totals.archive_records}
                        unknownFiles={totals.archive_unknown_record_files}
                        locale={locale}
                        t={t}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <MetricLines
                        align='right'
                        primary={shareLabel(totals)}
                        secondary={t('Share of collected')}
                      />
                    </TableCell>
                  </TableRow>
                )}
                {models.map((model: RawModelAnalytics) => (
                  <TableRow key={model.model}>
                    <TableCell className='max-w-[180px] truncate'>
                      {model.model || t('Unknown')}
                    </TableCell>
                    <TableCell className='text-right'>
                      <MetricLines
                        align='right'
                        primary={formatBytes(model.collected_bytes, locale)}
                        secondary={`${formatNumber(model.collected_records, locale)} ${t('records')}`}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <MetricLines
                        align='right'
                        primary={formatBytes(model.current_bytes, locale)}
                        secondary={`${formatNumber(model.current_records, locale)} ${t('records')}`}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <MetricLines
                        align='right'
                        primary={formatBytes(model.unexported_bytes, locale)}
                        secondary={`${formatNumber(model.unexported_records, locale)} ${t('records')}`}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <DeliveryLines
                        bytes={model.s3_bytes}
                        files={model.s3_files}
                        records={model.s3_records}
                        unknownFiles={model.s3_unknown_record_files}
                        locale={locale}
                        t={t}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <DeliveryLines
                        bytes={model.archive_bytes}
                        files={model.archive_files}
                        records={model.archive_records}
                        unknownFiles={model.archive_unknown_record_files}
                        locale={locale}
                        t={t}
                      />
                    </TableCell>
                    <TableCell className='text-right'>
                      <div className='flex flex-col items-end gap-1'>
                        <span className='text-sm font-medium tabular-nums'>
                          {shareLabel(model)}
                        </span>
                        <Progress
                          value={sharePercent(model)}
                          className='h-1.5 w-24'
                          aria-label={`${model.model}: ${shareLabel(model)}`}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <Card>
            <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
              <CardTitle className='flex items-center gap-2 text-sm'>
                <TrendingUp aria-hidden='true' />
                {t('Daily collection trend')}
              </CardTitle>
              <Badge variant='outline'>
                {t('Last 14 days')} · {t('Daily records')}
              </Badge>
            </CardHeader>
            <CardContent>
              {trendDays.length === 0 ? (
                <p className='text-muted-foreground text-sm'>
                  {EMPTY_PLACEHOLDER}
                </p>
              ) : (
                <>
                  <div className='flex h-32 items-end gap-1.5'>
                    {trendDays.map((day) => (
                      <div
                        key={day.date}
                        className='flex h-full flex-1 flex-col items-center justify-end gap-1'
                      >
                        <div
                          className='bg-primary w-full rounded-sm'
                          style={{
                            height: `${clampPercent(
                              (day.collected_bytes / maxTrendBytes) * 100
                            )}%`,
                          }}
                          role='img'
                          aria-label={`${day.date}: ${formatBytes(day.collected_bytes, locale)} · ${formatNumber(day.collected_records, locale)} ${t('records')}`}
                        />
                      </div>
                    ))}
                  </div>
                  <div className='text-muted-foreground mt-2 flex justify-between text-xs tabular-nums'>
                    <span>{trendDays[0]?.date}</span>
                    <span>{t('Daily records')}</span>
                    <span>{trendDays.at(-1)?.date}</span>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </section>
  )
}
