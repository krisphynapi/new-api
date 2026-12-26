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

For commercial licensing, please contact support@quantumnous.com
*/
import { flexRender, type Cell, type Table } from '@tanstack/react-table'
import { Database } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { formatTimestampToDate } from '@/lib/format'
import { cn } from '@/lib/utils'

import { LOG_TYPE_ENUM } from '../constants'
import type { UsageLog } from '../data/schema'
import { mjStatusMapper } from '../lib/mappers'
import { TASK_MOBILE_SUMMARY_FIELDS } from '../lib/task-mobile-layout'
import type { LogCategory, MidjourneyLog } from '../types'
import { CommonLogMobileCard } from './common-log-mobile-card'

const logTypeRowTint: Record<number, string> = {
  [LOG_TYPE_ENUM.ERROR]:
    'bg-rose-50/40 dark:bg-rose-950/20 border-rose-200/50 dark:border-rose-900/30',
  [LOG_TYPE_ENUM.ANOMALY]:
    'bg-rose-50/40 dark:bg-rose-950/20 border-rose-200/50 dark:border-rose-900/30',
  [LOG_TYPE_ENUM.REFUND]:
    'bg-blue-50/30 dark:bg-blue-950/15 border-blue-200/50 dark:border-blue-900/30',
}

interface UsageLogsMobileListProps<TData> {
  table: Table<TData>
  isLoading?: boolean
  emptyTitle?: string
  emptyDescription?: string
  logCategory: LogCategory
}

