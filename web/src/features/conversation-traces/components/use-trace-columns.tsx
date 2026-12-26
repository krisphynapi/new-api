import type { CellContext, ColumnDef } from '@tanstack/react-table'
import { Download, Trash2 } from 'lucide-react'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableRowActionMenu, TruncatedCell } from '@/components/data-table'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'

import { TRACE_BATCH_LIMIT, type ConversationTraceSummary } from '../api'

type TraceActions = {
  onView: (id: string) => void
  onDownload: (id: string) => void
  onDelete: (id: string) => void
  onClearSelection: () => void
  busy: boolean
  atLimit: boolean
  allSelected: boolean
  matchingCount: number
}

export function useTraceColumns(
  actions: TraceActions
): ColumnDef<ConversationTraceSummary>[] {
  const { t, i18n } = useTranslation()
  const {
    onView,
    onDownload,
    onDelete,
    onClearSelection,
    busy,
    atLimit,
    allSelected,
    matchingCount,
  } = actions
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  // Preserve checkbox focus when reaching the limit updates the other rows.
  const selectionCell = useCallback(
    ({ row }: CellContext<ConversationTraceSummary, unknown>) => (
      <Checkbox
        aria-label={t('Select conversation {{id}}', { id: row.id })}
        checked={allSelected || row.getIsSelected()}
        disabled={!row.getCanSelect() || allSelected}
        onCheckedChange={(checked) => row.toggleSelected(checked)}
      />
    ),
    [t, allSelected]
  )

  return useMemo(
    () => [
      {
        id: 'selection',
        header: ({ table }) => {
          const rows = table.getRowModel().rows
          const unchecked = rows.filter((row) => !row.getIsSelected()).length
          const count = allSelected
            ? matchingCount
            : Object.keys(table.getState().rowSelection).length
          return (
            <Checkbox
              aria-label={t('Select all conversations on this page')}
              checked={allSelected || (rows.length > 0 && unchecked === 0)}
              indeterminate={
                !allSelected && unchecked > 0 && unchecked < rows.length
              }
              disabled={
                busy ||
                !rows.length ||
                (!allSelected &&
                  ((atLimit && unchecked > 0) ||
                    count + unchecked > TRACE_BATCH_LIMIT))
              }
              onCheckedChange={(checked) => {
                if (allSelected) {
                  if (!checked) onClearSelection()
                  return
                }
                table.toggleAllPageRowsSelected(checked)
              }}
            />
          )
        },
        cell: selectionCell,
      },
      {
        accessorKey: 'updated_at',
        header: t('Updated'),
        cell: ({ row }) =>
          new Date(row.original.updated_at).toLocaleString(locale),
      },
      {
        accessorKey: 'username',
        header: t('User'),
        cell: ({ row }) => (
          <TruncatedCell>
            {row.original.username || `#${row.original.user_id}`}
          </TruncatedCell>
        ),
      },
      {
        accessorKey: 'group',
        header: t('Group'),
        cell: ({ row }) => (
          <TruncatedCell>{row.original.group || '—'}</TruncatedCell>
        ),
      },
      {
        accessorKey: 'model',
        header: t('Model'),
        cell: ({ row }) => (
          <TruncatedCell>{row.original.model || '—'}</TruncatedCell>
        ),
      },
      { accessorKey: 'protocol', header: t('Protocol') },
      {
        id: 'history',
        header: t('History'),
        cell: ({ row }) => {
          const trace = row.original
          return (
            <div className='space-y-0.5 tabular-nums'>
              <div className='font-medium'>
                {t('{{turns}} turns · {{messages}} messages', {
                  turns:
                    trace.counted === false || trace.turns == null
                      ? '—'
                      : formatNumber(trace.turns, locale),
                  messages:
                    trace.counted === false
                      ? '—'
                      : formatNumber(trace.messages, locale),
                })}
              </div>
              <div className='text-muted-foreground text-xs'>
                {t('{{requests}} requests · {{calls}} tool calls', {
                  requests: formatNumber(trace.events, locale),
                  calls:
                    trace.counted === false || trace.tool_calls == null
                      ? '—'
                      : formatNumber(trace.tool_calls, locale),
                })}
              </div>
            </div>
          )
        },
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
            <Button size='sm' variant='outline' onClick={() => onView(row.id)}>
              {t('View')}
            </Button>
            <DataTableRowActionMenu
              ariaLabel={t('Actions for conversation {{id}}', { id: row.id })}
            >
              <DropdownMenuItem
                disabled={busy}
                onClick={() => onDownload(row.id)}
              >
                <Download aria-hidden='true' />
                {t('Download JSON')}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant='destructive'
                disabled={busy}
                onClick={() => onDelete(row.id)}
              >
                <Trash2 aria-hidden='true' />
                {t('Delete')}
              </DropdownMenuItem>
            </DataTableRowActionMenu>
          </div>
        ),
      },
    ],
    [
      t,
      locale,
      selectionCell,
      busy,
      atLimit,
      allSelected,
      matchingCount,
      onClearSelection,
      onView,
      onDownload,
      onDelete,
    ]
  )
}
