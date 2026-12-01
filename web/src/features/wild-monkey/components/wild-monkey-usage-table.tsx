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
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatTimestampToDate } from '@/lib/format'

import type { WildMonkeyUsageItem } from '../api'
import { formatBytes } from '../lib/format-bytes'

/** 状态筛选：空 = 全部，not_success = 只看失败。 */
export type WildMonkeyUsageStatusFilter = '' | 'not_success'

/**
 * WildMonkeyUsageTable 展示逐次调用的字节计费明细。
 *
 * 默认不过滤：成功与失败的请求同表列出，失败行额外显示错误原因 ——
 * 「请求为什么没成」不该被埋在成功记录里。
 */
export function WildMonkeyUsageTable(props: {
  items: WildMonkeyUsageItem[]
  loading: boolean
  total: number
  page: number
  pageSize: number
  status: WildMonkeyUsageStatusFilter
  onPageChange: (page: number) => void
  onStatusChange: (status: WildMonkeyUsageStatusFilter) => void
}) {
  const { t } = useTranslation()

  const totalPages = Math.max(1, Math.ceil(props.total / Math.max(1, props.pageSize)))
  const page = Math.min(Math.max(1, props.page), totalPages)

  const filterBar = (
    <div className='flex items-center gap-2'>
      <Button
        type='button'
        size='sm'
        variant={props.status === '' ? 'default' : 'outline'}
        onClick={() => props.onStatusChange('')}
      >
        {t('All')}
      </Button>
      <Button
        type='button'
        size='sm'
        variant={props.status === 'not_success' ? 'default' : 'outline'}
        onClick={() => props.onStatusChange('not_success')}
      >
        {t('Failed only')}
      </Button>
    </div>
  )

  if (props.loading) {
    return (
      <div className='space-y-3'>
        {filterBar}
        <Skeleton className='h-40 w-full' />
      </div>
    )
  }
  if (props.items.length === 0) {
    return (
      <div className='space-y-3'>
        {filterBar}
        <EmptyState
          title={
            props.status === 'not_success'
              ? t('No failed requests')
              : t('No usage yet.')
          }
          description={
            props.status === 'not_success'
              ? t('Nothing has failed in this range.')
              : t('Usage will appear here after your first request.')
          }
          bordered
          className='min-h-0 py-8'
        />
      </div>
    )
  }

  return (
    <div className='space-y-3'>
      {filterBar}
      <div className='overflow-x-auto'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Time')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead>{t('Error')}</TableHead>
              <TableHead className='text-right'>{t('Upload')}</TableHead>
              <TableHead className='text-right'>{t('Download')}</TableHead>
              <TableHead className='text-right'>{t('Charged')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className='text-muted-foreground whitespace-nowrap'>
                  {item.created_at ? formatTimestampToDate(item.created_at) : '-'}
                </TableCell>
                <TableCell>
                  <Badge variant={statusBadgeVariant(item.status)}>
                    {t(`wild_monkey_status_${item.status}`)}
                  </Badge>
                </TableCell>
                <TableCell
                  className='text-muted-foreground max-w-[18rem] truncate text-xs'
                  title={item.error || undefined}
                >
                  {item.error || '-'}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatBytes(item.bytes_in)}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatBytes(item.bytes_out)}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatQuotaWithCurrency(item.quota)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {totalPages > 1 && (
        <div className='flex items-center justify-between gap-2 text-sm'>
          <span className='text-muted-foreground'>
            {t('Total')} {props.total}
          </span>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={page <= 1}
              onClick={() => props.onPageChange(page - 1)}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground whitespace-nowrap'>
              {page} / {totalPages}
            </span>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={page >= totalPages}
              onClick={() => props.onPageChange(page + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

/** statusBadgeVariant 状态标签样式。 */
function statusBadgeVariant(status: string) {
  if (status === 'success') return 'default' as const
  if (status === 'failed') return 'secondary' as const
  return 'outline' as const
}