function UsageLogsMobileSkeleton(props: { separate: boolean }) {
  const { t } = useTranslation()
  return (
    <div
      role='status'
      aria-label={t('Loading')}
      aria-busy='true'
      className={
        props.separate
          ? 'min-w-0 space-y-3'
          : 'border-border/50 bg-card overflow-hidden rounded-lg border'
      }
    >
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          className={
            props.separate
              ? 'border-border/60 bg-card space-y-3 rounded-xl border p-3.5'
              : 'border-border/40 space-y-2.5 border-b p-3 last:border-b-0'
          }
        >
          <div className='flex items-center justify-between gap-3'>
            <Skeleton className='h-5 w-40 rounded-md' />
            <Skeleton className='h-5 w-16 rounded-md' />
          </div>
          <div className='grid grid-cols-2 gap-x-4 gap-y-2'>
            {[1, 2, 3, 4, 5, 6].map((j) => (
              <div key={j} className='min-w-0 space-y-1'>
                <Skeleton className='h-3 w-10 rounded' />
                <Skeleton className='h-4 w-full rounded' />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function CompactCell<TData>({
  cell,
  fallback = '-',
  className,
  primaryOnly = false,
}: {
  cell?: Cell<TData, unknown>
  fallback?: string
  className?: string
  primaryOnly?: boolean
}) {
  return (
    <div
      className={cn(
        'min-w-0 overflow-hidden leading-tight [&_button]:max-w-full [&_span]:max-w-full',
        primaryOnly &&
          '[&_.flex-col]:min-w-0 [&_.flex-col>*:not(:first-child)]:hidden',
        className
      )}
    >
      {cell ? (
        flexRender(cell.column.columnDef.cell, cell.getContext())
      ) : (
        <span className='text-muted-foreground/50'>{fallback}</span>
      )}
    </div>
  )
}

function SummaryField<TData>({
  label,
  cell,
  className,
  valueClassName,
  primaryOnly = false,
}: {
  label?: string
  cell?: Cell<TData, unknown>
  className?: string
  valueClassName?: string
  primaryOnly?: boolean
}) {
  if (!cell) return null

  return (
    <div
      className={cn('bg-muted/20 min-w-0 rounded-md px-2 py-1.5', className)}
    >
      {label != null && label !== '' && (
        <div className='text-muted-foreground mb-1 text-[11px] leading-none font-medium select-none'>
          {label}
        </div>
      )}
      <CompactCell
        cell={cell}
        primaryOnly={primaryOnly}
        className={valueClassName}
      />
    </div>
  )
}

function TaskLogsCard<TData>({
  cells,
}: {
  cells: Map<string, Cell<TData, unknown>>
}) {
  const { t } = useTranslation()

  const taskIdCell = cells.get('task_id')
  const statusCell = cells.get('status')

  return (
    <div className='space-y-2.5'>
      <div className='flex min-w-0 items-start justify-between gap-3'>
        <CompactCell cell={taskIdCell} className='flex-1' />
        <CompactCell cell={statusCell} className='shrink-0 text-right' />
      </div>

      <div className='grid grid-cols-2 gap-1.5'>
        {TASK_MOBILE_SUMMARY_FIELDS.map((field) => (
          <SummaryField
            key={field.id}
            label={t(field.label)}
            cell={cells.get(field.id)}
            primaryOnly={field.primaryOnly}
          />
        ))}
        <SummaryField
          label={t('Details')}
          cell={cells.get('fail_reason')}
          className='col-span-2 bg-transparent px-0 py-0'
        />
      </div>
    </div>
  )
}

function DrawingLogsCard<TData>({
  cells,
  log,
}: {
  cells: Map<string, Cell<TData, unknown>>
  log?: MidjourneyLog
}) {
  const { t } = useTranslation()

  const actionCell = cells.get('action')
  const codeCell = cells.get('code')
  const durationCell = cells.get('duration')
  const channelCell = cells.get('channel')
  const imageCell = cells.get('image_url')
  const promptCell = cells.get('prompt')
  const failReasonCell = cells.get('fail_reason')
  const status = log?.status ?? ''
  const hasPrompt = !!log?.prompt?.trim()
  const hasFailReason = !!log?.fail_reason?.trim()

  return (
    <div className='min-w-0 space-y-1.5 text-xs leading-4'>
      <div className='flex min-w-0 items-center gap-2'>
        {actionCell && <CompactCell cell={actionCell} className='shrink-0' />}
        <span
          className='min-w-0 flex-1 truncate font-mono text-xs font-medium'
          title={log?.model_name || log?.description || undefined}
        >
          {log?.model_name || log?.description || '-'}
        </span>
        {status ? (
          <StatusBadge
            label={t(mjStatusMapper.getLabel(status))}
            variant={mjStatusMapper.getVariant(status)}
            size='sm'
            copyable={false}
            className='shrink-0'
          />
        ) : null}
      </div>

      {(log?.submit_time || durationCell || channelCell || codeCell) && (
        <div className='text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1'>
          {log?.submit_time ? (
            <span className='font-mono tabular-nums'>
              {formatTimestampToDate(log.submit_time, 'milliseconds')}
            </span>
          ) : null}
          {durationCell && (
            <CompactCell cell={durationCell} primaryOnly className='shrink-0' />
          )}
          {channelCell && (
            <CompactCell cell={channelCell} primaryOnly className='shrink-0' />
          )}
          {codeCell && <CompactCell cell={codeCell} className='shrink-0' />}
        </div>
      )}

      <div className='flex min-w-0 items-center gap-1.5'>
        <span className='text-muted-foreground shrink-0 text-[11px]'>
          {t('Task ID')}
        </span>
        {log?.mj_id ? (
          <StatusBadge
            label={log.mj_id}
            copyText={log.mj_id}
            variant='neutral'
            size='sm'
            className='border-border/60 bg-muted/30 !text-foreground max-w-full min-w-0 truncate rounded-md border px-1.5 py-0.5 font-mono'
          />
        ) : (
          <span className='text-muted-foreground/60'>-</span>
        )}
        {imageCell && log?.image_url ? (
          <span className='ml-auto flex shrink-0 items-center gap-1'>
            <span className='text-muted-foreground text-[11px]'>
              {t('Image')}
            </span>
            <CompactCell cell={imageCell} />
          </span>
        ) : null}
      </div>

      {hasPrompt ? (
        <div className='flex min-w-0 items-baseline gap-1.5'>
          <span className='text-muted-foreground shrink-0 text-[11px]'>
            {t('Prompt')}
          </span>
          <CompactCell
            cell={promptCell}
            className='min-w-0 flex-1 [&_button]:w-full [&_button]:max-w-full [&_span]:block [&_span]:truncate'
          />
        </div>
      ) : log?.source === 'consume_log' ? (
        <div className='text-muted-foreground/60 flex min-w-0 items-baseline gap-1.5 text-[11px]'>
          <span className='shrink-0'>{t('Prompt')}</span>
          <span className='truncate'>{t('Not recorded')}</span>
        </div>
      ) : null}

      {hasFailReason ? (
        <div className='flex min-w-0 items-baseline gap-1.5'>
          <span className='text-muted-foreground shrink-0 text-[11px]'>
            {t('Fail Reason')}
          </span>
          <CompactCell
            cell={failReasonCell}
            className='min-w-0 flex-1 [&_button]:w-full [&_button]:max-w-full [&_span]:block [&_span]:truncate'
          />
        </div>
      ) : null}
    </div>
  )
}

export function UsageLogsMobileList<TData>({
  table,
  isLoading = false,
  emptyTitle,
  emptyDescription,
  logCategory,
}: UsageLogsMobileListProps<TData>) {
  const { t } = useTranslation()

  const resolvedEmptyTitle = emptyTitle ?? t('No Logs Found')
  const resolvedEmptyDescription =
    emptyDescription ??
    t('No usage logs available. Logs will appear here once API calls are made.')

  if (isLoading) {
    return <UsageLogsMobileSkeleton separate={logCategory === 'common'} />
  }

  const rows = table.getRowModel().rows

  if (!rows || rows.length === 0) {
    return (
      <div className='rounded-lg border p-6'>
        <Empty className='border-none p-0'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
              <Database className='size-6' />
            </EmptyMedia>
            <EmptyTitle>{resolvedEmptyTitle}</EmptyTitle>
            <EmptyDescription>{resolvedEmptyDescription}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  return (
    <div
      className={cn(
        logCategory === 'common'
          ? 'min-w-0 space-y-3'
          : 'border-border/50 bg-card overflow-hidden rounded-lg border'
      )}
    >
      {rows.map((row) => {
        const cells = new Map(
          row.getVisibleCells().map((cell) => [cell.column.id, cell])
        )

        const logType = (row.original as Record<string, unknown>).type as
          | number
          | undefined
        const tintClass = logType != null ? (logTypeRowTint[logType] ?? '') : ''

        return (
          <div
            key={row.id}
            className={cn(
              logCategory === 'common'
                ? 'border-border/60 bg-card min-w-0 rounded-xl border p-3.5'
                : 'border-border/40 border-b border-l-2 border-l-transparent transition-colors last:border-b-0',
              logCategory === 'drawing' ? 'p-2.5' : 'p-3',
              tintClass
            )}
          >
            {logCategory === 'common' && (
              <CommonLogMobileCard
                log={row.original as UsageLog}
                cells={cells}
              />
            )}
            {logCategory === 'task' && <TaskLogsCard cells={cells} />}
            {logCategory === 'drawing' && (
              <DrawingLogsCard
                cells={cells}
                log={row.original as MidjourneyLog}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
