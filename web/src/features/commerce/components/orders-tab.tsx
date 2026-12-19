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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  useSubscriptionOrders,
  type SubscriptionOrderItem,
} from '@/features/subscription-orders/api'
import { hasPermission } from '@/lib/admin-permissions'
import { formatTimestampToDate } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import { TopupRecordsTab } from './topup-records-tab'
import { UnifiedOrdersTab } from './unified-orders-tab'

const PAGE_SIZE = 20

// 站内 Badge 只提供这些 variant，这里做映射（success 用 secondary 表示已完成）。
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
      // 用更明确的「待支付」，避免与「待确认」混淆（订单即未付款）。
      return 'Awaiting payment'
    case 'failed':
      return 'Failed'
    case 'expired':
      return 'Expired'
    default:
      return status
  }
}

/** 订单流水 tab（原「订单管理」页，spec 289 合并进商品与支付）。 */
export function SubscriptionOrdersTab() {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('all')
  const [keyword, setKeyword] = useState('')
  const [keywordInput, setKeywordInput] = useState('')

  const query = useSubscriptionOrders({
    page,
    page_size: PAGE_SIZE,
    ...(status !== 'all' ? { status } : {}),
    ...(keyword ? { keyword } : {}),
  })

  const items = query.data?.data?.items ?? []
  const total = query.data?.data?.total ?? 0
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
        <Select
          value={status}
          onValueChange={(value) => {
            if (value === null) return
            setStatus(value)
            setPage(1)
          }}
        >
          <SelectTrigger className='h-8 w-32 text-xs'>
            <SelectValue>
              {status === 'all' ? t('All status') : t(statusLabelKey(status))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>{t('All status')}</SelectItem>
            <SelectItem value='success'>{t('Paid')}</SelectItem>
            <SelectItem value='pending'>{t('Awaiting payment')}</SelectItem>
            <SelectItem value='failed'>{t('Failed')}</SelectItem>
            <SelectItem value='expired'>{t('Expired')}</SelectItem>
          </SelectContent>
        </Select>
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
            'Subscription orders will appear here once users pay.'
          )}
        />
      ) : null}
      {!query.isLoading && items.length > 0 ? (
        <div className='overflow-x-auto'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Order number')}</TableHead>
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
              {items.map((item: SubscriptionOrderItem) => (
                <TableRow key={item.id}>
                  <TableCell className='font-mono text-[11px] whitespace-nowrap'>
                    {item.trade_no}
                  </TableCell>
                  <TableCell className='max-w-32 truncate text-xs'>
                    {item.username || `#${item.user_id}`}
                  </TableCell>
                  <TableCell className='max-w-40 truncate text-xs'>
                    {item.plan_title || `#${item.plan_id}`}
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
                    {formatTimestampToDate(item.complete_time)}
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

/**
 * 订单流水 tab：在「订阅订单」与「充值记录」之间切换。
 * spec 290：用户反馈「充值了没显示」——原因是充值走钱包 top_ups，
 * 与订阅订单 subscription_orders 是两类收入，之前只展示了后者。
 */
type OrdersSubTab = 'all' | 'subscription' | 'topup'

export function OrdersTab() {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadOrders = hasPermission(
    currentUser,
    'billing_order',
    'order_read'
  )
  const canReadRecharges = hasPermission(
    currentUser,
    'billing_recharge',
    'recharge_read'
  )
  const subTabs: Array<[OrdersSubTab, string]> = []
  if (canReadOrders) {
    subTabs.push(['all', t('All orders')])
    subTabs.push(['subscription', t('Subscription orders')])
  }
  if (canReadRecharges) {
    subTabs.push(['topup', t('Top-up records')])
  }
  // 默认展示「全部」：线上收入以钱包充值为准，默认只看订阅订单会让人误以为没有支付记录。
  const [kind, setKind] = useState<OrdersSubTab>(subTabs[0]?.[0] ?? 'all')
  if (subTabs.length === 0) return null
  const activeKind = subTabs.some(([value]) => value === kind)
    ? kind
    : subTabs[0][0]

  return (
    <div className='space-y-3'>
      <div className='flex items-center gap-1.5'>
        {subTabs.map(([value, label]) => (
          <Button
            key={value}
            type='button'
            size='sm'
            variant={activeKind === value ? 'default' : 'outline'}
            className='h-7 rounded-full px-3 text-xs'
            onClick={() => setKind(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {activeKind === 'all' ? <UnifiedOrdersTab /> : null}
      {activeKind === 'subscription' ? <SubscriptionOrdersTab /> : null}
      {activeKind === 'topup' ? <TopupRecordsTab /> : null}
    </div>
  )
}
