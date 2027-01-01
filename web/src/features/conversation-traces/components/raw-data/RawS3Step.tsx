import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CloudUpload } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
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
import { Progress } from '@/components/ui/progress'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'

import {
  getRawS3Browser,
  getRawUploadStatus,
  rawS3BrowseQueryKey,
  rawUploadQueryKey,
  type RawS3Browse,
  type RawUploadChunk,
  type RawUploadStatus,
} from '../../api'
import { RawS3Browser } from './RawS3Browser'
import { RawS3SettingsForm } from './RawS3SettingsForm'

type ConnectionState = 'connected' | 'not-configured' | 'unavailable'

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

function chunkUploadPercent(chunk: RawUploadChunk): number {
  if (chunk.size <= 0) return 0
  return clampPercent(((chunk.uploaded_bytes ?? 0) / chunk.size) * 100)
}

function resolveConnection(
  browse: RawS3Browse | undefined,
  queryError: boolean
): ConnectionState {
  if (queryError) return 'unavailable'
  if (!browse || !browse.configured) return 'not-configured'
  if (!browse.reachable) return 'unavailable'
  return 'connected'
}

export function RawS3Step(props: { onGoToJsonl?: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()

  const statusQuery = useQuery({
    queryKey: rawUploadQueryKey,
    queryFn: getRawUploadStatus,
    retry: false,
    meta: { errorToast: false },
    refetchInterval: (query) => {
      const data = query.state.data
      if (data?.chunks?.some((chunk) => chunk.status === 'uploading')) {
        return 1000
      }
      return false
    },
  })

  const browseQuery = useQuery({
    queryKey: rawS3BrowseQueryKey,
    queryFn: () => getRawS3Browser(),
    retry: false,
    meta: { errorToast: false },
  })

  const uploadingChunkID = statusQuery.data?.chunks.find(
    (chunk) => chunk.status === 'uploading'
  )?.id
  const previousUploadIDRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (previousUploadIDRef.current && !uploadingChunkID) {
      void queryClient.invalidateQueries({ queryKey: rawS3BrowseQueryKey })
      void queryClient.invalidateQueries({ queryKey: rawUploadQueryKey })
    }
    previousUploadIDRef.current = uploadingChunkID
  }, [queryClient, uploadingChunkID])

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
            description={t('Failed to load S3 upload status')}
            onRetry={() => void statusQuery.refetch()}
          />
        </CardContent>
      </Card>
    )
  }

  const status: RawUploadStatus = statusQuery.data
  const settings = status.settings
  const metrics = status.metrics
  const uploadingChunk = status.chunks.find(
    (chunk) => chunk.status === 'uploading'
  )
  const localTotalsFiles =
    metrics?.s3_uploaded_files_total ?? status.summary.uploaded_chunks
  const localTotalsBytes =
    metrics?.s3_uploaded_bytes_total ?? status.summary.uploaded_size
  const totalsFiles = Math.max(
    localTotalsFiles,
    browseQuery.data?.total_objects ?? 0
  )
  const totalsBytes = Math.max(
    localTotalsBytes,
    browseQuery.data?.total_bytes ?? 0
  )
  const uploadSpeed = metrics?.s3_upload_bytes_per_second ?? 0

  const connection = resolveConnection(browseQuery.data, browseQuery.isError)
  const connectionBadge = {
    connected: { variant: 'secondary' as const, label: t('Connected') },
    'not-configured': {
      variant: 'outline' as const,
      label: t('Not configured'),
    },
    unavailable: { variant: 'destructive' as const, label: t('Unavailable') },
  }[connection]

  return (
    <div className='flex flex-col gap-4'>
      <Card>
        <CardHeader>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <CardTitle className='text-lg'>{t('S3 settings')}</CardTitle>
            <Badge variant={connectionBadge.variant}>
              {connectionBadge.label}
            </Badge>
          </div>
          <CardDescription>
            {t(
              'JSONL chunks are uploaded to this bucket after preparation. The secret key is never returned to the browser.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <RawS3SettingsForm settings={settings} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className='text-lg'>{t('Upload progress')}</CardTitle>
          <CardDescription>
            {t(
              'Current background upload and the total JSONL files already stored in S3.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-3'>
          <dl className='grid grid-cols-2 gap-3 sm:grid-cols-3'>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>
                {t('Uploaded files')}
              </dt>
              <dd className='text-foreground text-sm font-semibold tabular-nums'>
                {formatNumber(totalsFiles, locale)}
              </dd>
            </div>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>
                {t('Uploaded size')}
              </dt>
              <dd className='text-foreground text-sm font-semibold tabular-nums'>
                {formatBytes(totalsBytes, locale)}
              </dd>
            </div>
            <div className='min-w-0'>
              <dt className='text-muted-foreground text-xs'>
                {t('Upload speed')}
              </dt>
              <dd className='text-foreground text-sm font-semibold tabular-nums'>
                {uploadSpeed > 0
                  ? `${formatBytes(uploadSpeed, locale)}/s`
                  : '—'}
              </dd>
            </div>
          </dl>

          {uploadingChunk ? (
            <div
              className='space-y-2 rounded-lg border p-4'
              role='status'
              aria-live='polite'
            >
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <span className='flex min-w-0 items-center gap-2'>
                  <CloudUpload className='size-4 shrink-0' aria-hidden='true' />
                  <span className='truncate font-mono text-xs'>
                    {uploadingChunk.file_name}
                  </span>
                </span>
                <Badge variant='warning'>{t('Uploading...')}</Badge>
              </div>
              <Progress
                value={chunkUploadPercent(uploadingChunk)}
                aria-label={t('S3 upload progress')}
              />
              <div className='text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums'>
                <span>
                  {`${formatNumber(Math.round(chunkUploadPercent(uploadingChunk)), locale)}% · ${formatBytes(uploadingChunk.uploaded_bytes ?? 0, locale)} / ${formatBytes(uploadingChunk.size, locale)}`}
                </span>
                {uploadSpeed > 0 && (
                  <span>{`${formatBytes(uploadSpeed, locale)}/s`}</span>
                )}
              </div>
            </div>
          ) : (
            <EmptyState
              title={t('No upload in progress')}
              description={t(
                'Ready JSONL files can be uploaded from the JSONL files step.'
              )}
              action={
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => props.onGoToJsonl?.()}
                >
                  <ArrowLeft aria-hidden='true' />
                  {t('Go to JSONL files')}
                </Button>
              }
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className='text-lg'>{t('S3 inventory')}</CardTitle>
          <CardDescription>
            {t(
              'Browse objects stored under the configured bucket prefix, including history uploaded earlier.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <RawS3Browser />
        </CardContent>
      </Card>
    </div>
  )
}
