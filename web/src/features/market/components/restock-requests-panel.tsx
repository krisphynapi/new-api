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
import { CheckCircle2, Loader2, PackagePlus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import {
  handleAdminMarketRestockRequest,
  handleSellerMarketRestockRequest,
  listAdminMarketRestockRequests,
  listSellerMarketRestockRequests,
  type MarketRestockRequest,
} from '../api'

const FILTERS = [
  [-1, 'All'],
  [0, 'Waiting for restock'],
  [1, 'Handled'],
] as const

function statusBadge(status: number, t: (key: string) => string) {
  if (status === 1)
    return (
      <Badge variant='secondary' className='rounded-sm text-[10px]'>
        {t('Handled')}
      </Badge>
    )
  return (
    <Badge variant='destructive' className='rounded-sm text-[10px]'>
      {t('Waiting for restock')}
    </Badge>
  )
}

export function RestockRequestsPanel(props: { mode: 'admin' | 'seller' }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<number>(-1)
  const [busyID, setBusyID] = useState<number | null>(null)
  const query = useQuery({
    queryKey: ['market-restock-requests', props.mode, status],
    queryFn: () =>
      props.mode === 'admin'
        ? listAdminMarketRestockRequests(status)
        : listSellerMarketRestockRequests(),
  })
  const rows = query.data ?? []

  const handle = async (row: MarketRestockRequest) => {
    setBusyID(row.id)
    try {
      if (props.mode === 'admin') {
        await handleAdminMarketRestockRequest(row.id)
      } else {
        await handleSellerMarketRestockRequest(row.id)
      }
      toast.success(t('Marked as handled'))
      await queryClient.invalidateQueries({
        queryKey: ['market-restock-requests'],
      })
      await queryClient.invalidateQueries({
        queryKey: ['market-inbox-summary'],
      })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setBusyID(null)
    }
  }

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-wrap items-center gap-x-5 gap-y-2 border-b'>
        {props.mode === 'admin'
          ? FILTERS.map(([value, label]) => (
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
            ))
          : null}
        <span className='text-muted-foreground ml-auto pb-2 text-[11px]'>
          {t(
            'Buyers can request restock from the product page, even when it is sold out'
          )}
        </span>
      </div>

      {query.isLoading ? (
        <div className='text-muted-foreground rounded-md border px-4 py-12 text-center text-xs'>
          {t('Loading...')}
        </div>
      ) : rows.length === 0 ? (
        <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-md border px-4 py-12 text-center text-xs'>
          <PackagePlus className='size-8 opacity-40' />
          {t('No restock requests')}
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
                <span className='text-muted-foreground ml-auto font-mono text-[10px]'>
                  #{row.id}
                </span>
              </div>
              <div className='text-muted-foreground flex flex-wrap gap-x-3 font-mono text-[10px]'>
                <span>
                  {t('Product')} #{row.product_id}
                </span>
                <span>
                  {t('Buyer')} #{row.user_id}
                </span>
                <span>{new Date(row.created_at * 1000).toLocaleString()}</span>
              </div>
              {row.note ? (
                <div className='bg-muted/40 rounded-md border px-2 py-1.5 break-all'>
                  {row.note}
                </div>
              ) : null}
              {row.status === 0 ? (
                <div className='mt-1 flex justify-end'>
                  <Button
                    variant='outline'
                    size='sm'
                    className='h-7 gap-1 text-[11px]'
                    disabled={busyID === row.id}
                    onClick={() => void handle(row)}
                  >
                    {busyID === row.id ? (
                      <Loader2 className='size-3 animate-spin' />
                    ) : (
                      <CheckCircle2 className='size-3' />
                    )}
                    {t('Mark handled')}
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
