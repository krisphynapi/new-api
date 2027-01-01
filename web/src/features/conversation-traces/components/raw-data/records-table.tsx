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
import type { ColumnDef } from '@tanstack/react-table'
import { Download, Trash2 } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes } from '@/lib/format'

import type { RawTraceSummary } from '../../api'

type RecordsColumnsProps = {
  busy: boolean
  allSelected: boolean
  onTogglePage: (checked: boolean) => void
  onToggleRow: (id: string, checked: boolean) => void
  onView: (id: string) => void
  onDownload: (id: string) => void
  onDelete: (trace: RawTraceSummary) => void
}

function statusVariant(statusCode: number) {
  if (statusCode >= 500) return 'destructive'
  if (statusCode >= 400) return 'warning'
  if (statusCode >= 200 && statusCode < 300) return 'secondary'
  return 'outline'
}

/**
 * Compact records table columns for the gateway records step. Columns are
 * limited to the fields needed to identify a call and act on it; full
 * request/response detail lives in the detail dialog.
 */
export function useRecordsColumns(
  props: RecordsColumnsProps
): ColumnDef<RawTraceSummary>[] {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  return useMemo(
    () => [
      {
        id: 'selection',
        header: ({ table }) => {
          const rows = table.getRowModel().rows
          const unchecked = rows.filter((row) => !row.getIsSelected()).length
          return (
            <Checkbox
              aria-label={t('Select all raw logs on this page')}
              checked={
                props.allSelected || (rows.length > 0 && unchecked === 0)
              }
              indeterminate={
                !props.allSelected && unchecked > 0 && unchecked < rows.length
              }
              disabled={props.busy || !rows.length}
              onCheckedChange={(checked: boolean | 'indeterminate') => {
                if (props.allSelected) {
                  props.onTogglePage(false)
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
            checked={props.allSelected || row.getIsSelected()}
            disabled={props.busy || props.allSelected}
            onCheckedChange={(checked: boolean | 'indeterminate') =>
              props.onToggleRow(row.id, checked === true)
            }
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
          <div className='max-w-[220px] font-mono text-xs'>
            <div className='truncate' title={row.original.request_id}>
              {row.original.request_id || '—'}
            </div>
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
        cell: ({ row }) => {
          const trace = row.original
          const upstream =
            trace.upstream_model && trace.upstream_model !== trace.model
              ? trace.upstream_model
              : undefined
          return (
            <div className='space-y-0.5'>
              <div>{trace.model || '—'}</div>
              {upstream && (
                <div className='text-muted-foreground text-xs'>{upstream}</div>
              )}
            </div>
          )
        },
      },
      {
        accessorKey: 'protocol',
        header: t('Protocol'),
        cell: ({ row }) => row.original.protocol || '—',
      },
      {
        accessorKey: 'status_code',
        header: t('HTTP status'),
        cell: ({ row }) => {
          const code = row.original.status_code
          if (!code) return '—'
          return <Badge variant={statusVariant(code)}>{String(code)}</Badge>
        },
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
          const trace = row.original
          if (trace.uploaded_at) {
            return (
              <Badge
                variant='secondary'
                title={trace.uploaded_file || undefined}
              >
                {t('Uploaded')}
              </Badge>
            )
          }
          if (trace.upload_chunk) {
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
              disabled={props.busy}
              onClick={() => props.onView(row.original.id)}
            >
              {t('View')}
            </Button>
            <Button
              size='sm'
              variant='ghost'
              disabled={props.busy}
              aria-label={t('Download raw gateway log')}
              onClick={() => props.onDownload(row.original.id)}
            >
              <Download aria-hidden='true' />
            </Button>
            <Button
              size='sm'
              variant='ghost'
              disabled={props.busy}
              aria-label={t('Delete raw gateway log')}
              onClick={() => props.onDelete(row.original)}
            >
              <Trash2 aria-hidden='true' />
            </Button>
          </div>
        ),
      },
    ],
    [t, locale, props]
  )
}
