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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
import { api } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

const PAGE_SIZE = 10

interface ReferralRebateItem {
  id: number
  inviter_id: number
  invitee_id: number
  inviter_name: string
  invitee_name: string
  source: string
  trade_no: string
  base_amount: number
  percent: number
  reward_quota: number
  reward_money: number
  status: string
  reason: string
  create_time: number
}

interface ReferralRebateSummary {
  total_count: number
  granted_count: number
  failed_count: number
  skipped_count: number
  granted_quota: number
  granted_money: number
}

interface ReferralRebateResponse {
  items: ReferralRebateItem[]
  total: number
  summary: ReferralRebateSummary
}

const STATUS_VARIANT: Record<
  string,
  'secondary' | 'warning' | 'destructive' | 'outline'
> = {
  granted: 'secondary',
  failed: 'destructive',
  skipped: 'outline',
}

function statusLabel(status: string): string {
  switch (status) {
    case 'granted':
      return 'Granted'
    case 'failed':
      return 'Failed'
    case 'skipped':
      return 'Skipped'
    default:
      return status
  }
}

/**
 * 推荐返佣记录（只读列表 + 失败补发）。
 *
 * 与「基础身份验证」里的返佣配置放在一起，形成完整的推荐返佣管理入口。
 */
export function ReferralRebateRecords() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('all')

  const query = useQuery({
    queryKey: ['referral-rebates', page, status],
    queryFn: async () => {
      const params: Record<string, string | number> = {
        p: page,
        page_size: PAGE_SIZE,
      }
      if (status !== 'all') params.status = status
      const res = await api.get<{ success: boolean; data?: ReferralRebateResponse }>(
        '/api/subscription/admin/referral-rebates',
        { params }
      )
      return (
        res.data?.data ?? {
          items: [],
          total: 0,
          summary: {
            total_count: 0,
            granted_count: 0,
            failed_count: 0,
            skipped_count: 0,
            granted_quota: 0,
            granted_money: 0,
          },
        }
      )
    },
    staleTime: 15_000,
  })

  const retry = useMutation({
    mutationFn: async (id: number) => {
      const res = await api.post(`/api/subscription/admin/referral-rebates/${id}/retry`)
      if (res.data?.success === false) {
        throw new Error(res.data?.message || 'retry failed')
      }
      return res.data
    },
    onSuccess: () => {
      toast.success(t('Rebate granted'))
      void queryClient.invalidateQueries({ queryKey: ['referral-rebates'] })
    },
    onError: (error) => handleServerError(error),
  })

  const data = query.data
  const items = data?.items ?? []
  const summary = data?.summary
  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className='space-y-3 border-t pt-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <div className='text-xs font-medium'>{t('Rebate records')}</div>
        <Select
          value={status}
          onValueChange={(value) => {
            if (value === null) return
            setStatus(value)
            setPage(1)
          }}
        >
          <SelectTrigger className='h-7 w-32 text-xs'>
            <SelectValue>
              {status === 'all' ? t('All status') : t(statusLabel(status))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>{t('All status')}</SelectItem>
            <SelectItem value='granted'>{t('Granted')}</SelectItem>
            <SelectItem value='failed'>{t('Failed')}</SelectItem>
            <SelectItem value='skipped'>{t('Skipped')}</SelectItem>
          </SelectContent>
        </Select>
        <span className='text-muted-foreground text-xs'>
          {t('Granted total')}: {summary ? `$${summary.granted_money.toFixed(2)}` : '—'}
          {' · '}
          {t('Records')}: {summary?.total_count ?? 0}
          {summary && summary.failed_count > 0
            ? ` · ${t('Failed')}: ${summary.failed_count}`
            : ''}
        </span>
        <Button
          size='sm'
          variant='outline'
          className='ml-auto h-7 text-xs'
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          {query.isFetching ? t('Loading…') : t('Refresh')}
        </Button>
      </div>

      {query.isLoading ? <Skeleton className='h-32 w-full' /> : null}
      {!query.isLoading && items.length === 0 ? (
        <p className='text-muted-foreground py-3 text-xs'>
          {t('No rebate records yet')}
        </p>
      ) : null}
      {!query.isLoading && items.length > 0 ? (
        <div className='overflow-x-auto'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Created')}</TableHead>
                <TableHead>{t('Inviter')}</TableHead>
                <TableHead>{t('Invitee')}</TableHead>
                <TableHead className='text-right'>{t('Paid amount')}</TableHead>
                <TableHead className='text-right'>{t('Percent')}</TableHead>
                <TableHead className='text-right'>{t('Rebate')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className='text-xs whitespace-nowrap'>
                    {formatTimestampToDate(item.create_time)}
                  </TableCell>
                  <TableCell className='max-w-28 truncate text-xs'>
                    {item.inviter_name || `#${item.inviter_id}`}
                  </TableCell>
                  <TableCell className='max-w-28 truncate text-xs'>
                    {item.invitee_name || `#${item.invitee_id}`}
                  </TableCell>
                  <TableCell className='text-right text-xs tabular-nums'>
                    ${Number(item.base_amount || 0).toFixed(2)}
                  </TableCell>
                  <TableCell className='text-right text-xs tabular-nums'>
                    {Number(item.percent || 0)}%
                  </TableCell>
                  <TableCell className='text-right text-xs tabular-nums'>
                    ${Number(item.reward_money || 0).toFixed(2)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[item.status] ?? 'outline'}>
                      {t(statusLabel(item.status))}
                    </Badge>
                    {item.reason ? (
                      <span className='text-muted-foreground ml-1 text-[10px]'>
                        {item.reason}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {item.status === 'granted' ? (
                      <span className='text-muted-foreground text-xs'>-</span>
                    ) : (
                      <Button
                        size='sm'
                        variant='outline'
                        className='h-6 text-xs'
                        disabled={retry.isPending}
                        onClick={() => retry.mutate(item.id)}
                      >
                        {t('Grant')}
                      </Button>
                    )}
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
            className='h-7 text-xs'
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
            className='h-7 text-xs'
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
