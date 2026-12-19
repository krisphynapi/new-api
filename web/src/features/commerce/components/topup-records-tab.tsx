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
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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
import {
  completeOrder,
  getAllBillingHistory,
  isApiSuccess,
} from '@/features/wallet/api'
import type { TopupRecord } from '@/features/wallet/types'
import { hasPermission } from '@/lib/admin-permissions'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { useAuthStore } from '@/stores/auth-store'

const PAGE_SIZE = 20

// 站内 Badge 只提供这些 variant。
const STATUS_VARIANT: Record<
  string,
  'secondary' | 'warning' | 'destructive' | 'outline'
> = {
  success: 'secondary',
  pending: 'warning',
  failed: 'destructive',
  expired: 'outline',
}

function topupStatusLabel(status: string): string {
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
 * 充值记录（钱包在线充值 top_ups）。spec 290 并入「商品与支付 → 订单流水」子切换。
 *
 * 充值流水与订阅订单是两类收入，这里单独展示，并保留「补单」能力
 * （对齐原钱包页的补单行为，仅 root 有 billing.write）。
 */
export function TopupRecordsTab() {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canCompleteOrder = hasPermission(
    currentUser,
    'billing_order',
    'order_write'
  )
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [keywordInput, setKeywordInput] = useState('')
  const [records, setRecords] = useState<TopupRecord[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [completingNo, setCompletingNo] = useState<string | null>(null)

  const fetch = useCallback(async () => {
    setLoading(true)
    try {
      const res = await getAllBillingHistory(page, PAGE_SIZE, keyword)
      if (isApiSuccess(res) && res.data) {
        setRecords(res.data.items || [])
        setTotal(res.data.total || 0)
      } else {
        handleServerError(res, t('Failed to load billing history'))
        setRecords([])
        setTotal(0)
      }
    } catch (error) {
      handleServerError(error)
      setRecords([])
      setTotal(0)
    } finally {
      setLoading(false)
    }
  }, [page, keyword, t])

  useEffect(() => {
    void fetch()
  }, [fetch])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const handleComplete = async (tradeNo: string) => {
    setCompletingNo(tradeNo)
    try {
      const res = await completeOrder({ trade_no: tradeNo })
      if (isApiSuccess(res)) {
        toast.success(t('Order completed'))
        void fetch()
      } else {
        handleServerError(res, t('Failed to complete order'))
      }
    } catch (error) {
      handleServerError(error)
    } finally {
      setCompletingNo(null)
    }
  }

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
          onClick={() => void fetch()}
          disabled={loading}
        >
          {loading ? t('Loading…') : t('Refresh')}
        </Button>
      </div>

      {loading ? <Skeleton className='h-64 w-full' /> : null}
      {!loading && records.length === 0 ? (
        <EmptyState
          title={t('No top-up records yet')}
          description={t('Wallet recharges will appear here once users pay.')}
        />
      ) : null}
      {!loading && records.length > 0 ? (
        <div className='overflow-x-auto'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Order number')}</TableHead>
                <TableHead>{t('User ID')}</TableHead>
                <TableHead className='text-right'>{t('Amount')}</TableHead>
                <TableHead className='text-right'>{t('Quota added')}</TableHead>
                <TableHead>{t('Payment method')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Created')}</TableHead>
                <TableHead>{t('Completed')}</TableHead>
                {canCompleteOrder ? (
                  <TableHead>{t('Actions')}</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className='font-mono text-[11px] whitespace-nowrap'>
                    {item.trade_no}
                  </TableCell>
                  <TableCell className='text-xs'>#{item.user_id}</TableCell>
                  <TableCell className='text-right text-xs tabular-nums'>
                    ${Number(item.money || 0).toFixed(2)}
                  </TableCell>
                  <TableCell className='text-right text-xs tabular-nums'>
                    {item.amount}
                  </TableCell>
                  <TableCell className='text-xs whitespace-nowrap'>
                    {item.payment_method || '-'}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[item.status] ?? 'outline'}>
                      {t(topupStatusLabel(item.status))}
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
                  {canCompleteOrder ? (
                    <TableCell>
                      {item.status === 'pending' ? (
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          className='h-7 text-xs'
                          disabled={completingNo === item.trade_no}
                          onClick={() => void handleComplete(item.trade_no)}
                        >
                          {completingNo === item.trade_no
                            ? t('Completing…')
                            : t('Complete')}
                        </Button>
                      ) : (
                        <span className='text-muted-foreground text-xs'>-</span>
                      )}
                    </TableCell>
                  ) : null}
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
