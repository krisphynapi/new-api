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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { HardDrive, RefreshCw, Server } from 'lucide-react'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  getRawArchiveBrowser,
  getRawUploadStatus,
  rawArchiveBrowseQueryKey,
  rawStorageQueryKey,
  rawUploadQueryKey,
  saveRawUploadArchiveSettings,
  type RawArchiveBrowse,
  type RawArchiveFile,
  type RawUploadArchiveRecord,
  type RawUploadArchiveStatus,
  type RawUploadStatus,
} from '../../api'
import { EMPTY_PLACEHOLDER } from './shared'

const STATUS_POLL_INTERVAL = 2000

const ARCHIVE_STAGE_LABELS: Record<string, string> = {
  preparing: 'Preparing JSONL',
  s3_upload: 'Uploading to S3',
  transferring: 'Transferring to archive server',
  verifying: 'Verifying archives',
  cleanup: 'Removing local rawdata',
  idle: 'Archive idle',
}

type ConnectionState = 'connected' | 'not-configured' | 'unavailable'

function formatTime(
  value: string | undefined,
  locale: string | undefined
): string {
  if (!value) return EMPTY_PLACEHOLDER
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return EMPTY_PLACEHOLDER
  return date.toLocaleString(locale)
}

function clampPercent(value: number | null | undefined): number {
  if (value == null || Number.isNaN(value)) return 0
  return Math.min(100, Math.max(0, value))
}

function resolveConnection(
  browse: RawArchiveBrowse | undefined,
  queryError: boolean
): ConnectionState {
  if (queryError) return 'unavailable'
  if (!browse || !browse.configured) return 'not-configured'
  if (!browse.reachable) return 'unavailable'
  return 'connected'
}

function archiveProgressPercent(
  archive: RawUploadArchiveStatus | undefined
): number {
  if (!archive) return 0
  if (archive.progress_total_bytes && archive.progress_total_bytes > 0) {
    if (typeof archive.progress_percent === 'number') {
      return clampPercent(archive.progress_percent)
    }
    return clampPercent(
      ((archive.progress_bytes ?? 0) / archive.progress_total_bytes) * 100
    )
  }
  if (typeof archive.progress_percent === 'number') {
    return clampPercent(archive.progress_percent)
  }
  return 0
}

function ArchiveFileRow(props: {
  file: RawArchiveFile
  locale: string | undefined
}) {
  return (
    <TableRow>
      <TableCell className='max-w-[260px] font-mono text-xs wrap-anywhere'>
        <span title={props.file.name}>{props.file.name}</span>
      </TableCell>
      <TableCell>{formatBytes(props.file.size, props.locale)}</TableCell>
      <TableCell>{formatTime(props.file.modified, props.locale)}</TableCell>
      <TableCell className='max-w-[320px] font-mono text-xs wrap-anywhere break-all'>
        <span title={props.file.path}>{props.file.path}</span>
      </TableCell>
    </TableRow>
  )
}

