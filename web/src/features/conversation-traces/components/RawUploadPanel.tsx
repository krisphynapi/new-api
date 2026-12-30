import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, Download, RefreshCw, Trash2, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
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
  createRawUploadDownloadToken,
  deleteGeneratedRawUpload,
  deleteRawUploadChunk,
  deleteUploadedRawData,
  getRawUploadStatus,
  prepareRawUpload,
  rawUploadQueryKey,
  saveRawUploadArchiveSettings,
  saveRawUploadSettings,
  uploadRawChunk,
  type RawUploadArchiveStatus,
  type RawUploadChunk,
  type RawUploadPrepareStatus,
  type RawUploadSettings,
  type RawUploadStatus,
  type RawUploadSummary,
} from '../api'

const ARCHIVE_STAGE_LABELS: Record<string, string> = {
  preparing: 'Preparing JSONL',
  s3_upload: 'Uploading to S3',
  compressing: 'Compressing with xz',
  transferring: 'Transferring to archive server',
  tgvault: 'Uploading to tgvault',
  verifying: 'Verifying archives',
  cleanup: 'Removing local rawdata',
  idle: 'Archive idle',
}

const EMPTY_SUMMARY: RawUploadSummary = {
  unexported_records: 0,
  unexported_size: 0,
  uploaded_records: 0,
  uploaded_size: 0,
  ready_chunks: 0,
  uploaded_chunks: 0,
}

const EMPTY_SETTINGS: RawUploadSettings = {
  endpoint: '',
  bucket: '',
  region: '',
  prefix: '',
  access_key: '',
  secret_key: '',
  proxy: '',
}

function formatTime(
  value: string | undefined,
  locale: string | undefined
): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(locale)
}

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

