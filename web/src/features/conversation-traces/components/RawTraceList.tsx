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
*/
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getCoreRowModel,
  useReactTable,
  type RowSelectionState,
} from '@tanstack/react-table'
import { Archive, BrushCleaning, RefreshCw, Trash2 } from 'lucide-react'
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
  deleteRawTraces,
  downloadRawTrace,
  exportRawTraces,
  getRawTraces,
  reconcileRawTraces,
  type RawTraceFilters,
  type RawTraceSelection,
  type RawTraceSummary,
} from '../api'
import { RecordsStatsStrip } from './raw-data/records-stats-strip'
import { useRecordsColumns } from './raw-data/records-table'
import { RawTraceDetail } from './RawTraceDetail'
import { RawTraceFilterForm } from './RawTraceFilterForm'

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
  const onToggleRow = useCallback((id: string, checked: boolean) => {
    setRowSelection((prev) => ({ ...prev, [id]: checked }))
  }, [])
  const onDeleteRow = useCallback((trace: RawTraceSummary) => {
    setDeleteTarget({ selection: { ids: [trace.id] }, count: 1 })
  }, [])
  const columns = useRecordsColumns({
    busy,
    allSelected,
    onTogglePage: clearSelection,
    onToggleRow,
    onView: setDetailID,
    onDownload: (id) => download.mutate(id),
    onDelete: onDeleteRow,
  })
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
          <CardTitle className='text-lg'>{t('Gateway records')}</CardTitle>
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
        {traces.data?.stats && (
          <RecordsStatsStrip
            stats={traces.data.stats}
            filtered={filtered ? traces.data.filtered_stats : undefined}
          />
        )}
        <RawTraceFilterForm
          onApply={(next) => {
            setSelectAllFilters(null)
            setFilters(next)
            setPagination((current) => ({ ...current, pageIndex: 0 }))
            setRowSelection({})
          }}
        />
        {allSelected ? (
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
        ) : (
          matchingCount > 0 && (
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
          )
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
              tableClassName='min-w-[860px]'
              tableContainerClassName='overflow-x-auto'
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
