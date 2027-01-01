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
import {
  Activity,
  Archive,
  CloudUpload,
  HardDrive,
  Package,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'

import {
  getRawArchiveBrowser,
  getRawS3Browser,
  getRawStorageStatus,
  getRawTraces,
  getRawUploadStatus,
  getTraceSettings,
  rawArchiveBrowseQueryKey,
  rawS3BrowseQueryKey,
  rawStorageQueryKey,
  rawUploadQueryKey,
  traceSettingsQueryKey,
  TRACE_PAGE_SIZE,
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

export function RawDataOverview() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const settingsQuery = useQuery({
    queryKey: traceSettingsQueryKey,
    queryFn: getTraceSettings,
    retry: false,
    meta: { errorToast: false },
  })
  const statusQuery = useQuery({
    queryKey: rawUploadQueryKey,
    queryFn: getRawUploadStatus,
    retry: false,
    meta: { errorToast: false },
    refetchInterval: 5000,
  })
  const tracesQuery = useQuery({
    queryKey: ['raw-traces'],
    queryFn: () => getRawTraces(1, {}, TRACE_PAGE_SIZE),
    retry: false,
    meta: { errorToast: false },
    refetchInterval: 15000,
  })
  const storageQuery = useQuery({
    queryKey: rawStorageQueryKey,
    queryFn: getRawStorageStatus,
    retry: false,
    meta: { errorToast: false },
    refetchInterval: 15000,
  })
  const s3Query = useQuery({
    queryKey: rawS3BrowseQueryKey,
    queryFn: () => getRawS3Browser(),
    retry: false,
    meta: { errorToast: false },
    refetchInterval: 60000,
  })
  const archiveQuery = useQuery({
    queryKey: rawArchiveBrowseQueryKey,
    queryFn: () => getRawArchiveBrowser(),
    retry: false,
    meta: { errorToast: false },
    refetchInterval: 60000,
  })

  const settings = settingsQuery.data
  const summary = statusQuery.data?.summary
  const storage = storageQuery.data
  const s3 = s3Query.data
  const archive = archiveQuery.data

  const collecting = settings?.enabled === true
  const selectedGroups = settings?.all_groups
    ? t('All groups')
    : (settings?.groups ?? []).join(', ')
  const modelCount = settings?.models?.length ?? 0
  const traceTotal = tracesQuery.data?.total

  let modelDetail: string | null = null
  if (settings) {
    modelDetail =
      modelCount > 0
        ? `${formatNumber(modelCount, locale)} ${t('models')}`
        : t('All models')
  }
  const captureDetailParts = [selectedGroups, modelDetail].filter(
    (part): part is string => Boolean(part)
  )

  const unexportedBytes = summary?.unexported_size ?? 0
  const unexportedRecords = summary?.unexported_records ?? 0
  const unpackagedPercent = clampPercent(
    (unexportedBytes / JSONL_TRIGGER_BYTES) * 100
  )

  const s3Bytes =
    s3 || summary
      ? Math.max(s3?.total_bytes ?? 0, summary?.uploaded_size ?? 0)
      : undefined
  const s3Objects =
    s3 || summary
      ? Math.max(s3?.total_objects ?? 0, summary?.uploaded_chunks ?? 0)
      : undefined

  const archiveAvailable = Boolean(archive?.configured && archive?.reachable)
  const archiveBytes = archiveAvailable
    ? Math.max(
        archive?.total_bytes ?? 0,
        archive?.transferred_bytes ?? 0,
        statusQuery.data?.metrics?.archive_transferred_bytes_total ?? 0
      )
    : statusQuery.data?.metrics?.archive_transferred_bytes_total
  const archiveFiles = archiveAvailable
    ? Math.max(
        archive?.total_files ?? 0,
        archive?.transferred_files ?? 0,
        statusQuery.data?.metrics?.archive_transferred_files_total ?? 0
      )
    : statusQuery.data?.metrics?.archive_transferred_files_total

  const diskFree = storage?.disk_free_bytes
  const diskTotal = storage?.disk_total_bytes
  const trajectoryBytes = storage?.trajectory_total_bytes
  const diskUsed =
    diskFree != null && diskTotal != null
      ? Math.max(0, diskTotal - diskFree)
      : undefined
  const diskPercent =
    diskUsed != null && diskTotal != null
      ? clampPercent((diskUsed / diskTotal) * 100)
      : undefined

  return (
    <section
      aria-label={t('Pipeline overview')}
      className='grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5'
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
            ? captureDetailParts.join(' · ') || EMPTY_PLACEHOLDER
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
        <MetricDetail>
          {traceTotal != null
            ? `${formatNumber(traceTotal, locale)} ${t('records')}`
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
      </MetricCard>

      <MetricCard title={t('Unpackaged data')} icon={Package}>
        <MetricValue>{formatBytes(unexportedBytes, locale)}</MetricValue>
        <MetricDetail>
          {`${formatNumber(unexportedRecords, locale)} ${t('records')}`}
        </MetricDetail>
        <Progress
          value={unpackagedPercent}
          aria-label={t('Unpackaged data progress')}
        />
      </MetricCard>

      <MetricCard title={t('Uploaded to S3')} icon={CloudUpload}>
        <MetricValue>
          {s3Bytes != null ? formatBytes(s3Bytes, locale) : EMPTY_PLACEHOLDER}
        </MetricValue>
        <MetricDetail>
          {s3Objects != null
            ? `${formatNumber(s3Objects, locale)} ${t('objects')}`
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
      </MetricCard>

      <MetricCard title={t('Backed up')} icon={Archive}>
        <MetricValue>
          {archiveBytes != null
            ? formatBytes(archiveBytes, locale)
            : EMPTY_PLACEHOLDER}
        </MetricValue>
        <MetricDetail>
          {archiveFiles != null
            ? `${formatNumber(archiveFiles, locale)} ${t('files')}`
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
      </MetricCard>

      <MetricCard title={t('Local disk')} icon={HardDrive}>
        <MetricValue>
          {diskFree != null
            ? `${formatBytes(diskFree, locale)} ${t('free')}`
            : EMPTY_PLACEHOLDER}
        </MetricValue>
        <MetricDetail>
          {trajectoryBytes != null
            ? `${formatBytes(trajectoryBytes, locale)} ${t('on disk')}`
            : EMPTY_PLACEHOLDER}
        </MetricDetail>
        <Progress value={diskPercent ?? 0} aria-label={t('Disk usage')} />
      </MetricCard>
    </section>
  )
}
