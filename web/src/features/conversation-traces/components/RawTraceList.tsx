import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table'
import { Download, RefreshCw, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePagination, DataTableView } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  deleteRawTraces,
  downloadRawTrace,
  getRawTraces,
  type RawTraceSummary,
} from '../api'
import { RawTraceDetail } from './RawTraceDetail'

const EMPTY_RAW: RawTraceSummary[] = []
const RAW_QUERY_KEY = ['raw-traces'] as const

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function RawTraceList() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 })
  const [detailID, setDetailID] = useState<string | null>(null)
  const [deleteID, setDeleteID] = useState<string | null>(null)
  const traces = useQuery({
    queryKey: [...RAW_QUERY_KEY, pagination],
    queryFn: () =>
      getRawTraces(pagination.pageIndex + 1, {}, pagination.pageSize),
    retry: false,
    meta: { errorToast: false },
  })
  const download = useMutation({
    mutationFn: downloadRawTrace,
    onSuccess: (blob, id) => downloadBlob(blob, `rawdata-${id}.json`),
    onError: (error) =>
      handleServerError(error, t('Failed to download raw gateway log')),
  })
  const deletion = useMutation({
    mutationFn: deleteRawTraces,
    onSuccess: (result) => {
      const deleted = result.deleted ?? []
      const failed = result.failed ?? []
      if (deleted.length) toast.success(t('Raw gateway log deleted'))
      if (failed.length) toast.error(t('Failed to delete raw gateway log'))
      if (deleteID && deleted.includes(deleteID)) setDetailID(null)
      setDeleteID(null)
      return queryClient.invalidateQueries({ queryKey: RAW_QUERY_KEY })
    },
    onError: (error) =>
      handleServerError(error, t('Failed to delete raw gateway log')),
  })
  const busy = download.isPending || deletion.isPending
  const columns = useMemo<ColumnDef<RawTraceSummary>[]>(
    () => [
      {
        accessorKey: 'created_at',
        header: t('Request time'),
        cell: ({ row }) =>
          new Date(row.original.created_at).toLocaleString(locale),
      },
      {
        accessorKey: 'request_id',
        header: t('Request ID'),
        cell: ({ row }) => (
          <div className='max-w-[220px] space-y-0.5 font-mono text-xs'>
            <div className='truncate' title={row.original.request_id}>
              {row.original.request_id || '—'}
            </div>
            {row.original.upstream_request_id && (
              <div
                className='text-muted-foreground truncate'
                title={row.original.upstream_request_id}
              >
                {row.original.upstream_request_id}
              </div>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'model',
        header: t('Model'),
        cell: ({ row }) => (
          <div className='space-y-0.5'>
            <div>{row.original.model || '—'}</div>
            {row.original.upstream_model &&
              row.original.upstream_model !== row.original.model && (
                <div className='text-muted-foreground text-xs'>
                  {row.original.upstream_model}
                </div>
              )}
          </div>
        ),
      },
      { accessorKey: 'protocol', header: t('Protocol') },
      {
        accessorKey: 'status_code',
        header: t('HTTP status'),
        cell: ({ row }) => row.original.status_code || '—',
      },
      {
        accessorKey: 'usage',
        header: t('Usage'),
        cell: ({ row }) => {
          const usage = row.original.usage
          return (
            <div
              className='max-w-[180px] truncate font-mono text-xs'
              title={usage == null ? undefined : JSON.stringify(usage)}
            >
              {usage == null ? '—' : JSON.stringify(usage)}
            </div>
          )
        },
      },
      {
        accessorKey: 'prompt_cache_key',
        header: t('Prompt cache key'),
        cell: ({ row }) => (
          <div
            className='max-w-[160px] truncate font-mono text-xs'
            title={row.original.prompt_cache_key}
          >
            {row.original.prompt_cache_key || '—'}
          </div>
        ),
      },
      {
        accessorKey: 'session_id',
        header: t('Session ID'),
        cell: ({ row }) => (
          <div
            className='max-w-[180px] truncate font-mono text-xs'
            title={row.original.session_id}
          >
            {row.original.session_id || '—'}
          </div>
        ),
      },
      {
        accessorKey: 'size',
        header: t('Storage used'),
        cell: ({ row }) => formatBytes(row.original.size, locale),
      },
      {
        id: 'actions',
        header: t('Actions'),
        cell: ({ row }) => (
          <div className='flex items-center gap-1'>
            <Button
              size='sm'
              variant='outline'
              disabled={busy}
              onClick={() => setDetailID(row.original.id)}
            >
              {t('View')}
            </Button>
            <Button
              size='sm'
              variant='ghost'
              disabled={busy}
              aria-label={t('Download raw gateway log')}
              onClick={() => download.mutate(row.original.id)}
            >
              <Download aria-hidden='true' />
            </Button>
            <Button
              size='sm'
              variant='ghost'
              disabled={busy}
              aria-label={t('Delete raw gateway log')}
              onClick={() => setDeleteID(row.original.id)}
            >
              <Trash2 aria-hidden='true' />
            </Button>
          </div>
        ),
      },
    ],
    [t, locale, busy, download]
  )
  const table = useReactTable({
    columns,
    data: traces.data?.items ?? EMPTY_RAW,
    getRowId: (trace) => trace.id,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    rowCount: traces.data?.total ?? 0,
    state: { pagination },
    onPaginationChange: setPagination,
  })

  return (
    <Card>
      <CardHeader>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <CardTitle className='text-lg'>
            {t('Collected raw gateway logs')}
          </CardTitle>
          <Button
            size='sm'
            variant='outline'
            disabled={traces.isFetching || busy}
            onClick={() =>
              void queryClient.invalidateQueries({ queryKey: RAW_QUERY_KEY })
            }
          >
            <RefreshCw aria-hidden='true' />
            {t('Refresh list')}
          </Button>
        </div>
        <CardDescription>
          {t(
            'Every upstream API call is saved as one raw JSON file with its request, response, stream events and call metadata.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        {traces.isError ? (
          <ErrorState
            description={getServerErrorMessage(
              traces.error,
              t('Failed to load raw gateway logs')
            )}
            onRetry={() => void traces.refetch()}
          />
        ) : (
          <>
            <DataTableView
              table={table}
              tableClassName='min-w-[900px]'
              isLoading={traces.isPending}
              emptyTitle={t('No raw gateway logs found')}
            />
            <DataTablePagination
              table={table}
              compact
              totalKnown={!traces.isPending}
            />
          </>
        )}
      </CardContent>
      {detailID && (
        <RawTraceDetail
          id={detailID}
          onClose={() => setDetailID(null)}
          onDownload={(id) => download.mutate(id)}
          downloadPending={busy}
        />
      )}
      <ConfirmDialog
        destructive
        open={deleteID !== null}
        onOpenChange={(open) => {
          if (!open && !deletion.isPending) setDeleteID(null)
        }}
        title={t('Delete raw gateway log?')}
        desc={t('This action cannot be undone.')}
        confirmText={deletion.isPending ? t('Deleting...') : t('Delete')}
        isLoading={deletion.isPending}
        handleConfirm={() => {
          if (deleteID) deletion.mutate([deleteID])
        }}
      />
    </Card>
  )
}
