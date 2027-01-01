import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUp, Folder, FolderOpen, History, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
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
  getRawS3Browser,
  rawS3BrowseQueryKey,
  rawUploadQueryKey,
  reconcileRawS3,
  type RawS3Browse,
  type RawS3File,
  type RawS3Folder,
} from '../../api'

function formatTime(
  value: string | undefined,
  locale: string | undefined
): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(locale)
}

function relativeSegments(data: RawS3Browse): string[] {
  const rootPrefix = data.root_prefix ?? ''
  const relative = data.prefix.startsWith(rootPrefix)
    ? data.prefix.slice(rootPrefix.length)
    : data.prefix
  return relative.split('/').filter(Boolean)
}

function parentPrefix(data: RawS3Browse, segments: string[]): string {
  const rootPrefix = data.root_prefix ?? ''
  if (segments.length <= 1) return rootPrefix
  return `${rootPrefix}${segments.slice(0, -1).join('/')}/`
}

export function RawS3Browser() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const [prefix, setPrefix] = useState('')
  const [nonce, setNonce] = useState(0)

  const browseQuery = useQuery({
    queryKey: [...rawS3BrowseQueryKey, prefix, nonce],
    queryFn: () => getRawS3Browser(prefix || undefined, nonce > 0),
    retry: false,
    meta: { errorToast: false },
  })

  const syncHistory = useMutation({
    mutationFn: reconcileRawS3,
    onSuccess: (result) => {
      toast.success(
        t(
          'S3 history synced: {{imported}} imported, {{updated}} updated, {{skipped}} skipped.',
          {
            imported: formatNumber(result.imported, locale),
            updated: formatNumber(result.updated, locale),
            skipped: formatNumber(result.skipped, locale),
          }
        )
      )
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
      void queryClient.invalidateQueries({ queryKey: rawS3BrowseQueryKey })
    },
    onError: (error) =>
      handleServerError(error, t('Failed to sync S3 history')),
  })

  const data = browseQuery.data
  const segments = data ? relativeSegments(data) : []
  const browseAvailable = Boolean(data?.configured && data.reachable)

  const refreshInventory = () => {
    setNonce((current) => current + 1)
  }

  const enterFolder = (folder: RawS3Folder) => {
    setPrefix(folder.prefix)
  }

  const goUp = () => {
    if (!data) return
    setPrefix(parentPrefix(data, segments))
  }

  const goToSegment = (index: number) => {
    if (!data) return
    const rootPrefix = data.root_prefix ?? ''
    setPrefix(`${rootPrefix}${segments.slice(0, index + 1).join('/')}/`)
  }

  const renderFolderRow = (folder: RawS3Folder) => (
    <TableRow key={folder.prefix}>
      <TableCell>
        <button
          type='button'
          className='flex min-w-0 items-center gap-2 text-left font-medium'
          onClick={() => enterFolder(folder)}
        >
          <FolderOpen className='size-4 shrink-0' aria-hidden='true' />
          <span className='truncate'>{folder.name}</span>
        </button>
      </TableCell>
      <TableCell className='text-muted-foreground tabular-nums'>
        {formatNumber(folder.objects, locale)} {t('objects')}
      </TableCell>
      <TableCell className='text-muted-foreground tabular-nums'>
        {formatBytes(folder.bytes, locale)}
      </TableCell>
      <TableCell className='text-muted-foreground text-xs tabular-nums'>
        {formatTime(folder.latest_modified, locale)}
      </TableCell>
    </TableRow>
  )

  const renderFileRow = (file: RawS3File) => (
    <TableRow key={file.key}>
      <TableCell>
        <span className='flex min-w-0 items-center gap-2'>
          <Folder className='size-4 shrink-0' aria-hidden='true' />
          <span className='truncate font-mono text-xs'>{file.name}</span>
        </span>
      </TableCell>
      <TableCell className='tabular-nums'>
        {formatBytes(file.size, locale)}
      </TableCell>
      <TableCell className='text-muted-foreground text-xs tabular-nums'>
        {formatTime(file.modified, locale)}
      </TableCell>
      <TableCell className='text-muted-foreground font-mono text-xs'>
        {file.etag ?? '—'}
      </TableCell>
    </TableRow>
  )

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          <Button
            size='sm'
            variant='outline'
            disabled={!browseAvailable || segments.length === 0}
            onClick={goUp}
            aria-label={t('Go up one folder')}
          >
            <ArrowUp aria-hidden='true' />
            {t('Up')}
          </Button>
          {data && segments.length > 0 && (
            <Breadcrumb className='min-w-0'>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink
                    className='cursor-pointer'
                    onClick={() => setPrefix(data.root_prefix ?? '')}
                  >
                    {data.root_prefix || '/'}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                {segments.map((segment, index) => {
                  const rootPrefix = data.root_prefix ?? ''
                  const crumbPrefix = `${rootPrefix}${segments
                    .slice(0, index + 1)
                    .join('/')}/`
                  return (
                    <BreadcrumbItem key={crumbPrefix}>
                      <BreadcrumbSeparator aria-hidden='true' />
                      <BreadcrumbLink
                        className='cursor-pointer'
                        onClick={() => goToSegment(index)}
                      >
                        {segment}
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                  )
                })}
              </BreadcrumbList>
            </Breadcrumb>
          )}
        </div>
        <div className='flex flex-wrap gap-2'>
          <Button
            size='sm'
            variant='outline'
            disabled={!browseAvailable || browseQuery.isFetching}
            onClick={refreshInventory}
          >
            <RefreshCw aria-hidden='true' />
            {t('Refresh S3 inventory')}
          </Button>
          <Button
            size='sm'
            variant='outline'
            disabled={!browseAvailable || syncHistory.isPending}
            onClick={() => syncHistory.mutate()}
          >
            <History aria-hidden='true' />
            {syncHistory.isPending
              ? t('Syncing...')
              : t('Sync history from S3')}
          </Button>
        </div>
      </div>

      {browseQuery.isPending && <LoadingState />}

      {browseQuery.isError && (
        <ErrorState
          description={t('Failed to load the S3 inventory')}
          onRetry={() => void browseQuery.refetch()}
        />
      )}

      {data && !data.configured && (
        <Alert>
          <AlertTitle>{t('S3 not configured')}</AlertTitle>
          <AlertDescription>
            {t('Configure S3 settings above to browse uploaded JSONL files.')}
          </AlertDescription>
        </Alert>
      )}

      {data && data.configured && !data.reachable && (
        <Alert variant='destructive'>
          <AlertTitle>{t('S3 unavailable')}</AlertTitle>
          <AlertDescription>
            {data.error ||
              t('Could not reach the S3 bucket. Check the settings.')}
          </AlertDescription>
        </Alert>
      )}

      {data && browseAvailable && (
        <div className='space-y-3'>
          <dl className='grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5'>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>{t('Objects')}</dt>
              <dd className='text-foreground text-sm font-semibold tabular-nums'>
                {formatNumber(data.total_objects, locale)}
              </dd>
            </div>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>
                {t('Total size')}
              </dt>
              <dd className='text-foreground text-sm font-semibold tabular-nums'>
                {formatBytes(data.total_bytes, locale)}
              </dd>
            </div>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>
                {t('History objects')}
              </dt>
              <dd className='text-foreground text-sm font-semibold tabular-nums'>
                {formatNumber(data.history_objects, locale)}
              </dd>
            </div>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>
                {t('History size')}
              </dt>
              <dd className='text-foreground text-sm font-semibold tabular-nums'>
                {formatBytes(data.history_bytes, locale)}
              </dd>
            </div>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>
                {t('Latest upload')}
              </dt>
              <dd className='text-foreground text-sm font-semibold tabular-nums'>
                {formatTime(data.latest_modified, locale)}
              </dd>
            </div>
          </dl>

          {data.folders.length === 0 && data.files.length === 0 ? (
            <EmptyState
              title={t('No objects in this folder')}
              description={t('Uploaded JSONL files will appear here.')}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Name')}</TableHead>
                  <TableHead>{t('Size')}</TableHead>
                  <TableHead>{t('Modified')}</TableHead>
                  <TableHead>{t('ETag')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.folders.map(renderFolderRow)}
                {data.files.map(renderFileRow)}
              </TableBody>
            </Table>
          )}

          <p className='text-muted-foreground text-xs tabular-nums'>
            <Badge variant='outline'>{data.bucket || '—'}</Badge>{' '}
            {t('Scanned: {{time}}', {
              time: formatTime(data.scanned_at, locale),
            })}
          </p>
        </div>
      )}
    </div>
  )
}
