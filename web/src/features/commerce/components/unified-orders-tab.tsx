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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatTimestampToDate } from '@/lib/format'

import { useUnifiedOrders, type UnifiedOrderItem } from '../api'

const PAGE_SIZE = 20

const STATUS_VARIANT: Record<
  string,
  'secondary' | 'warning' | 'destructive' | 'outline'
> = {
  success: 'secondary',
  pending: 'warning',
  failed: 'destructive',
  expired: 'outline',
}

function statusLabelKey(status: string): string {
  switch (status) {
    case 'success':
      return 'Paid'
    case 'pending':
      return 'Awaiting payment'
    case 'failed':
      return 'Failed'
    case 'expired':
      return 'Expired'
    default:
      return status
  }
}

/**
 * 订单流水「全部」视图：把订阅订单（subscription_orders）与
 * 钱包在线充值（top_ups）合并按时间倒序展示。
 *
 * 之前默认只看订阅订单，而线上收入几乎全部来自充值，
 * 管理员打开页面只看到「暂无订单」，误以为支付没有记录。
 */
export function UnifiedOrdersTab() {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [keywordInput, setKeywordInput] = useState('')

  const query = useUnifiedOrders({
    page,
    pageSize: PAGE_SIZE,
    kind: 'all',
    ...(keyword ? { keyword } : {}),
  })

  const items = query.data?.items ?? []
  const total = query.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <Input
          value={keywordInput}
          onChange={(event) => setKeywordInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              setKeyword(keywordInput.trim())
              setPage(1)
            }
          }}
          placeholder={t('Order number, username or email')}
          className='h-8 w-full max-w-64 text-xs'
          aria-label={t('Order number, username or email')}
        />
        <Button
          size='sm'
          variant='outline'
          className='h-8 text-xs'
          onClick={() => {
            setKeyword(keywordInput.trim())
            setPage(1)
          }}
        >
          {t('Search')}
        </Button>
        <span className='text-muted-foreground ml-auto text-xs'>
          {t('Total')}: {total}
        </span>
        <Button
          size='sm'
          variant='outline'
          className='h-8 text-xs'
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          {query.isFetching ? t('Loading…') : t('Refresh')}
        </Button>
      </div>

      {query.isLoading ? <Skeleton className='h-64 w-full' /> : null}
      {!query.isLoading && items.length === 0 ? (
        <EmptyState
          title={t('No orders yet')}
          description={t(
            'Subscription orders and wallet top-ups will appear here once users pay.'
          )}
        />
      ) : null}
      {!query.isLoading && items.length > 0 ? (
        <div className='overflow-x-auto'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Order number')}</TableHead>
                <TableHead>{t('Type')}</TableHead>
                <TableHead>{t('Buyer')}</TableHead>
                <TableHead>{t('Plan')}</TableHead>
                <TableHead className='text-right'>{t('Amount')}</TableHead>
                <TableHead>{t('Payment method')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Created')}</TableHead>
                <TableHead>{t('Completed')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item: UnifiedOrderItem) => (
                <TableRow key={`${item.kind}-${item.id}`}>
                  <TableCell className='font-mono text-[11px] whitespace-nowrap'>
                    {item.trade_no}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={item.kind === 'topup' ? 'outline' : 'secondary'}
                    >
                      {item.kind === 'topup' ? t('Top-up') : t('Subscription')}
                    </Badge>
                  </TableCell>
                  <TableCell className='max-w-32 truncate text-xs'>
                    {item.username || `#${item.user_id}`}
                  </TableCell>
                  <TableCell className='max-w-40 truncate text-xs'>
                    {item.kind === 'topup'
                      ? `${item.amount ?? 0} ${t('quota')}`
                      : item.plan_title || `#${item.plan_id}`}
                  </TableCell>
                  <TableCell className='text-right text-xs tabular-nums'>
                    ${Number(item.money || 0).toFixed(2)}
                  </TableCell>
                  <TableCell className='text-xs whitespace-nowrap'>
                    {item.payment_provider
                      ? `${item.payment_provider}${item.payment_method ? ` / ${item.payment_method}` : ''}`
                      : item.payment_method || '-'}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[item.status] ?? 'outline'}>
                      {t(statusLabelKey(item.status))}
                    </Badge>
                  </TableCell>
                  <TableCell className='text-xs whitespace-nowrap'>
                    {formatTimestampToDate(item.create_time)}
                  </TableCell>
                  <TableCell className='text-xs whitespace-nowrap'>
                    {item.complete_time
                      ? formatTimestampToDate(item.complete_time)
                      : '-'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

      {totalPages > 1 ? (
        <div className='flex items-center justify-end gap-2'>
          <Button
            size='sm'
            variant='outline'
            className='h-8 text-xs'
            disabled={page <= 1}
            onClick={() => setPage((prev) => Math.max(1, prev - 1))}
          >
            {t('Previous')}
          </Button>
          <span className='text-muted-foreground text-xs tabular-nums'>
            {page} / {totalPages}
          </span>
          <Button
            size='sm'
            variant='outline'
            className='h-8 text-xs'
            disabled={page >= totalPages}
            onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
          >
            {t('Next')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
