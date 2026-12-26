import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
} from '@tanstack/react-table'
import {
  Archive,
  BrushCleaning,
  Download,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableBulkActions,
  DataTablePagination,
  DataTableView,
} from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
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
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  deleteRawTraces,
  downloadRawTrace,
  exportRawTraces,
  getRawTraces,
  reconcileRawTraces,
  type RawTraceFilters,
  type RawTraceSelection,
  type RawTraceSummary,
} from '../api'
import { RawTraceDetail } from './RawTraceDetail'
import { RawTraceFilterForm } from './RawTraceFilterForm'
import { RawTraceStatistics } from './RawTraceStats'
import { RawUploadPanel } from './RawUploadPanel'

const EMPTY_RAW: RawTraceSummary[] = []
const RAW_QUERY_KEY = ['raw-traces'] as const

type DeleteTarget = {
  selection: RawTraceSelection
  count: number
}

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
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [confirmReconcile, setConfirmReconcile] = useState(false)
  const [filters, setFilters] = useState<RawTraceFilters>({})
  const [selectAllFilters, setSelectAllFilters] =
    useState<RawTraceFilters | null>(null)
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const traces = useQuery({
    queryKey: [...RAW_QUERY_KEY, filters, pagination],
    queryFn: () =>
      getRawTraces(pagination.pageIndex + 1, filters, pagination.pageSize),
    retry: false,
    meta: { errorToast: false },
  })
  const download = useMutation({
    mutationFn: downloadRawTrace,
    onSuccess: (blob, id) => downloadBlob(blob, `rawdata-${id}.json`),
    onError: (error) =>
      handleServerError(error, t('Failed to download raw gateway log')),
  })
  const batchExport = useMutation({
    mutationFn: exportRawTraces,
    onSuccess: (blob) => downloadBlob(blob, 'rawdata-traces.zip'),
    onError: (error) =>
      handleServerError(error, t('Failed to export raw gateway logs')),
  })
  const reconcile = useMutation({
    mutationFn: reconcileRawTraces,
    retry: false,
    onSuccess: (result) => {
      setConfirmReconcile(false)
      toast.success(
        t('Checked {{scanned}} raw logs and updated {{updated}}.', {
          scanned: result.scanned,
          updated: result.updated,
        })
      )
      if (result.failed || result.skipped || result.remaining) {
        toast.warning(
          t(
            'Raw log cleanup had {{failed}} failed, {{skipped}} skipped and {{remaining}} remaining.',
            {
              failed: result.failed,
              skipped: result.skipped,
              remaining: result.remaining,
            }
          )
        )
      }
      return queryClient.invalidateQueries({ queryKey: RAW_QUERY_KEY })
    },
    onError: (error) =>
      handleServerError(error, t('Failed to reconcile raw gateway logs')),
  })
  const deletion = useMutation({
    mutationFn: deleteRawTraces,
    onSuccess: (result, selection) => {
      const deleted = result.deleted ?? []
      const failed = result.failed ?? []
      if (deleted.length) toast.success(t('Raw gateway log deleted'))
      if (failed.length) toast.error(t('Failed to delete raw gateway log'))
      if (detailID && deleted.includes(detailID)) setDetailID(null)
      setDeleteTarget(null)
      if ('all' in selection) {
        setSelectAllFilters(null)
        setRowSelection({})
      } else {
        const deletedIDs = new Set(deleted)
        setRowSelection((selected) =>
          Object.fromEntries(
            Object.entries(selected).filter(([id]) => !deletedIDs.has(id))
          )
        )
      }
      return queryClient.invalidateQueries({ queryKey: RAW_QUERY_KEY })
    },
    onError: (error) =>
      handleServerError(error, t('Failed to delete raw gateway log')),
  })
  const busy =
    download.isPending ||
    batchExport.isPending ||
    deletion.isPending ||
    reconcile.isPending
  const filtered = Object.values(filters).some(Boolean)
  const matchingCount = traces.data?.total ?? 0
  const allSelected = selectAllFilters !== null
  const selectedIDs = useMemo(
    () => Object.keys(rowSelection).filter((id) => rowSelection[id]),
    [rowSelection]
  )
  const effectiveSelectedCount = allSelected
    ? matchingCount
    : selectedIDs.length
  const selectionForAction = useMemo<RawTraceSelection>(
    () =>
      selectAllFilters
        ? { all: true, filters: selectAllFilters }
        : { ids: selectedIDs },
    [selectAllFilters, selectedIDs]
  )
  const clearSelection = useCallback(() => {
    setSelectAllFilters(null)
    setRowSelection({})
  }, [])
  const selectAllMatching = useCallback(() => {
    setSelectAllFilters({ ...filters })
    setRowSelection({})
  }, [filters])
  const selectionTable = useReactTable({
    data: selectedIDs,
    columns: [],
    getRowId: (id) => id,
    getCoreRowModel: getCoreRowModel(),
    state: { rowSelection },
    onRowSelectionChange: setRowSelection,
  })
  const columns = useMemo<ColumnDef<RawTraceSummary>[]>(
    () => [
      {
        id: 'selection',
        header: ({ table }) => {
          const rows = table.getRowModel().rows
          const unchecked = rows.filter((row) => !row.getIsSelected()).length
          return (
            <Checkbox
              aria-label={t('Select all raw logs on this page')}
              checked={allSelected || (rows.length > 0 && unchecked === 0)}
              indeterminate={
                !allSelected && unchecked > 0 && unchecked < rows.length
              }
              disabled={busy || !rows.length}
              onCheckedChange={(checked) => {
                if (allSelected) {
                  if (!checked) clearSelection()
                  return
                }
                table.toggleAllPageRowsSelected(checked === true)
              }}
            />
          )
        },
        cell: ({ row }) => (
          <Checkbox
            aria-label={t('Select raw gateway log {{id}}', { id: row.id })}
            checked={allSelected || row.getIsSelected()}
            disabled={busy || allSelected}
            onCheckedChange={(checked) => row.toggleSelected(checked === true)}
          />
        ),
      },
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
        accessorKey: 'username',
        header: t('User'),
        cell: ({ row }) => row.original.username || '—',
      },
      {
        accessorKey: 'channel_name',
        header: t('Channel'),
        cell: ({ row }) => row.original.channel_name || '—',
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
        id: 'upload_status',
        header: t('Upload status'),
        cell: ({ row }) => {
          if (row.original.uploaded_at) {
            return (
              <Badge
                variant='secondary'
                title={row.original.uploaded_file || undefined}
              >
                {t('Uploaded')}
              </Badge>
            )
          }
          if (row.original.upload_chunk) {
            return <Badge variant='outline'>{t('Prepared')}</Badge>
          }
          return '—'
        },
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
              onClick={() =>
                setDeleteTarget({
                  selection: { ids: [row.original.id] },
                  count: 1,
                })
              }
            >
              <Trash2 aria-hidden='true' />
            </Button>
          </div>
        ),
      },
    ],
    [t, locale, busy, download, allSelected, clearSelection]
  )
  const table = useReactTable({
    columns,
    data: traces.data?.items ?? EMPTY_RAW,
    getRowId: (trace) => trace.id,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    rowCount: traces.data?.total ?? 0,
    enableRowSelection: () => !busy,
    state: { pagination, rowSelection },
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
  })

  return (
    <Card>
      <CardHeader>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <CardTitle className='text-lg'>
            {t('Collected raw gateway logs')}
          </CardTitle>
          <div className='flex flex-wrap gap-2'>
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
            <Button
              size='sm'
              variant='outline'
              disabled={busy}
              onClick={() => setConfirmReconcile(true)}
            >
              <BrushCleaning aria-hidden='true' />
              {t('Clean up raw logs')}
            </Button>
          </div>
        </div>
        <CardDescription>
          {t(
            'Every upstream API call is saved as one raw JSON file with its request, response, stream events and call metadata.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        <RawTraceFilterForm
          onApply={(next) => {
            setSelectAllFilters(null)
            setFilters(next)
            setPagination((current) => ({ ...current, pageIndex: 0 }))
            setRowSelection({})
          }}
        />
        {traces.data?.stats && (
          <RawTraceStatistics
            stats={traces.data.stats}
            filtered={filtered ? traces.data.filtered_stats : undefined}
          />
        )}
        <RawUploadPanel
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: RAW_QUERY_KEY })
          }}
        />
        {allSelected && (
          <div className='flex flex-wrap items-center gap-2'>
            <p className='text-muted-foreground text-sm' role='status'>
              {t('All {{count}} matching raw logs are selected.', {
                count: formatNumber(matchingCount, locale),
              })}
            </p>
            <Button
              size='sm'
              variant='outline'
              disabled={busy}
              onClick={clearSelection}
            >
              {t('Clear selection')}
            </Button>
          </div>
        )}
        {!allSelected && matchingCount > 0 && (
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              size='sm'
              variant='outline'
              disabled={busy || traces.isFetching}
              onClick={selectAllMatching}
            >
              {t('Select all {{count}} matching', {
                count: formatNumber(matchingCount, locale),
              })}
            </Button>
          </div>
        )}
        <DataTableBulkActions
          table={selectionTable}
          entityName={t('raw gateway log')}
          placement='inline'
          selectedCount={effectiveSelectedCount}
          onClearSelection={clearSelection}
        >
          <Button
            size='sm'
            variant='outline'
            disabled={busy || effectiveSelectedCount === 0}
            onClick={() => batchExport.mutate(selectionForAction)}
          >
            <Archive aria-hidden='true' />
            {t('Export selected as ZIP')}
          </Button>
          <Button
            size='sm'
            variant='destructive'
            disabled={busy || effectiveSelectedCount === 0}
            onClick={() =>
              setDeleteTarget({
                selection: selectionForAction,
                count: effectiveSelectedCount,
              })
            }
          >
            <Trash2 aria-hidden='true' />
            {t('Delete selected')}
          </Button>
          {!allSelected && (
            <p className='text-muted-foreground text-sm'>
              {t('Select at least 1 raw log')}
            </p>
          )}
        </DataTableBulkActions>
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
        open={confirmReconcile}
        onOpenChange={(open) => {
          if (!reconcile.isPending) setConfirmReconcile(open)
        }}
        title={t('Clean up saved raw logs?')}
        desc={t(
          'Scan all existing raw log files. Remove legacy user and group fields, and redact site domains and known keys in saved request, response, usage, headers and URL fields. No call record will be deleted.'
        )}
        confirmText={
          reconcile.isPending ? t('Cleaning...') : t('Clean up raw logs')
        }
        isLoading={reconcile.isPending}
        handleConfirm={() => reconcile.mutate()}
      />
      <ConfirmDialog
        destructive
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deletion.isPending) setDeleteTarget(null)
        }}
        title={t('Delete raw gateway logs ({{count}})?', {
          count: deleteTarget?.count ?? 0,
        })}
        desc={t('This action cannot be undone.')}
        confirmText={deletion.isPending ? t('Deleting...') : t('Delete')}
        isLoading={deletion.isPending}
        handleConfirm={() => {
          if (deleteTarget) deletion.mutate(deleteTarget.selection)
        }}
      />
    </Card>
  )
}
