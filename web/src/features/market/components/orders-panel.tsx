/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Copy, Download, PackageOpen } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

import { useMyMarketOrderDetail, useMyMarketOrders, type MarketOrder } from '../api'

function orderStatusBadge(status: number, t: (key: string) => string) {
  if (status === 1) return <Badge className='text-[10px]'>{t('Paid')}</Badge>
  if (status === 2)
    return (
      <Badge variant='destructive' className='text-[10px]'>
        {t('Refunded')}
      </Badge>
    )
  return (
    <Badge variant='secondary' className='text-[10px]'>
      {t('Closed')}
    </Badge>
  )
}

function OrderDetailDialog(props: { orderId: number | null; onClose: () => void }) {
  const { t } = useTranslation()
  const query = useMyMarketOrderDetail(props.orderId)
  const detail = query.data

  const copyAll = async () => {
    if (!detail) return
    try {
      await navigator.clipboard.writeText(detail.items.map((i) => i.content).join('\n'))
      toast.success(t('Copied'))
    } catch {
      toast.error(t('Copy failed'))
    }
  }

  return (
    <Dialog open={(props.orderId ?? 0) > 0} onOpenChange={(v) => !v && props.onClose()}>
      <DialogContent className='sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle className='text-base'>{t('Order detail')}</DialogTitle>
          <DialogDescription className='font-mono text-xs'>
            {detail?.order.trade_no ?? '...'}
          </DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <div className='text-muted-foreground py-6 text-center text-xs'>{t('Loading...')}</div>
        ) : detail ? (
          <div className='flex flex-col gap-3'>
            <div className='grid grid-cols-2 gap-2 text-xs'>
              <span className='text-muted-foreground'>{t('Product')}</span>
              <span className='text-right'>{detail.order.product_name}</span>
              <span className='text-muted-foreground'>{t('Quantity')}</span>
              <span className='text-right font-mono'>{detail.order.quantity}</span>
              <span className='text-muted-foreground'>{t('Total')}</span>
              <span className='text-right font-mono'>{formatQuota(detail.order.total_price)}</span>
              <span className='text-muted-foreground'>{t('Status')}</span>
              <span className='text-right'>{orderStatusBadge(detail.order.status, t)}</span>
            </div>
            <div className='flex max-h-[45vh] flex-col gap-2 overflow-y-auto'>
              {detail.items.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    'bg-muted/40 flex items-start justify-between gap-2 rounded-md border px-2.5 py-2',
                    item.revoked && 'opacity-50'
                  )}
                >
                  <span className='font-mono text-xs break-all whitespace-pre-wrap'>
                    {item.revoked ? t('Revoked content') : item.content}
                  </span>
                  {item.download_url && !item.revoked ? (
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='size-6 shrink-0'
                      onClick={() => window.open(item.download_url, '_blank', 'noopener')}
                    >
                      <Download className='size-3.5' />
                    </Button>
                  ) : (
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='size-6 shrink-0'
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(item.content)
                          toast.success(t('Copied'))
                        } catch {
                          toast.error(t('Copy failed'))
                        }
                      }}
                    >
                      <Copy className='size-3.5' />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            {detail.items.length > 0 ? (
              <Button variant='outline' className='gap-1.5' onClick={copyAll}>
                <Copy className='size-4' />
                {t('Copy all')}
              </Button>
            ) : null}
          </div>
        ) : (
          <div className='text-muted-foreground py-6 text-center text-xs'>{t('Order not found')}</div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function OrdersPanel() {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<number | null>(null)
  const query = useMyMarketOrders(page)
  const orders = query.data?.items ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.page_size ?? 20
  const pageCount = Math.max(1, Math.ceil(total / pageSize))

  if (query.isLoading) {
    return (
      <div className='text-muted-foreground rounded-lg border border-dashed px-4 py-16 text-center text-xs'>
        {t('Loading...')}
      </div>
    )
  }

  if (orders.length === 0) {
    return (
      <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-16 text-center text-xs'>
        <PackageOpen className='size-8 opacity-40' />
        {t('No orders yet')}
      </div>
    )
  }

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-col gap-2'>
        {orders.map((order: MarketOrder) => (
          <button
            key={order.id}
            type='button'
            onClick={() => setOpenId(order.id)}
            className='hover:bg-muted/40 flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors'
          >
            <div className='min-w-0 flex-1'>
              <div className='flex items-center gap-2'>
                <span className='truncate text-sm font-medium'>{order.product_name}</span>
                {orderStatusBadge(order.status, t)}
              </div>
              <div className='text-muted-foreground mt-0.5 flex flex-wrap gap-x-3 font-mono text-[11px]'>
                <span>{order.trade_no}</span>
                <span>×{order.quantity}</span>
                <span>{formatQuota(order.total_price)}</span>
                <span>{new Date(order.created_at * 1000).toLocaleString()}</span>
              </div>
            </div>
          </button>
        ))}
      </div>

      {pageCount > 1 ? (
        <div className='flex items-center justify-center gap-2 text-xs'>
          <Button
            variant='outline'
            size='sm'
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            {t('Previous')}
          </Button>
          <span className='text-muted-foreground font-mono'>
            {page} / {pageCount}
          </span>
          <Button
            variant='outline'
            size='sm'
            disabled={page >= pageCount}
            onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
          >
            {t('Next')}
          </Button>
        </div>
      ) : null}

      <OrderDetailDialog orderId={openId} onClose={() => setOpenId(null)} />
    </div>
  )
}
