import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getCoreRowModel,
  useReactTable,
  type RowSelectionState,
} from '@tanstack/react-table'
import { Archive, RefreshCw, Trash2 } from 'lucide-react'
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
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  deleteConversationTraces,
  downloadConversationTrace,
  exportConversationTraces,
  getConversationTraces,
  reconcileConversationTraces,
  TRACE_BATCH_LIMIT,
  traceListQueryKey,
  type ConversationTraceSummary,
  type TraceFilters,
} from '../api'
import { TraceDetail } from './TraceDetail'
import { TraceFilterForm } from './TraceFilterForm'
import { TraceStatistics } from './TraceStats'
import { useTraceColumns } from './use-trace-columns'

const EMPTY_TRACES: ConversationTraceSummary[] = []

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function TraceList() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [confirmReconcile, setConfirmReconcile] = useState(false)
  const queryClient = useQueryClient()
  const [filters, setFilters] = useState<TraceFilters>({})
  const [pagination, setPagination] = useState({
    pageIndex: 0,
    pageSize: TRACE_BATCH_LIMIT,
  })
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const [detailID, setDetailID] = useState<string | null>(null)
  const [deleteIDs, setDeleteIDs] = useState<string[]>([])
  const traces = useQuery({
    queryKey: [...traceListQueryKey, filters, pagination],
    queryFn: () =>
      getConversationTraces(
        pagination.pageIndex + 1,
        filters,
        pagination.pageSize
      ),
    retry: false,
    meta: { errorToast: false },
  })
  const download = useMutation({
    mutationFn: downloadConversationTrace,
    onSuccess: (blob, id) => downloadBlob(blob, `conversation-${id}.json`),
    onError: (error) =>
      handleServerError(error, t('Failed to download conversation trace')),
  })
  const batchExport = useMutation({
    mutationFn: exportConversationTraces,
    onSuccess: (blob) => downloadBlob(blob, 'conversation-traces.zip'),
    onError: (error) =>
      handleServerError(error, t('Failed to export conversation traces')),
  })
  const deletion = useMutation({
    mutationFn: deleteConversationTraces,
    onSuccess: (result) => {
      const deleted = result.deleted ?? []
      const failed = result.failed ?? []
      if (deleted.length) {
        toast.success(
          t('Conversations deleted: {{count}}', { count: deleted.length })
        )
      }
      if (failed.length) {
        toast.error(
          t('Conversations not deleted: {{count}}', { count: failed.length })
        )
      }
      setDeleteIDs([])
      const deletedIDs = new Set(deleted)
      setRowSelection((selected) =>
        Object.fromEntries(
          Object.entries(selected).filter(([id]) => !deletedIDs.has(id))
        )
      )
      if (detailID && deletedIDs.has(detailID)) setDetailID(null)
      if (traces.data) {
        const lastPageIndex = Math.max(
          0,
          Math.ceil(
            (traces.data.total - deleted.length) / pagination.pageSize
          ) - 1
        )
        if (pagination.pageIndex > lastPageIndex) {
          setPagination({ ...pagination, pageIndex: lastPageIndex })
        }
      }
      void queryClient.invalidateQueries({ queryKey: traceListQueryKey })
    },
    onError: (error) =>
      handleServerError(error, t('Failed to delete conversation traces')),
  })
  const reconcile = useMutation({
    mutationFn: reconcileConversationTraces,
    retry: false,
    onSuccess: () => {
      setConfirmReconcile(false)
      setRowSelection({})
      setPagination((current) => ({ ...current, pageIndex: 0 }))
      return queryClient.invalidateQueries({ queryKey: traceListQueryKey })
    },
    onError: (error) =>
      handleServerError(error, t('Failed to reconcile conversation history')),
  })
  const busy =
    download.isPending ||
    batchExport.isPending ||
    deletion.isPending ||
    reconcile.isPending
  const selectedIDs = useMemo(
    () => Object.keys(rowSelection).filter((id) => rowSelection[id]),
    [rowSelection]
  )
  // The shared toolbar counts loaded rows. Give it the selected IDs from all pages.
  const selectionTable = useReactTable({
    data: selectedIDs,
    columns: [],
    getRowId: (id) => id,
    getCoreRowModel: getCoreRowModel(),
    state: { rowSelection },
    onRowSelectionChange: setRowSelection,
  })
  const openSingleDelete = useCallback((id: string) => setDeleteIDs([id]), [])
  const atLimit = selectedIDs.length >= TRACE_BATCH_LIMIT
  const columns = useTraceColumns({
    atLimit,
    onView: setDetailID,
    onDownload: download.mutate,
    onDelete: openSingleDelete,
    busy,
  })
  const table = useReactTable({
    columns,
    data: traces.data?.items ?? EMPTY_TRACES,
    getRowId: (trace) => trace.id,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    enableRowSelection: (row) => !busy && (!atLimit || row.getIsSelected()),
    rowCount: traces.data?.total ?? 0,
    state: { pagination, rowSelection },
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
  })
  const filtered = Object.values(filters).some(Boolean)

  return (
    <Card>
      <CardHeader>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <CardTitle className='text-lg'>
            {t('Collected conversations')}
          </CardTitle>
          <div className='flex flex-wrap gap-2'>
            <Button
              size='sm'
              variant='outline'
              disabled={traces.isFetching || busy}
              onClick={() => void traces.refetch()}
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
              {t('Reconcile history')}
            </Button>
          </div>
        </div>
        <CardDescription>
          {t(
            'Each user message starts a turn. Messages include user and assistant messages. Requests and tool calls are counted separately.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        <TraceFilterForm
          onApply={(next) => {
            if (
              next.model !== filters.model ||
              next.group !== filters.group ||
              next.user_id !== filters.user_id ||
              next.protocol !== filters.protocol
            ) {
              setRowSelection({})
            }
            setFilters(next)
            table.setPageIndex(0)
          }}
        />
        {reconcile.data && (
          <p className='text-sm tabular-nums' role='status'>
            {t(
              'Scanned: {{scanned}} · Merged: {{merged}} · Failed: {{failed}} · Remaining: {{remaining}}',
              {
                scanned: formatNumber(reconcile.data.scanned, locale),
                merged: formatNumber(reconcile.data.merged, locale),
                failed: formatNumber(reconcile.data.failed, locale),
                remaining: formatNumber(reconcile.data.remaining, locale),
              }
            )}
          </p>
        )}
        {traces.data?.stats && (
          <TraceStatistics
            stats={traces.data.stats}
            filtered={filtered ? traces.data.filtered_stats : undefined}
            busy={busy}
            onUpdate={() => setConfirmReconcile(true)}
          />
        )}
        <DataTableBulkActions
          table={selectionTable}
          entityName={t('conversation')}
          placement='inline'
        >
          <Button
            size='sm'
            variant='outline'
            disabled={busy}
            onClick={() => batchExport.mutate(selectedIDs)}
          >
            <Archive aria-hidden='true' />
            {t('Export selected as ZIP')}
          </Button>
          <Button
            size='sm'
            variant='destructive'
            disabled={busy}
            onClick={() => setDeleteIDs(selectedIDs)}
          >
            <Trash2 aria-hidden='true' />
            {t('Delete selected')}
          </Button>
          <p className='text-muted-foreground text-sm'>
            {t('Select between 1 and 50 conversations')}
          </p>
        </DataTableBulkActions>
        {traces.isError ? (
          <ErrorState
            description={getServerErrorMessage(
              traces.error,
              t('Failed to load conversation traces')
            )}
            onRetry={() => void traces.refetch()}
          />
        ) : (
          <>
            <DataTableView
              table={table}
              tableClassName='min-w-[760px]'
              isLoading={traces.isPending}
              emptyTitle={t('No conversation traces found')}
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
        <TraceDetail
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
        title={t('Reconcile history')}
        desc={t(
          'This checks up to 50 older records across all conversations, regardless of filters. It recalculates turns and merges records from the same user only when IDs or conversation history provide enough evidence. You can run it again if records remain.'
        )}
        isLoading={reconcile.isPending}
        handleConfirm={() => reconcile.mutate()}
      />
      <ConfirmDialog
        destructive
        open={deleteIDs.length > 0}
        onOpenChange={(open) => {
          if (!open && !deletion.isPending) setDeleteIDs([])
        }}
        title={t('Delete conversations ({{count}})?', {
          count: deleteIDs.length,
        })}
        desc={t('This action cannot be undone.')}
        confirmText={deletion.isPending ? t('Deleting...') : t('Delete')}
        isLoading={deletion.isPending}
        handleConfirm={() => deletion.mutate(deleteIDs)}
      />
    </Card>
  )
}
