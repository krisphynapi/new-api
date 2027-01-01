import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FileJson, RefreshCw, Trash2, Upload } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Progress } from '@/components/ui/progress'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import {
  createRawUploadDownloadToken,
  deleteGeneratedRawUpload,
  deleteRawUploadChunk,
  getRawUploadStatus,
  prepareRawUpload,
  rawStorageQueryKey,
  rawUploadQueryKey,
  uploadRawChunk,
  type RawUploadChunk,
  type RawUploadChunkStatus,
  type RawUploadPrepareStatus,
  type RawUploadStatus,
} from '../../api'
import { EMPTY_PLACEHOLDER } from './shared'

type StatusFilter = 'all' | RawUploadChunkStatus

const FILTER_OPTIONS: Array<{ value: StatusFilter; labelKey: string }> = [
  { value: 'all', labelKey: 'All statuses' },
  { value: 'ready', labelKey: 'Ready' },
  { value: 'uploading', labelKey: 'Uploading...' },
  { value: 'uploaded', labelKey: 'Uploaded' },
  { value: 'error', labelKey: 'Upload failed' },
]

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

function prepareProgressPercent(
  prepare: RawUploadPrepareStatus | undefined
): number {
  if (!prepare) return 0
  if (prepare.total_bytes > 0) {
    return clampPercent((prepare.processed_bytes / prepare.total_bytes) * 100)
  }
  if (prepare.total_records > 0) {
    return clampPercent(
      (prepare.processed_records / prepare.total_records) * 100
    )
  }
  return 0
}

function chunkUploadPercent(chunk: RawUploadChunk): number {
  if (chunk.size <= 0) return 0
  return clampPercent(((chunk.uploaded_bytes ?? 0) / chunk.size) * 100)
}