export function RawArchiveStep() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const refreshRef = useRef(false)

  const statusQuery = useQuery({
    queryKey: rawUploadQueryKey,
    queryFn: getRawUploadStatus,
    retry: false,
    meta: { errorToast: false },
    refetchInterval: (query) => {
      const data = query.state.data
      const activeChunk = data?.chunks?.some(
        (chunk) =>
          chunk.status === 'uploading' ||
          (chunk.archive_status &&
            chunk.archive_status !== 'uploaded' &&
            chunk.archive_status !== 'error')
      )
      if (activeChunk) return STATUS_POLL_INTERVAL
      if (data?.archive?.running) return STATUS_POLL_INTERVAL
      if (data?.prepare?.running) return STATUS_POLL_INTERVAL
      return false
    },
  })

  const browseQuery = useQuery({
    queryKey: rawArchiveBrowseQueryKey,
    queryFn: () => {
      const forceRefresh = refreshRef.current
      refreshRef.current = false
      return getRawArchiveBrowser(forceRefresh)
    },
    retry: false,
    meta: { errorToast: false },
  })

  const saveSettings = useMutation({
    mutationFn: saveRawUploadArchiveSettings,
    onSuccess: (next) => {
      queryClient.setQueryData<RawUploadStatus>(rawUploadQueryKey, (current) =>
        current ? { ...current, archive: next } : current
      )
      toast.success(t('Archive auto-delete setting updated'))
    },
    onError: (error) =>
      handleServerError(error, t('Failed to save archive settings')),
  })

  const status = statusQuery.data
  const archive = status?.archive
  const metrics = status?.metrics
  const browse = browseQuery.data
  const connection = resolveConnection(browse, browseQuery.isError)

  const remotePath =
    browse?.remote_path || archive?.remote_path || EMPTY_PLACEHOLDER
  const transferredFiles = Math.max(
    browse?.transferred_files ?? 0,
    metrics?.archive_transferred_files_total ?? 0,
    browse?.reachable ? browse.total_files : 0
  )
  const transferredBytes = Math.max(
    browse?.transferred_bytes ?? 0,
    metrics?.archive_transferred_bytes_total ?? 0,
    browse?.reachable ? browse.total_bytes : 0
  )
  const archiveSpeed = metrics?.archive_bytes_per_second ?? 0
  const archivePercent = archiveProgressPercent(archive)
  const showProgress = Boolean(
    archive &&
    (archive.progress_total_bytes ||
      typeof archive.progress_percent === 'number')
  )

  const historyRecords = useMemo<RawUploadArchiveRecord[]>(
    () => [...(archive?.history ?? [])].reverse().slice(0, 5),
    [archive?.history]
  )

  const archiveRunning = Boolean(archive?.running)
  const previousArchiveRunningRef = useRef(false)
  useEffect(() => {
    if (previousArchiveRunningRef.current && !archiveRunning) {
      void queryClient.invalidateQueries({
        queryKey: rawArchiveBrowseQueryKey,
      })
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
      void queryClient.invalidateQueries({ queryKey: rawStorageQueryKey })
    }
    previousArchiveRunningRef.current = archiveRunning
  }, [archiveRunning, queryClient])

  const handleRefreshInventory = () => {
    refreshRef.current = true
    void queryClient.invalidateQueries({ queryKey: rawArchiveBrowseQueryKey })
  }

  const connectionBadge = {
    connected: { variant: 'secondary' as const, label: t('Connected') },
    'not-configured': {
      variant: 'outline' as const,
      label: t('Not configured'),
    },
    unavailable: { variant: 'destructive' as const, label: t('Unavailable') },
  }[connection]

  if (statusQuery.isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className='text-lg'>{t('Disk backup')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ErrorState
            description={getServerErrorMessage(
              statusQuery.error,
              t('Failed to load archive status')
            )}
            onRetry={() => void statusQuery.refetch()}
          />
        </CardContent>
      </Card>
    )
  }

  if (statusQuery.isPending) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className='text-lg'>{t('Disk backup')}</CardTitle>
        </CardHeader>
        <CardContent>
          <LoadingState />
        </CardContent>
      </Card>
    )
  }

  const diskTotal = browse?.disk_total_bytes ?? 0
  const diskUsed = browse?.disk_used_bytes ?? 0
  const diskFree = browse?.disk_free_bytes ?? 0
  const diskPercent = clampPercent(
    diskTotal > 0 ? (diskUsed / diskTotal) * 100 : 0
  )
  const archiveError = archive?.error || browse?.error

  function renderInventoryBody(): ReactNode {
    if (browseQuery.isPending) {
      return <LoadingState />
    }
    if (browseQuery.isError) {
      return (
        <ErrorState
          description={getServerErrorMessage(
            browseQuery.error,
            t('Failed to load archive inventory')
          )}
          onRetry={() => void browseQuery.refetch()}
        />
      )
    }
    if (!browse?.configured) {
      return (
        <EmptyState
          title={t('Archive server not configured')}
          description={t(
            'The archive destination has not been configured yet. Check the rawdata archive settings on the server.'
          )}
        />
      )
    }
    if (!browse.reachable) {
      return <EmptyState title={t('No inventory available')} />
    }
    return (
      <div className='space-y-4'>
        <dl className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
          <div className='min-w-0'>
            <dt className='text-muted-foreground text-xs'>{t('Files')}</dt>
            <dd className='text-base font-semibold tabular-nums'>
              {formatNumber(browse.total_files, locale)}
            </dd>
          </div>
          <div className='min-w-0'>
            <dt className='text-muted-foreground text-xs'>
              {t('Inventory size')}
            </dt>
            <dd className='text-base font-semibold tabular-nums'>
              {formatBytes(browse.total_bytes, locale)}
            </dd>
          </div>
          <div className='min-w-0'>
            <dt className='text-muted-foreground text-xs'>
              {t('Transferred files')}
            </dt>
            <dd className='text-base font-semibold tabular-nums'>
              {formatNumber(transferredFiles, locale)}
            </dd>
          </div>
          <div className='min-w-0'>
            <dt className='text-muted-foreground text-xs'>
              {t('Transferred bytes')}
            </dt>
            <dd className='text-base font-semibold tabular-nums'>
              {formatBytes(transferredBytes, locale)}
            </dd>
          </div>
        </dl>

        <div className='space-y-2 rounded-lg border p-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex items-center gap-2 text-sm'>
              <HardDrive aria-hidden='true' />
              <span>{t('Remote disk')}</span>
            </div>
            <span className='text-muted-foreground text-xs tabular-nums'>
              {t('{{used}} / {{total}} · {{free}} free', {
                used: formatBytes(diskUsed, locale),
                total: formatBytes(diskTotal, locale),
                free: formatBytes(diskFree, locale),
              })}
            </span>
          </div>
          <Progress value={diskPercent} aria-label={t('Remote disk usage')} />
        </div>

        {browse.files.length === 0 ? (
          <EmptyState
            title={t('No files archived yet')}
            description={t('The remote archive directory is empty.')}
          />
        ) : (
          <Table>
            <TableCaption className='sr-only'>
              {t('Remote archive files')}
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Name')}</TableHead>
                <TableHead>{t('Size')}</TableHead>
                <TableHead>{t('Modified')}</TableHead>
                <TableHead>{t('Path')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {browse.files.map((file) => (
                <ArchiveFileRow
                  key={file.path || file.name}
                  file={file}
                  locale={locale}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    )
  }

  return (
    <div className='space-y-6'>
      <Card>
        <CardHeader>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div>
              <CardTitle className='text-lg'>{t('Disk backup')}</CardTitle>
              <CardDescription>
                {t(
                  'Package JSONL chunks are backed up to the remote archive server after verification.'
                )}
              </CardDescription>
            </div>
            <Badge variant={connectionBadge.variant}>
              <Server aria-hidden='true' />
              {connectionBadge.label}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className='space-y-4'>
          <dl className='grid gap-3 sm:grid-cols-2'>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>
                {t('Remote path')}
              </dt>
              <dd className='font-mono text-sm wrap-anywhere break-all'>
                {remotePath}
              </dd>
            </div>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>
                {t('Transferred to archive')}
              </dt>
              <dd className='text-sm tabular-nums'>
                {t('{{files}} files · {{bytes}}', {
                  files: formatNumber(transferredFiles, locale),
                  bytes: formatBytes(transferredBytes, locale),
                })}
              </dd>
            </div>
          </dl>

          {connection === 'unavailable' && archiveError && (
            <Alert variant='destructive'>
              <AlertTitle>{t('Archive server unavailable')}</AlertTitle>
              <AlertDescription>{archiveError}</AlertDescription>
            </Alert>
          )}

          <div className='flex items-start justify-between gap-4 border-t pt-4'>
            <div className='space-y-1'>
              <Label htmlFor='raw-archive-auto-delete'>
                {t('Delete local file after backup')}
              </Label>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Remove the local rawdata and generated JSONL only after the archive server transfer has been verified.'
                )}
              </p>
            </div>
            <Switch
              id='raw-archive-auto-delete'
              checked={Boolean(archive?.auto_delete)}
              disabled={saveSettings.isPending}
              onCheckedChange={(checked) =>
                saveSettings.mutate(Boolean(checked))
              }
            />
          </div>
        </CardContent>
      </Card>

      {archive && (
        <Card>
          <CardHeader>
            <CardTitle className='text-base'>
              {t('Live archive transfer')}
            </CardTitle>
          </CardHeader>
          <CardContent className='space-y-3'>
            <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-sm'>
              <Badge variant={archive.running ? 'warning' : 'secondary'}>
                {t(
                  ARCHIVE_STAGE_LABELS[archive.stage ?? 'idle'] ??
                    archive.stage ??
                    t('Archive idle')
                )}
              </Badge>
              {archive.file_name && (
                <span className='font-mono text-xs wrap-anywhere break-all'>
                  {archive.file_name}
                </span>
              )}
              {archive.archive_size ? (
                <span className='text-muted-foreground text-xs tabular-nums'>
                  {formatBytes(archive.archive_size, locale)}
                </span>
              ) : null}
              <span className='text-muted-foreground text-xs tabular-nums'>
                {t('{{speed}}/s', {
                  speed: formatBytes(archiveSpeed, locale),
                })}
              </span>
            </div>

            {showProgress && (
              <div className='space-y-1'>
                <Progress
                  value={archivePercent}
                  aria-label={t('Archive progress')}
                />
                <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums'>
                  <span>
                    {t('{{percent}}% · {{processed}} / {{total}}', {
                      percent: formatNumber(Math.round(archivePercent), locale),
                      processed: formatBytes(
                        archive.progress_bytes ?? 0,
                        locale
                      ),
                      total: formatBytes(
                        archive.progress_total_bytes ?? 0,
                        locale
                      ),
                    })}
                  </span>
                </div>
              </div>
            )}

            {archive.error && (
              <p className='text-destructive text-sm wrap-anywhere'>
                {archive.error}
              </p>
            )}

            {historyRecords.length > 0 && (
              <div className='space-y-2 border-t pt-3'>
                <p className='text-muted-foreground text-xs'>
                  {t('Recent archive history')}
                </p>
                <ul className='space-y-2'>
                  {historyRecords.map((record) => (
                    <li
                      key={record.chunk_id || record.file_name}
                      className='flex flex-wrap items-center gap-x-3 gap-y-1 text-sm'
                    >
                      <span className='font-mono text-xs wrap-anywhere break-all'>
                        {record.file_name}
                      </span>
                      <span className='text-muted-foreground text-xs'>
                        {formatTime(record.time, locale)}
                      </span>
                      <span className='text-muted-foreground text-xs tabular-nums'>
                        {formatBytes(
                          record.archive_size || record.size,
                          locale
                        )}
                      </span>
                      <Badge
                        variant={
                          record.status === 'error'
                            ? 'destructive'
                            : 'secondary'
                        }
                      >
                        {record.status}
                      </Badge>
                      {record.error && (
                        <span className='text-destructive text-xs wrap-anywhere'>
                          {record.error}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <CardTitle className='text-base'>
              {t('Remote archive inventory')}
            </CardTitle>
            <Button
              size='sm'
              variant='outline'
              onClick={handleRefreshInventory}
              disabled={browseQuery.isFetching}
            >
              <RefreshCw aria-hidden='true' />
              {t('Refresh archive inventory')}
            </Button>
          </div>
        </CardHeader>
        <CardContent>{renderInventoryBody()}</CardContent>
      </Card>
    </div>
  )
}
