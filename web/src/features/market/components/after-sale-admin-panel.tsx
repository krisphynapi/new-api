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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, MessageSquare } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import {
  closeMarketAfterSale,
  listAdminMarketAfterSales,
  type MarketAfterSale,
} from '../api'
import { AfterSaleThreadDialog } from './after-sale-thread'

function statusBadge(status: number, t: (key: string) => string) {
  if (status === 2)
    return (
      <Badge variant='outline' className='rounded-sm text-[10px]'>
        {t('Closed')}
      </Badge>
    )
  if (status === 1)
    return (
      <Badge variant='secondary' className='rounded-sm text-[10px]'>
        {t('Processing')}
      </Badge>
    )
  return (
    <Badge variant='destructive' className='rounded-sm text-[10px]'>
      {t('Waiting for reply')}
    </Badge>
  )
}

const FILTERS = [
  [-1, 'All'],
  [0, 'Waiting for reply'],
  [1, 'Processing'],
  [2, 'Closed'],
] as const

/** 管理端「售后」面板：所有售后都在这里，点开就是三方会话。 */
export function AfterSaleAdminPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<number>(-1)
  const [threadID, setThreadID] = useState<number | null>(null)
  const [closingID, setClosingID] = useState<number | null>(null)

  const query = useQuery({
    queryKey: ['market', 'admin', 'after-sales', status],
    queryFn: () => listAdminMarketAfterSales(status),
  })
  const rows = query.data ?? []

  const close = async (row: MarketAfterSale) => {
    setClosingID(row.id)
    try {
      await closeMarketAfterSale(row.id)
      toast.success(t('After-sales ticket closed'))
      await queryClient.invalidateQueries({
        queryKey: ['market', 'admin', 'after-sales'],
      })
      await queryClient.invalidateQueries({
        queryKey: ['market-inbox-summary'],
      })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setClosingID(null)
    }
  }

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-wrap items-center gap-x-5 gap-y-2 border-b'>
        {FILTERS.map(([value, label]) => (
          <button
            key={value}
            type='button'
            onClick={() => setStatus(value)}
            className={cn(
              'relative -mb-px shrink-0 border-b-2 border-transparent pb-2 text-xs whitespace-nowrap transition-colors',
              status === value
                ? 'border-foreground text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t(label)}
          </button>
        ))}
        <span className='text-muted-foreground ml-auto pb-2 text-[11px]'>
          {t(
            'Buyer, seller and admin share one conversation; admin can always read it'
          )}
        </span>
      </div>

      {query.isLoading ? (
        <div className='text-muted-foreground rounded-md border px-4 py-12 text-center text-xs'>
          {t('Loading...')}
        </div>
      ) : rows.length === 0 ? (
        <div className='text-muted-foreground rounded-md border px-4 py-12 text-center text-xs'>
          {t('No after-sales requests')}
        </div>
      ) : (
        <div className='bg-border grid grid-cols-1 gap-px overflow-hidden rounded-md border lg:grid-cols-2'>
          {rows.map((row) => (
            <div
              key={row.id}
              className='bg-card flex flex-col gap-1.5 p-3 text-xs'
            >
              <div className='flex flex-wrap items-center gap-2'>
                <span className='truncate font-medium'>{row.product_name}</span>
                {statusBadge(row.status, t)}
                {row.admin_unread > 0 ? (
                  <Badge
                    variant='destructive'
                    className='rounded-sm text-[10px]'
                  >
                    {t('Unread')} {row.admin_unread}
                  </Badge>
                ) : null}
                <span className='text-muted-foreground ml-auto font-mono text-[10px]'>
                  #{row.id}
                </span>
              </div>
              <div className='text-muted-foreground flex flex-wrap gap-x-3 font-mono text-[10px]'>
                <span>
                  {t('Order')} #{row.order_id}
                </span>
                <span>
                  {t('Buyer')} #{row.user_id}
                </span>
                {row.seller_user_id > 0 ? (
                  <span>
                    {t('Seller')} #{row.seller_user_id}
                  </span>
                ) : (
                  <span>{t('Official product')}</span>
                )}
                <span>{new Date(row.created_at * 1000).toLocaleString()}</span>
              </div>
              <div className='bg-muted/40 rounded-md border px-2 py-1.5 break-all'>
                {row.reason}
              </div>
              {row.reply ? (
                <div className='rounded-md border border-emerald-500/40 px-2 py-1.5 break-all text-emerald-600'>
                  {t('Latest reply')}: {row.reply}
                </div>
              ) : null}
              <div className='mt-1 flex flex-wrap justify-end gap-1.5'>
                {row.status !== 2 ? (
                  <Button
                    variant='ghost'
                    size='sm'
                    className='h-7 gap-1 text-[11px]'
                    disabled={closingID === row.id}
                    onClick={() => void close(row)}
                  >
                    {closingID === row.id ? (
                      <Loader2 className='size-3 animate-spin' />
                    ) : (
                      <CheckCircle2 className='size-3' />
                    )}
                    {t('Close ticket')}
                  </Button>
                ) : null}
                <Button
                  variant='outline'
                  size='sm'
                  className='h-7 gap-1 text-[11px]'
                  onClick={() => setThreadID(row.id)}
                >
                  <MessageSquare className='size-3' />
                  {t('Open conversation')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <AfterSaleThreadDialog
        afterSaleId={threadID}
        onClose={() => setThreadID(null)}
        onChanged={() =>
          void queryClient.invalidateQueries({
            queryKey: ['market', 'admin', 'after-sales'],
          })
        }
      />
    </div>
  )
}