export function RawExportStep(props: { onGoToS3?: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [uploadTarget, setUploadTarget] = useState<RawUploadChunk | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RawUploadChunk | null>(null)
  const [confirmDeleteGenerated, setConfirmDeleteGenerated] = useState(false)

  const statusQuery = useQuery({
    queryKey: rawUploadQueryKey,
    queryFn: getRawUploadStatus,
    retry: false,
    meta: { errorToast: false },
    refetchInterval: (query) => {
      const data = query.state.data
      if (data?.prepare?.running) return 2500
      if (data?.chunks?.some((chunk) => chunk.status === 'uploading')) {
        return 1000
      }
      return false
    },
  })

  const invalidateStatus = () => {
    void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
    void queryClient.invalidateQueries({ queryKey: rawStorageQueryKey })
  }

  const prepare = useMutation({
    mutationFn: prepareRawUpload,
    onSuccess: (result) => {
      toast.info(t('Preparation started'))
      queryClient.setQueryData<RawUploadStatus>(rawUploadQueryKey, (current) =>
        current ? { ...current, prepare: result } : current
      )
      invalidateStatus()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to prepare JSONL files')),
  })

  const downloadChunk = useMutation({
    mutationFn: async (chunk: RawUploadChunk) => ({
      chunk,
      token: await createRawUploadDownloadToken(chunk.id),
    }),
    onSuccess: ({ chunk, token }) => {
      const anchor = document.createElement('a')
      anchor.href = token.url
      anchor.download = chunk.file_name
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to start rawdata download')),
  })

  const upload = useMutation({
    mutationFn: (id: string) => uploadRawChunk(id),
    onSuccess: (chunk) => {
      setUploadTarget(null)
      toast.info(t('Upload started for {{file}}.', { file: chunk.file_name }))
      invalidateStatus()
      props.onGoToS3?.()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to start rawdata upload')),
  })

  const deleteChunk = useMutation({
    mutationFn: (id: string) => deleteRawUploadChunk(id),
    onSuccess: (result) => {
      setDeleteTarget(null)
      toast.success(
        t(
          'Deleted {{chunks}} JSONL files and unlinked {{records}} raw logs ({{size}}).',
          {
            chunks: formatNumber(result.deleted_chunks, locale),
            records: formatNumber(result.records, locale),
            size: formatBytes(result.size, locale),
          }
        )
      )
      invalidateStatus()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to delete JSONL files')),
  })

  const deleteGenerated = useMutation({
    mutationFn: deleteGeneratedRawUpload,
    onSuccess: (result) => {
      setConfirmDeleteGenerated(false)
      const message = t(
        'Deleted {{chunks}} generated JSONL files and restored {{records}} raw logs ({{size}}).',
        {
          chunks: formatNumber(result.deleted_chunks, locale),
          records: formatNumber(result.records, locale),
          size: formatBytes(result.size, locale),
        }
      )
      if (result.failed > 0) toast.warning(message)
      else toast.success(message)
      invalidateStatus()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to delete generated JSONL files')),
  })

  if (statusQuery.isPending) {
    return (
      <Card>
        <CardContent>
          <LoadingState />
        </CardContent>
      </Card>
    )
  }

  if (statusQuery.isError || !statusQuery.data) {
    return (
      <Card>
        <CardContent>
          <ErrorState
            description={t('Failed to load JSONL file status')}
            onRetry={() => void statusQuery.refetch()}
          />
        </CardContent>
      </Card>
    )
  }

  const status: RawUploadStatus = statusQuery.data
  const prepareState = status.prepare
  const prepareRunning = prepareState?.running ?? false
  const preparePercent = prepareProgressPercent(prepareState)
  const prepareSpeed = status.metrics?.prepare_bytes_per_second ?? 0
  const busy =
    prepare.isPending ||
    upload.isPending ||
    deleteChunk.isPending ||
    deleteGenerated.isPending

  const chunks = (status.chunks ?? [])
    .filter((chunk) => chunk.status !== 'deleted')
    .filter((chunk) => statusFilter === 'all' || chunk.status === statusFilter)

  const renderStatusBadge = (chunk: RawUploadChunk) => {
    if (chunk.status === 'uploaded') {
      return (
        <div className='space-y-0.5'>
          <Badge variant='secondary'>{t('Uploaded')}</Badge>
          <div className='text-muted-foreground text-xs tabular-nums'>
            {chunk.uploaded_at
              ? new Date(chunk.uploaded_at).toLocaleString(locale)
              : '—'}
          </div>
        </div>
      )
    }
    if (chunk.status === 'uploading') {
      return (
        <div className='min-w-[140px] space-y-1'>
          <Badge variant='warning'>{t('Uploading...')}</Badge>
          <Progress
            value={chunkUploadPercent(chunk)}
            aria-label={t('Upload progress')}
          />
          <div className='text-muted-foreground text-xs tabular-nums'>
            {`${formatNumber(Math.round(chunkUploadPercent(chunk)), locale)}% · ${formatBytes(chunk.uploaded_bytes ?? 0, locale)} / ${formatBytes(chunk.size, locale)}`}
          </div>
        </div>
      )
    }
    if (chunk.error || chunk.status === 'error') {
      return (
        <div className='space-y-0.5'>
          <Badge variant='destructive'>{t('Upload failed')}</Badge>
          {chunk.error && (
            <div className='text-destructive max-w-[240px] text-xs wrap-anywhere'>
              {chunk.error}
            </div>
          )}
        </div>
      )
    }
    return <Badge variant='outline'>{t('Ready')}</Badge>
  }

  const renderActions = (chunk: RawUploadChunk) => {
    const downloading =
      downloadChunk.isPending && downloadChunk.variables?.id === chunk.id
    const download = (
      <Button
        size='sm'
        variant='outline'
        disabled={downloading}
        aria-label={`${t('Download')} ${chunk.file_name}`}
        title={chunk.file_name}
        onClick={() => downloadChunk.mutate(chunk)}
      >
        <Download aria-hidden='true' />
        {downloading ? t('Loading...') : t('Download')}
      </Button>
    )
    if (chunk.status === 'uploaded' || chunk.status === 'uploading') {
      return <div className='flex flex-wrap items-center gap-1'>{download}</div>
    }
    return (
      <div className='flex flex-wrap items-center gap-1'>
        {download}
        <Button
          size='sm'
          variant='outline'
          disabled={busy}
          onClick={() => setUploadTarget(chunk)}
        >
          <Upload aria-hidden='true' />
          {chunk.error || chunk.status === 'error'
            ? t('Retry upload')
            : t('Upload')}
        </Button>
        <Button
          size='sm'
          variant='outline'
          className='text-destructive'
          disabled={busy}
          aria-label={`${t('Delete')} ${chunk.file_name}`}
          onClick={() => setDeleteTarget(chunk)}
        >
          <Trash2 aria-hidden='true' />
          {t('Delete')}
        </Button>
      </div>
    )
  }

  return (
    <div className='flex flex-col gap-4'>
      <Card>
        <CardHeader>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <CardTitle className='text-lg'>
              {t('Prepare JSONL files')}
            </CardTitle>
            <div className='flex flex-wrap gap-2'>
              <Button
                size='sm'
                variant='outline'
                disabled={statusQuery.isFetching || busy}
                onClick={() => void statusQuery.refetch()}
              >
                <RefreshCw aria-hidden='true' />
                {t('Refresh')}
              </Button>
              <Button
                size='sm'
                disabled={prepareRunning || prepare.isPending}
                onClick={() => prepare.mutate()}
              >
                <FileJson aria-hidden='true' />
                {prepare.isPending || prepareRunning
                  ? t('Preparing...')
                  : t('Generate JSONL files')}
              </Button>
            </div>
          </div>
          <CardDescription>
            {t(
              'When unexported data reaches 10 GiB for a model, a JSONL file is generated automatically, uploaded to S3, and then backed up. Use the button below to prepare files manually.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-3'>
          {prepareState &&
            (prepareState.running ||
              prepareState.total_bytes > 0 ||
              prepareState.total_records > 0 ||
              prepareState.error ||
              prepareState.created > 0) && (
              <div
                className='space-y-2 rounded-lg border p-4'
                role='status'
                aria-live='polite'
              >
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <span className='text-sm font-medium'>
                    {t('Preparing JSONL files')}
                  </span>
                  <span className='text-muted-foreground text-sm tabular-nums'>
                    {formatNumber(Math.round(preparePercent), locale)}%
                  </span>
                </div>
                <Progress
                  value={preparePercent}
                  aria-label={t('Preparing JSONL files')}
                />
                <div className='text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums'>
                  <span>
                    {t('Records: {{processed}} / {{total}}', {
                      processed: formatNumber(
                        prepareState.processed_records,
                        locale
                      ),
                      total: formatNumber(prepareState.total_records, locale),
                    })}
                  </span>
                  <span>
                    {t('Bytes: {{processed}} / {{total}}', {
                      processed: formatBytes(
                        prepareState.processed_bytes,
                        locale
                      ),
                      total: formatBytes(prepareState.total_bytes, locale),
                    })}
                  </span>
                  {prepareSpeed > 0 && (
                    <span>{`${formatBytes(prepareSpeed, locale)}/s`}</span>
                  )}
                  {!prepareState.running && prepareState.created > 0 && (
                    <span>
                      {t('Prepared files: {{count}}', {
                        count: formatNumber(prepareState.created, locale),
                      })}
                    </span>
                  )}
                </div>
              </div>
            )}

          {prepareState?.error && (
            <Alert variant='destructive'>
              <AlertTitle>{t('Preparation failed')}</AlertTitle>
              <AlertDescription>{prepareState.error}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <CardTitle className='text-lg'>{t('JSONL files')}</CardTitle>
            <div className='flex flex-wrap items-center gap-2'>
              <Label htmlFor='raw-export-status-filter' className='text-xs'>
                {t('Status')}
              </Label>
              <NativeSelect
                id='raw-export-status-filter'
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as StatusFilter)
                }
              >
                {FILTER_OPTIONS.map((option) => (
                  <NativeSelectOption key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {status.summary.ready_chunks > 0 && (
                <Button
                  size='sm'
                  variant='outline'
                  className='text-destructive'
                  disabled={busy || prepareRunning}
                  onClick={() => setConfirmDeleteGenerated(true)}
                >
                  <Trash2 aria-hidden='true' />
                  {t('Delete generated JSONL files')}
                </Button>
              )}
            </div>
          </div>
          <CardDescription>
            {t(
              'Generated chunks can be downloaded locally, uploaded to S3 manually, or deleted after confirmation.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {chunks.length === 0 ? (
            <EmptyState
              title={t('No JSONL files prepared yet')}
              description={t(
                'Captured raw gateway records will be packaged into JSONL files here.'
              )}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Date')}</TableHead>
                  <TableHead>{t('Model')}</TableHead>
                  <TableHead>{t('File')}</TableHead>
                  <TableHead>{t('Records')}</TableHead>
                  <TableHead>{t('File size')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {chunks.map((chunk) => (
                  <TableRow key={chunk.id}>
                    <TableCell>{chunk.date}</TableCell>
                    <TableCell>{chunk.model}</TableCell>
                    <TableCell className='max-w-[220px] truncate font-mono text-xs'>
                      <span title={chunk.file_name}>{chunk.file_name}</span>
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      {chunk.records > 0
                        ? formatNumber(chunk.records, locale)
                        : EMPTY_PLACEHOLDER}
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      {formatBytes(chunk.size, locale)}
                    </TableCell>
                    <TableCell>{renderStatusBadge(chunk)}</TableCell>
                    <TableCell>{renderActions(chunk)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(uploadTarget)}
        onOpenChange={(open) => {
          if (!open && !upload.isPending) setUploadTarget(null)
        }}
        title={t('Upload {{file}}?', {
          file: uploadTarget?.file_name ?? '',
        })}
        desc={t(
          'Upload {{file}} to S3? The upload runs in the background and local raw logs are marked after completion.',
          { file: uploadTarget?.file_name ?? '' }
        )}
        confirmText={upload.isPending ? t('Uploading...') : t('Upload')}
        isLoading={upload.isPending}
        handleConfirm={() => {
          if (uploadTarget) upload.mutate(uploadTarget.id)
        }}
      />

      <ConfirmDialog
        destructive
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteChunk.isPending) setDeleteTarget(null)
        }}
        title={t('Delete {{file}}?', {
          file: deleteTarget?.file_name ?? '',
        })}
        desc={t(
          'Delete this JSONL file? Local raw logs tied to it are unlinked or removed, while objects already uploaded to S3 are kept. This cannot be undone.',
          { file: deleteTarget?.file_name ?? '' }
        )}
        confirmText={deleteChunk.isPending ? t('Deleting...') : t('Delete')}
        isLoading={deleteChunk.isPending}
        handleConfirm={() => {
          if (deleteTarget) deleteChunk.mutate(deleteTarget.id)
        }}
      />

      <ConfirmDialog
        destructive
        open={confirmDeleteGenerated}
        onOpenChange={(open) => {
          if (!open && !deleteGenerated.isPending) {
            setConfirmDeleteGenerated(false)
          }
        }}
        title={t('Delete generated JSONL files?')}
        desc={t(
          'Delete {{chunks}} generated JSONL files that have not been uploaded? Uploaded files will be kept. This cannot be undone.',
          { chunks: formatNumber(status.summary.ready_chunks, locale) }
        )}
        confirmText={deleteGenerated.isPending ? t('Deleting...') : t('Delete')}
        isLoading={deleteGenerated.isPending}
        handleConfirm={() => deleteGenerated.mutate()}
      />
    </div>
  )
}