function formatElapsed(
  start: string | undefined,
  end: string | undefined
): string {
  if (!start) return ''
  const startMs = Date.parse(start)
  const endMs = end ? Date.parse(end) : Date.now()
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return ''
  const total = Math.max(0, Math.floor((endMs - startMs) / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

export function RawUploadPanel(props: { onChanged?: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const [form, setForm] = useState<RawUploadSettings>(EMPTY_SETTINGS)
  const [formInitialized, setFormInitialized] = useState(false)
  const [uploadTarget, setUploadTarget] = useState<RawUploadChunk | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmDeleteGenerated, setConfirmDeleteGenerated] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false)
  const uploadingRef = useRef<Set<string>>(new Set())
  const prepareRunningRef = useRef(false)
  const onChangedRef = useRef(props.onChanged)
  onChangedRef.current = props.onChanged

  const statusQuery = useQuery({
    queryKey: rawUploadQueryKey,
    queryFn: getRawUploadStatus,
    retry: false,
    meta: { errorToast: false },
    refetchInterval: (query) => {
      const data = query.state.data
      if (
        data?.chunks?.some(
          (chunk) =>
            chunk.status === 'uploading' ||
            chunk.archive_status === 'compressing' ||
            (chunk.archive_status &&
              chunk.archive_status !== 'uploaded' &&
              chunk.archive_status !== 'error')
        )
      ) {
        return 1000
      }
      if (data?.archive?.running) return 2000
      return data?.prepare?.running ? 2500 : false
    },
  })
  const settings = statusQuery.data?.settings

  useEffect(() => {
    const chunks = statusQuery.data?.chunks
    if (!chunks) return
    const uploading = new Set(
      chunks
        .filter((chunk) => chunk.status === 'uploading')
        .map((chunk) => chunk.id)
    )
    const previous = uploadingRef.current
    const completed = chunks.some(
      (chunk) => previous.has(chunk.id) && chunk.status !== 'uploading'
    )
    uploadingRef.current = uploading
    if (completed) onChangedRef.current?.()
  }, [statusQuery.data?.chunks])

  useEffect(() => {
    const chunks = statusQuery.data?.chunks
    if (!chunks) return
    const selectable = new Set(
      chunks
        .filter(
          (chunk) => chunk.status !== 'deleted' && chunk.status !== 'uploading'
        )
        .map((chunk) => chunk.id)
    )
    setSelectedIds((current) => {
      const next = new Set([...current].filter((id) => selectable.has(id)))
      return next.size === current.size ? current : next
    })
  }, [statusQuery.data?.chunks])

  useEffect(() => {
    const prepareState = statusQuery.data?.prepare
    if (!prepareState) return
    const wasRunning = prepareRunningRef.current
    prepareRunningRef.current = prepareState.running
    if (!wasRunning || prepareState.running) return
    const missing = prepareState.missing_records ?? 0
    if (missing > 0) {
      toast.warning(
        t('Removed {{count}} stale rawdata records whose files were missing.', {
          count: formatNumber(missing, locale),
        })
      )
    }
    if (prepareState.error) {
      toast.error(prepareState.error || t('Failed to prepare JSONL files'))
    } else if (prepareState.created > 0) {
      toast.success(
        t('Prepared {{count}} JSONL files.', {
          count: formatNumber(prepareState.created, locale),
        })
      )
    } else if (missing === 0) {
      toast.info(
        t(
          'No model has 10 GiB of unexported data yet. Uploaded rawdata is excluded.'
        )
      )
    }
    onChangedRef.current?.()
  }, [statusQuery.data?.prepare, t, locale])

  useEffect(() => {
    if (!settings || formInitialized) return
    setForm({
      endpoint: settings.endpoint ?? '',
      bucket: settings.bucket ?? '',
      region: settings.region ?? '',
      prefix: settings.prefix ?? '',
      access_key: settings.access_key ?? '',
      secret_key: '',
      proxy: settings.proxy ?? '',
    })
    setFormInitialized(true)
  }, [settings, formInitialized])

  const saveSettings = useMutation({
    mutationFn: saveRawUploadSettings,
    onSuccess: (next) => {
      setForm({
        endpoint: next.endpoint,
        bucket: next.bucket,
        region: next.region,
        prefix: next.prefix,
        access_key: next.access_key,
        secret_key: '',
        proxy: next.proxy ?? '',
      })
      setFormInitialized(true)
      queryClient.setQueryData<RawUploadStatus>(rawUploadQueryKey, (current) =>
        current ? { ...current, settings: next } : current
      )
      toast.success(t('Rawdata upload settings saved'))
    },
    onError: (error) =>
      handleServerError(error, t('Failed to save rawdata upload settings')),
  })
  const saveArchiveSettings = useMutation({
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
  const prepare = useMutation({
    mutationFn: prepareRawUpload,
    onSuccess: (result) => {
      toast.info(t('Preparation started'))
      prepareRunningRef.current = result.running
      queryClient.setQueryData<RawUploadStatus>(rawUploadQueryKey, (current) =>
        current ? { ...current, prepare: result } : current
      )
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
    },
    onError: (error) =>
      handleServerError(error, t('Failed to prepare JSONL files')),
  })
  const upload = useMutation({
    mutationFn: uploadRawChunk,
    onSuccess: (chunk) => {
      setUploadTarget(null)
      toast.info(t('Upload started for {{file}}.', { file: chunk.file_name }))
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
      props.onChanged?.()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to start rawdata upload')),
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
  const removeGenerated = useMutation({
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
      if (result.failed > 0) {
        toast.warning(
          t('Generated JSONL cleanup had {{failed}} failed.', {
            failed: formatNumber(result.failed, locale),
          })
        )
      }
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
      props.onChanged?.()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to delete generated JSONL files')),
  })
  const removeUploaded = useMutation({
    mutationFn: deleteUploadedRawData,
    onSuccess: (result) => {
      setConfirmDelete(false)
      const message = t(
        'Deleted {{deleted}} uploaded raw logs and {{chunks}} JSONL files.',
        {
          deleted: formatNumber(result.deleted, locale),
          chunks: formatNumber(result.deleted_chunks, locale),
        }
      )
      if (result.failed > 0) toast.warning(message)
      else toast.success(message)
      if (result.failed > 0) {
        toast.warning(
          t('Uploaded raw data deletion had {{failed}} failed.', {
            failed: formatNumber(result.failed, locale),
          })
        )
      }
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
      props.onChanged?.()
    },
    onError: (error) =>
      handleServerError(error, t('Failed to delete uploaded raw data')),
  })

  const removeSelected = useMutation({
    mutationFn: async (chunks: RawUploadChunk[]) => {
      const total = { deleted_chunks: 0, records: 0, size: 0, failed: 0 }
      for (const chunk of chunks) {
        const result = await deleteRawUploadChunk(chunk.id)
        total.deleted_chunks += result.deleted_chunks
        total.records += result.records
        total.size += result.size
        total.failed += result.failed
      }
      return total
    },
    onSuccess: (result) => {
      setConfirmDeleteSelected(false)
      setSelectedIds(new Set())
      const message = t(
        'Deleted {{chunks}} JSONL files and unlinked {{records}} raw logs ({{size}}).',
        {
          chunks: formatNumber(result.deleted_chunks, locale),
          records: formatNumber(result.records, locale),
          size: formatBytes(result.size, locale),
        }
      )
      if (result.failed > 0) toast.warning(message)
      else toast.success(message)
      if (result.failed > 0) {
        toast.warning(
          t('Selected JSONL deletion had {{failed}} failed.', {
            failed: formatNumber(result.failed, locale),
          })
        )
      }
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
      props.onChanged?.()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to delete selected JSONL files'))
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
      props.onChanged?.()
    },
  })

  if (statusQuery.isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className='text-lg'>{t('Rawdata upload')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ErrorState
            description={getServerErrorMessage(
              statusQuery.error,
              t('Failed to load raw upload status')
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
          <CardTitle className='text-lg'>{t('Rawdata upload')}</CardTitle>
        </CardHeader>
        <CardContent>
          <LoadingState />
        </CardContent>
      </Card>
    )
  }
  if (!statusQuery.data?.settings) return null

  const summary = statusQuery.data.summary ?? EMPTY_SUMMARY
  const archive = statusQuery.data.archive
  let archiveBadgeVariant: 'destructive' | 'warning' | 'secondary' | 'outline' =
    'outline'
  let archiveBadgeLabel = t('Archive not configured')
  if (archive?.error) {
    archiveBadgeVariant = 'destructive'
    archiveBadgeLabel = t('Archive error')
  } else if (archive?.running) {
    archiveBadgeVariant = 'warning'
    archiveBadgeLabel = t('Archiving...')
  } else if (archive?.configured) {
    archiveBadgeVariant = 'secondary'
    archiveBadgeLabel = t('Archive enabled')
  }
  const archivePercent = archiveProgressPercent(archive)
  const archiveElapsed = archive
    ? formatElapsed(archive.stage_started_at, archive.updated_at)
    : ''
  const showArchiveProgress = Boolean(
    archive?.running &&
    (archive.progress_total_bytes ||
      typeof archive.progress_percent === 'number' ||
      archive.stage)
  )
  const chunks = (statusQuery.data.chunks ?? []).filter(
    (chunk) => chunk.status !== 'deleted'
  )
  const selectableChunks = chunks.filter(
    (chunk) => chunk.status !== 'uploading'
  )
  const selectedChunks = selectableChunks.filter((chunk) =>
    selectedIds.has(chunk.id)
  )
  const allSelected =
    selectableChunks.length > 0 &&
    selectedChunks.length === selectableChunks.length
  const selectedSize = selectedChunks.reduce(
    (total, chunk) => total + chunk.size,
    0
  )
  const toggleChunk = (id: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }
  const toggleAll = (checked: boolean) => {
    setSelectedIds(
      checked ? new Set(selectableChunks.map((chunk) => chunk.id)) : new Set()
    )
  }
  const prepareState = statusQuery.data.prepare
  const prepareRunning = prepareState?.running ?? false
  const preparePercent = prepareProgressPercent(prepareState)
  const showPrepareProgress = Boolean(
    prepareState &&
    (prepareState.running ||
      prepareState.total_bytes > 0 ||
      prepareState.total_records > 0 ||
      prepareState.error ||
      prepareState.created > 0)
  )
  const busy =
    prepare.isPending ||
    upload.isPending ||
    removeGenerated.isPending ||
    removeUploaded.isPending ||
    removeSelected.isPending
  const refreshPending = statusQuery.isFetching || busy
  const metrics = [
    {
      label: t('Unexported records'),
      value: formatNumber(summary.unexported_records, locale),
    },
    {
      label: t('Unexported size'),
      value: formatBytes(summary.unexported_size, locale),
    },
    {
      label: t('Uploaded records'),
      value: formatNumber(summary.uploaded_records, locale),
    },
    {
      label: t('Uploaded size'),
      value: formatBytes(summary.uploaded_size, locale),
    },
    {
      label: t('Ready files'),
      value: formatNumber(summary.ready_chunks, locale),
    },
    {
      label: t('Uploaded files'),
      value: formatNumber(summary.uploaded_chunks, locale),
    },
  ]

  const renderChunkStatus = (chunk: RawUploadChunk) => {
    if (chunk.status === 'uploaded') {
      return (
        <div className='space-y-0.5'>
          <Badge variant='secondary'>{t('Uploaded')}</Badge>
          <div className='text-muted-foreground text-xs'>
            {formatTime(chunk.uploaded_at, locale)}
          </div>
        </div>
      )
    }
    if (chunk.status === 'uploading') {
      const percent = chunkUploadPercent(chunk)
      const uploaded = chunk.uploaded_bytes ?? 0
      return (
        <div className='min-w-[140px] space-y-1'>
          <Badge variant='warning'>{t('Uploading...')}</Badge>
          <Progress value={percent} aria-label={t('Upload progress')} />
          <div className='text-muted-foreground text-xs tabular-nums'>
            {`${formatNumber(Math.round(percent), locale)}% · ${formatBytes(uploaded, locale)} / ${formatBytes(chunk.size, locale)}`}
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

  const renderChunkAction = (chunk: RawUploadChunk) => {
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
      </div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <CardTitle className='text-lg'>{t('Rawdata upload')}</CardTitle>
          <div className='flex flex-wrap gap-2'>
            <Button
              size='sm'
              variant='outline'
              disabled={refreshPending}
              onClick={() => void statusQuery.refetch()}
            >
              <RefreshCw aria-hidden='true' />
              {t('Refresh')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              disabled={busy || prepareRunning}
              onClick={() => prepare.mutate()}
            >
              <Archive aria-hidden='true' />
              {prepare.isPending || prepareRunning
                ? t('Preparing...')
                : t('Prepare JSONL files')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              className='text-destructive'
              disabled={busy || prepareRunning || selectedChunks.length <= 0}
              onClick={() => setConfirmDeleteSelected(true)}
            >
              <Trash2 aria-hidden='true' />
              {t('Delete selected ({{count}})', {
                count: selectedChunks.length,
              })}
            </Button>
            <Button
              size='sm'
              variant='outline'
              className='text-destructive'
              disabled={busy || prepareRunning || summary.ready_chunks <= 0}
              onClick={() => setConfirmDeleteGenerated(true)}
            >
              <Trash2 aria-hidden='true' />
              {t('Delete generated JSONL files')}
            </Button>
            <Button
              size='sm'
              variant='outline'
              className='text-destructive'
              disabled={busy || prepareRunning || summary.uploaded_records <= 0}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 aria-hidden='true' />
              {t('Delete uploaded raw data')}
            </Button>
          </div>
        </div>
        <CardDescription>
          {t(
            'When unexported Rawdata reaches 10 GiB per model, a JSONL chunk is generated and uploaded to S3 automatically, then compressed with xz and archived to tgvault and the archive server before local rawdata is removed. Manual controls remain available for recovery.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-5'>
        <dl className='grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6'>
          {metrics.map((metric) => (
            <div key={metric.label} className='min-w-0 wrap-anywhere'>
              <dt className='text-muted-foreground text-xs'>{metric.label}</dt>
              <dd className='text-foreground text-base font-semibold tabular-nums'>
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>

        {showPrepareProgress && prepareState && (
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
                  processed: formatBytes(prepareState.processed_bytes, locale),
                  total: formatBytes(prepareState.total_bytes, locale),
                })}
              </span>
              {!prepareState.running && prepareState.created > 0 && (
                <span>
                  {t('Prepared files: {{count}}', {
                    count: formatNumber(prepareState.created, locale),
                  })}
                </span>
              )}
            </div>
            {prepareState.error && (
              <p className='text-destructive text-sm wrap-anywhere'>
                {prepareState.error}
              </p>
            )}
          </div>
        )}

        {archive && (
          <div
            className='space-y-2 rounded-lg border p-4'
            role='status'
            aria-live='polite'
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <span className='text-sm font-medium'>
                {t('Automatic archive pipeline')}
              </span>
              <Badge variant={archiveBadgeVariant}>{archiveBadgeLabel}</Badge>
            </div>
            {archive.running && (
              <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs'>
                <span>
                  {t('Archive stage: {{stage}}', {
                    stage: t(
                      ARCHIVE_STAGE_LABELS[archive.stage ?? 'idle'] ??
                        archive.stage ??
                        ''
                    ),
                  })}
                </span>
                {archive.file_name && (
                  <span className='font-mono wrap-anywhere'>
                    {archive.file_name}
                  </span>
                )}
                {archive.archive_size ? (
                  <span>{formatBytes(archive.archive_size, locale)}</span>
                ) : null}
                {archiveElapsed ? (
                  <span>
                    {t('Stage elapsed: {{duration}}', {
                      duration: archiveElapsed,
                    })}
                  </span>
                ) : null}
              </div>
            )}
            {showArchiveProgress && (
              <div className='space-y-1'>
                <Progress
                  value={archivePercent}
                  aria-label={t('Archive progress')}
                />
                <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums'>
                  <span>
                    {archive.progress_total_bytes
                      ? `${formatNumber(Math.round(archivePercent), locale)}% · ${formatBytes(archive.progress_bytes ?? 0, locale)} / ${formatBytes(archive.progress_total_bytes, locale)}`
                      : `${formatNumber(Math.round(archivePercent), locale)}%`}
                  </span>
                </div>
              </div>
            )}
            {archive.tg_path && (
              <div className='text-muted-foreground text-xs wrap-anywhere'>
                {t('tgvault path: {{path}}', { path: archive.tg_path })}
              </div>
            )}
            {archive.error && (
              <p className='text-destructive text-sm wrap-anywhere'>
                {archive.error}
              </p>
            )}
            {archive.history && archive.history.length > 0 && (
              <div className='text-muted-foreground text-xs'>
                {t('Archived {{count}} chunks. Latest: {{file}}', {
                  count: formatNumber(archive.history.length, locale),
                  file: archive.history.at(-1)?.file_name ?? '',
                })}
              </div>
            )}
            <div className='flex items-start justify-between gap-4 border-t pt-3'>
              <div className='space-y-1'>
                <Label htmlFor='raw-archive-auto-delete'>
                  {t('Auto-delete after archive')}
                </Label>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Delete local Rawdata and generated JSONL only after S3 upload, archive server transfer and tgvault upload are fully verified.'
                  )}
                </p>
              </div>
              <Switch
                id='raw-archive-auto-delete'
                checked={archive.auto_delete}
                disabled={saveArchiveSettings.isPending}
                onCheckedChange={(checked) =>
                  saveArchiveSettings.mutate(Boolean(checked))
                }
              />
            </div>
          </div>
        )}

        <form
          aria-label={t('S3 upload settings')}
          className='space-y-3 rounded-lg border p-4'
          onSubmit={(event) => {
            event.preventDefault()
            saveSettings.mutate({
              endpoint: form.endpoint.trim(),
              bucket: form.bucket.trim(),
              region: form.region.trim(),
              prefix: form.prefix.trim(),
              access_key: form.access_key.trim(),
              secret_key: form.secret_key?.trim() || undefined,
              proxy: form.proxy.trim(),
            })
          }}
        >
          <div className='space-y-1'>
            <h3 className='font-medium'>{t('S3 upload settings')}</h3>
          </div>
          <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
            <div className='space-y-2'>
              <Label htmlFor='raw-upload-endpoint'>{t('Endpoint')}</Label>
              <Input
                id='raw-upload-endpoint'
                value={form.endpoint}
                onChange={(event) =>
                  setForm({ ...form, endpoint: event.target.value })
                }
                placeholder='https://s3.ap-southeast-1.amazonaws.com'
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='raw-upload-bucket'>{t('Bucket')}</Label>
              <Input
                id='raw-upload-bucket'
                value={form.bucket}
                onChange={(event) =>
                  setForm({ ...form, bucket: event.target.value })
                }
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='raw-upload-region'>{t('Region')}</Label>
              <Input
                id='raw-upload-region'
                value={form.region}
                onChange={(event) =>
                  setForm({ ...form, region: event.target.value })
                }
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='raw-upload-prefix'>{t('Prefix')}</Label>
              <Input
                id='raw-upload-prefix'
                value={form.prefix}
                onChange={(event) =>
                  setForm({ ...form, prefix: event.target.value })
                }
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='raw-upload-access-key'>
                {t('Access key ID')}
              </Label>
              <Input
                id='raw-upload-access-key'
                value={form.access_key}
                autoComplete='off'
                onChange={(event) =>
                  setForm({ ...form, access_key: event.target.value })
                }
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='raw-upload-secret-key'>{t('Secret key')}</Label>
              <Input
                id='raw-upload-secret-key'
                type='password'
                value={form.secret_key ?? ''}
                autoComplete='new-password'
                placeholder={
                  statusQuery.data.settings.secret_configured
                    ? t('Leave blank to keep the existing secret key')
                    : ''
                }
                onChange={(event) =>
                  setForm({ ...form, secret_key: event.target.value })
                }
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='raw-upload-proxy'>{t('Proxy')}</Label>
              <Input
                id='raw-upload-proxy'
                value={form.proxy}
                autoComplete='off'
                placeholder='http://user:pass@host:port or socks5://host:port'
                onChange={(event) =>
                  setForm({ ...form, proxy: event.target.value })
                }
              />
              <p className='text-muted-foreground text-xs'>
                {t('Optional HTTP/HTTPS or SOCKS5 proxy for S3 uploads')}
              </p>
            </div>
          </div>
          <Button size='sm' type='submit' disabled={saveSettings.isPending}>
            {t('Save S3 settings')}
          </Button>
        </form>

        <Table>
          <TableCaption className='sr-only'>
            {t('Rawdata JSONL files')}
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead className='w-8'>
                <Checkbox
                  aria-label={t('Select all JSONL files')}
                  checked={allSelected}
                  indeterminate={selectedChunks.length > 0 && !allSelected}
                  disabled={selectableChunks.length === 0}
                  onCheckedChange={(checked) => toggleAll(Boolean(checked))}
                />
              </TableHead>
              <TableHead>{t('Date')}</TableHead>
              <TableHead>{t('Model')}</TableHead>
              <TableHead>{t('File')}</TableHead>
              <TableHead>{t('Records')}</TableHead>
              <TableHead>{t('File size')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead>{t('S3 URI')}</TableHead>
              <TableHead>{t('Actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {chunks.map((chunk) => (
              <TableRow
                key={chunk.id}
                data-state={selectedIds.has(chunk.id) ? 'selected' : undefined}
              >
                <TableCell>
                  <Checkbox
                    aria-label={t('Select {{file}}', {
                      file: chunk.file_name,
                    })}
                    checked={selectedIds.has(chunk.id)}
                    disabled={chunk.status === 'uploading'}
                    onCheckedChange={(checked) =>
                      toggleChunk(chunk.id, Boolean(checked))
                    }
                  />
                </TableCell>
                <TableCell>{chunk.date}</TableCell>
                <TableCell>{chunk.model}</TableCell>
                <TableCell className='max-w-[220px] truncate font-mono text-xs'>
                  <span title={chunk.file_name}>{chunk.file_name}</span>
                </TableCell>
                <TableCell>{formatNumber(chunk.records, locale)}</TableCell>
                <TableCell>{formatBytes(chunk.size, locale)}</TableCell>
                <TableCell>{renderChunkStatus(chunk)}</TableCell>
                <TableCell className='max-w-[260px] truncate font-mono text-xs'>
                  <span title={chunk.s3_uri}>{chunk.s3_uri}</span>
                </TableCell>
                <TableCell>{renderChunkAction(chunk)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {chunks.length === 0 && (
          <p className='text-muted-foreground text-sm'>
            {t('No rawdata JSONL files prepared yet.')}
          </p>
        )}
      </CardContent>
      <ConfirmDialog
        open={Boolean(uploadTarget)}
        onOpenChange={(open) => {
          if (!open && !upload.isPending) setUploadTarget(null)
        }}
        title={t('Upload {{file}}?', {
          file: uploadTarget?.file_name ?? '',
        })}
        desc={t(
          'Upload {{file}} to {{uri}}? The upload runs in the background and local raw logs are marked after completion.',
          {
            file: uploadTarget?.file_name ?? '',
            uri: uploadTarget?.s3_uri ?? '',
          }
        )}
        confirmText={upload.isPending ? t('Starting...') : t('Upload')}
        isLoading={upload.isPending}
        handleConfirm={() => {
          if (uploadTarget) upload.mutate(uploadTarget.id)
        }}
      />
      <ConfirmDialog
        destructive
        open={confirmDeleteSelected}
        onOpenChange={(open) => {
          if (!open && !removeSelected.isPending) {
            setConfirmDeleteSelected(false)
          }
        }}
        title={t('Delete selected JSONL files?')}
        desc={t(
          'Delete {{chunks}} selected JSONL files ({{size}})? Local raw logs tied to them are unlinked or removed, while objects already uploaded to S3 are kept. This cannot be undone.',
          {
            chunks: formatNumber(selectedChunks.length, locale),
            size: formatBytes(selectedSize, locale),
          }
        )}
        confirmText={removeSelected.isPending ? t('Deleting...') : t('Delete')}
        isLoading={removeSelected.isPending}
        handleConfirm={() => removeSelected.mutate(selectedChunks)}
      />
      <ConfirmDialog
        destructive
        open={confirmDeleteGenerated}
        onOpenChange={(open) => {
          if (!open && !removeGenerated.isPending) {
            setConfirmDeleteGenerated(false)
          }
        }}
        title={t('Delete generated JSONL files?')}
        desc={t(
          'Delete {{chunks}} generated JSONL files that have not been uploaded? Uploaded files will be kept. This cannot be undone.',
          { chunks: formatNumber(summary.ready_chunks, locale) }
        )}
        confirmText={removeGenerated.isPending ? t('Deleting...') : t('Delete')}
        isLoading={removeGenerated.isPending}
        handleConfirm={() => removeGenerated.mutate()}
      />
      <ConfirmDialog
        destructive
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!open && !removeUploaded.isPending) setConfirmDelete(false)
        }}
        title={t('Delete uploaded raw data?')}
        desc={t(
          'Delete {{count}} uploaded raw logs and {{chunks}} local JSONL files ({{size}})? This cannot be undone.',
          {
            count: formatNumber(summary.uploaded_records, locale),
            chunks: formatNumber(summary.uploaded_chunks, locale),
            size: formatBytes(summary.uploaded_size, locale),
          }
        )}
        confirmText={removeUploaded.isPending ? t('Deleting...') : t('Delete')}
        isLoading={removeUploaded.isPending}
        handleConfirm={() => removeUploaded.mutate()}
      />
    </Card>
  )
}
