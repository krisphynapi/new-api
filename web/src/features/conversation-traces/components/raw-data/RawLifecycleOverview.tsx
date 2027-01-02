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
import { Activity, Archive, CloudUpload, Database, Package } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'

import type {
  ConversationTraceSettings,
  RawAnalyticsResponse,
  RawStorageStatus,
} from '../../api'
import {
  clampPercent,
  EMPTY_PLACEHOLDER,
  MetricCard,
  MetricDetail,
  MetricValue,
} from './shared'

/** 10 GiB automatic JSONL packaging threshold. */
const JSONL_TRIGGER_BYTES = 10 * 1024 * 1024 * 1024

export interface RawLifecycleOverviewProps {
  analytics?: RawAnalyticsResponse
  settings?: ConversationTraceSettings
  storage?: RawStorageStatus
}

function sourceBadge(
  t: ReturnType<typeof useTranslation>['t'],
  configured?: boolean,
  reachable?: boolean
) {
  if (!configured) {
    return { variant: 'outline' as const, label: t('Not configured') }
  }
  if (reachable) {
    return { variant: 'secondary' as const, label: t('Connected') }
  }
  return { variant: 'destructive' as const, label: t('Unavailable') }
}

export function RawLifecycleOverview(props: RawLifecycleOverviewProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { analytics, settings, storage } = props
  const totals = analytics?.totals

  const collecting = settings?.enabled === true
  const selectedGroups = settings?.all_groups
    ? t('All groups')
    : (settings?.groups ?? []).join(', ')
  const modelCount = settings?.models?.length ?? 0
  let modelDetail: string | null = null
  if (settings) {
    modelDetail =
      modelCount > 0
        ? `${formatNumber(modelCount, locale)} ${t('models')}`
        : t('All models')
  }
  const captureParts = [selectedGroups, modelDetail].filter(
    (part): part is string => Boolean(part)
  )

  const unexportedBytes = totals?.unexported_bytes ?? 0
  const unpackagedPercent = clampPercent(
    (unexportedBytes / JSONL_TRIGGER_BYTES) * 100
  )

  const archiveBytes = totals?.archive_bytes ?? 0
  const archiveDiskTotal = analytics?.archive_disk_total_bytes ?? 0
  const archiveDiskUsed = analytics?.archive_disk_used_bytes ?? 0
  const archiveDiskFree = analytics?.archive_disk_free_bytes ?? 0
  const archiveCapacityPercent =
    analytics && archiveDiskTotal > 0
      ? clampPercent((archiveBytes / archiveDiskTotal) * 100)
      : null

  const s3Badge = sourceBadge(
    t,
    analytics?.sources?.s3_configured,
    analytics?.sources?.s3_reachable
  )
  const archiveBadge = sourceBadge(
    t,
    analytics?.sources?.archive_configured,
    analytics?.sources?.archive_reachable
  )

  const recordSuffix = (unknownFiles?: number) =>
    (unknownFiles ?? 0) > 0 ? '*' : ''

  return (
    <section
      aria-label={t('Pipeline overview')}
      className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5'
    >
      <MetricCard title={t('Capture status')} icon={Activity}>
        <MetricValue>
          {settings ? (
            <Badge variant={collecting ? 'secondary' : 'outline'}>
              {collecting ? t('Collecting') : t('Capture off')}
            </Badge>
          ) : (
            EMPTY_PLACEHOLDER
          )}
        </MetricValue>
        <MetricDetail>
          {settings
            ? captureParts.join(' · ') || EMPTY_PLACEHOLDER
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
      </MetricCard>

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
        <div>
          <Badge variant='outline'>{t('All-time')}</Badge>
        </div>
      </MetricCard>

      <MetricCard title={t('Unpackaged data')} icon={Package}>
        <MetricValue>
          {totals
            ? formatBytes(totals.unexported_bytes, locale)
            : EMPTY_PLACEHOLDER}
        </MetricValue>
        <MetricDetail>
          {totals
            ? `${formatNumber(totals.unexported_records, locale)} ${t('records')}`
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
        <Progress
          value={unpackagedPercent}
          aria-label={t('Unpackaged data progress')}
        />
        <MetricDetail>
          {totals
            ? `${t('Current local')}: ${formatBytes(totals.current_bytes, locale)} · ${formatNumber(totals.current_records, locale)} ${t('records')}`
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
        <MetricDetail>
          {storage
            ? `${t('Local disk')}: ${formatBytes(storage.disk_free_bytes, locale)} ${t('free')} / ${formatBytes(storage.disk_total_bytes, locale)} · ${formatBytes(storage.trajectory_total_bytes, locale)} ${t('on disk')}`
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
      </MetricCard>

      <MetricCard title={t('Uploaded to S3')} icon={CloudUpload}>
        <div className='flex items-center justify-between gap-2'>
          <MetricValue>
            {totals ? formatBytes(totals.s3_bytes, locale) : EMPTY_PLACEHOLDER}
          </MetricValue>
          <Badge variant={s3Badge.variant}>{s3Badge.label}</Badge>
        </div>
        <MetricDetail>
          {totals
            ? `${formatNumber(totals.s3_files, locale)} ${t('Files')} · ${formatNumber(totals.s3_records, locale)}${recordSuffix(totals.s3_unknown_record_files)} ${t('Records')}`
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
      </MetricCard>

      <MetricCard title={t('Disk backup')} icon={Archive}>
        <div className='flex items-center justify-between gap-2'>
          <MetricValue>
            {totals
              ? formatBytes(totals.archive_bytes, locale)
              : EMPTY_PLACEHOLDER}
          </MetricValue>
          <Badge variant={archiveBadge.variant}>{archiveBadge.label}</Badge>
        </div>
        <MetricDetail>
          {totals
            ? `${formatNumber(totals.archive_files, locale)} ${t('Files')} · ${formatNumber(totals.archive_records, locale)}${recordSuffix(totals.archive_unknown_record_files)} ${t('Records')}`
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
        <div className='space-y-1'>
          <div className='flex items-center justify-between gap-2 text-xs'>
            <span className='text-muted-foreground'>
              {t('Backup share of disk capacity')}
            </span>
            <span className='font-medium tabular-nums'>
              {archiveCapacityPercent != null
                ? `${archiveCapacityPercent.toFixed(1)}%`
                : EMPTY_PLACEHOLDER}
            </span>
          </div>
          {archiveCapacityPercent != null ? (
            <Progress
              value={archiveCapacityPercent}
              aria-label={`${t('Backup share of disk capacity')}: ${archiveCapacityPercent.toFixed(1)}%`}
            />
          ) : null}
        </div>
        <MetricDetail>
          {analytics && archiveDiskTotal > 0
            ? `${t('Disk capacity')}: ${t(
                '{{used}} / {{total}} · {{free}} free',
                {
                  used: formatBytes(archiveDiskUsed, locale),
                  total: formatBytes(archiveDiskTotal, locale),
                  free: formatBytes(archiveDiskFree, locale),
                }
              )}`
            : `${t('Disk capacity')}: ${EMPTY_PLACEHOLDER}`}
        </MetricDetail>
      </MetricCard>
    </section>
  )
}
