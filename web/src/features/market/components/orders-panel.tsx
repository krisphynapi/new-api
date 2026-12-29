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
import { useQuery } from '@tanstack/react-query'
import {
  Copy,
  Eye,
  MessageSquare,
  PackageOpen,
  ShieldQuestion,
} from 'lucide-react'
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
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  createMarketAfterSale,
  listMyMarketAfterSales,
  useMyMarketOrderDetail,
  useMyMarketOrders,
  type MarketAfterSale,
  type MarketOrder,
} from '../api'
import { grass } from '../format'
import { AfterSaleThreadDialog } from './after-sale-thread'
import { DeliveryContentView } from './delivery-content'

function orderStatusBadge(status: number, t: (key: string) => string) {
  if (status === 1)
    return <Badge className='rounded-sm text-[10px]'>{t('Paid')}</Badge>
  if (status === 2)
    return (
      <Badge variant='destructive' className='rounded-sm text-[10px]'>
        {t('Refunded')}
      </Badge>
    )
  return (
    <Badge variant='secondary' className='rounded-sm text-[10px]'>
      {t('Closed')}
    </Badge>
  )
}

function afterSaleStatusLabel(status: number, t: (key: string) => string) {
  if (status === 1) return t('Replied')
  if (status === 2) return t('Closed')
  return t('Waiting for reply')
}

/** 订单详情里的售后区块：看已有进度 + 发起新售后（统一由站长处理）。 */
function AfterSaleBlock(props: { orderId: number; orderStatus: number }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [threadOpen, setThreadOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const query = useQuery({
    queryKey: ['market', 'after-sales', 'mine'],
    queryFn: listMyMarketAfterSales,
  })
  const mine = (query.data ?? []).filter(
    (item) => item.order_id === props.orderId
  )
  const latest: MarketAfterSale | undefined = mine[0]
  const canCreate = props.orderStatus === 1

  const submit = async () => {
    if (!reason.trim()) {
      toast.error(t('Please describe the problem'))
      return
    }
    setSaving(true)
    try {
      await createMarketAfterSale(props.orderId, reason.trim())
      toast.success(t('Submitted, the site admin will reply here'))
      setOpen(false)
      setReason('')
      await query.refetch()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className='min-w-0 rounded-md border px-2.5 py-2 text-[11px]'>
      <div className='flex items-start justify-between gap-2'>
        <div className='min-w-0 flex-1'>
          <div className='text-muted-foreground flex items-center gap-1'>
            <ShieldQuestion className='size-3.5' />
            {t('After-sales is handled by the site admin')}
          </div>
          {latest ? (
            <div className='mt-1 flex flex-col gap-0.5'>
              <div className='flex items-center gap-2'>
                <span className='font-medium'>
                  {afterSaleStatusLabel(latest.status, t)}
                </span>
                {latest.user_unread > 0 ? (
                  <Badge
                    variant='destructive'
                    className='rounded-sm text-[9px]'
                  >
                    {t('Unread')} {latest.user_unread}
                  </Badge>
                ) : null}
              </div>
              <span className='text-muted-foreground break-all'>
                {latest.reason}
              </span>
              {latest.reply ? (
                <span className='break-all text-emerald-600'>
                  {t('Latest reply')}: {latest.reply}
                </span>
              ) : null}
              <Button
                variant='link'
                size='sm'
                className='h-auto w-fit gap-1 p-0 text-[11px]'
                onClick={() => setThreadOpen(true)}
              >
                <MessageSquare className='size-3' />
                {t('Open conversation')}
              </Button>
            </div>
          ) : (
            <div className='text-muted-foreground mt-1'>
              {t(
                'Code not working or product mismatch? Start an after-sales request.'
              )}
            </div>
          )}
        </div>
        <Button
          variant='outline'
          size='sm'
          className='h-7 shrink-0 text-[11px]'
          disabled={!canCreate}
          onClick={() => setOpen(true)}
        >
          {t('Start after-sales')}
        </Button>
      </div>
      <AfterSaleThreadDialog
        afterSaleId={threadOpen && latest ? latest.id : null}
        onClose={() => setThreadOpen(false)}
        onChanged={() => void query.refetch()}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {t('Start after-sales')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t(
                'Describe the problem; the site admin will reply on this order'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className='flex flex-col gap-1.5'>
            <Label className='text-xs'>{t('Reason')}</Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className='min-h-[90px] text-xs'
              maxLength={500}
              placeholder={t(
                'For example: the code was already used / does not match the description'
              )}
            />
            <span className='text-muted-foreground text-right text-[10px]'>
              {reason.length}/500
            </span>
          </div>
          <div className='flex justify-end gap-2'>
            <Button variant='outline' size='sm' onClick={() => setOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button
              size='sm'
              disabled={saving}
              onClick={() => void submit()}
              className='gap-1.5'
            >
              {saving ? t('Submitting...') : t('Submit')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function OrderDetailDialog(props: {
  orderId: number | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const query = useMyMarketOrderDetail(props.orderId)
  const detail = query.data

  const copyAll = async () => {
    if (!detail) return
    try {
      await navigator.clipboard.writeText(
        detail.items.map((i) => i.content).join('\n')
      )
      toast.success(t('Copied'))
    } catch {
      toast.error(t('Copy failed'))
    }
  }

  return (
    <Dialog
      open={(props.orderId ?? 0) > 0}
      onOpenChange={(v) => !v && props.onClose()}
    >
      <DialogContent className='min-w-0 grid-cols-[minmax(0,1fr)] overflow-x-hidden sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle className='text-base'>{t('Order detail')}</DialogTitle>
          <DialogDescription className='font-mono text-xs break-all'>
            {detail?.order.trade_no ?? '...'}
          </DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <div className='text-muted-foreground py-6 text-center text-xs'>
            {t('Loading...')}
          </div>
        ) : detail ? (
          <div className='flex flex-col gap-3'>
            <div className='grid min-w-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs'>
              <span className='text-muted-foreground'>{t('Product')}</span>
              <span className='min-w-0 text-right break-words'>
                {detail.order.product_name}
              </span>
              <span className='text-muted-foreground'>{t('Quantity')}</span>
              <span className='min-w-0 text-right font-mono'>
                {detail.order.quantity}
              </span>
              <span className='text-muted-foreground'>{t('Total')}</span>
              <span className='min-w-0 text-right font-mono'>
                {grass(detail.order.total_price)}
              </span>
              <span className='text-muted-foreground'>{t('Status')}</span>
              <span className='min-w-0 text-right'>
                {orderStatusBadge(detail.order.status, t)}
              </span>
            </div>
            <div className='flex max-h-[45vh] min-w-0 flex-col gap-2 overflow-x-hidden overflow-y-auto'>
              {detail.items.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    'min-w-0 rounded-md border p-2',
                    item.revoked && 'opacity-50'
                  )}
                >
                  <DeliveryContentView
                    item={item}
                    resolveDownloadUrl={async (_file, index) => {
                      const fresh = await query.refetch()
                      const freshItem = fresh.data?.items.find(
                        (entry) => entry.id === item.id
                      )
                      return freshItem?.files?.[index]?.download_url
                    }}
                  />
                </div>
              ))}
            </div>
            {detail.items.length > 0 ? (
              <Button
                variant='outline'
                className='w-full gap-1.5'
                onClick={copyAll}
              >
                <Copy className='size-4' />
                {t('Copy all')}
              </Button>
            ) : null}
            <AfterSaleBlock
              orderId={detail.order.id}
              orderStatus={detail.order.status}
            />
          </div>
        ) : (
          <div className='text-muted-foreground py-6 text-center text-xs'>
            {t('Order not found')}
          </div>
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
      <div className='text-muted-foreground rounded-md border px-4 py-16 text-center text-xs'>
        {t('Loading...')}
      </div>
    )
  }

  if (orders.length === 0) {
    return (
      <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-md border px-4 py-16 text-center text-xs'>
        <PackageOpen className='size-8 opacity-40' />
        {t('No orders yet')}
      </div>
    )
  }

  return (
    <div className='flex flex-col gap-3'>
      <div className='divide-border bg-card divide-y overflow-hidden rounded-md border'>
        {orders.map((order: MarketOrder) => (
          <div
            key={order.id}
            role='button'
            tabIndex={0}
            onClick={() => setOpenId(order.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ')
                setOpenId(order.id)
            }}
            className='bg-card hover:bg-muted/40 active:bg-muted/60 flex cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors'
          >
            <div className='min-w-0 flex-1'>
              <div className='flex items-center gap-2'>
                <span className='truncate text-sm font-medium'>
                  {order.product_name}
                </span>
                {orderStatusBadge(order.status, t)}
              </div>
              <div className='text-muted-foreground mt-0.5 flex flex-wrap gap-x-3 font-mono text-[11px]'>
                <span>{order.trade_no}</span>
                <span>×{order.quantity}</span>
                <span>{grass(order.total_price)}</span>
                <span>
                  {new Date(order.created_at * 1000).toLocaleString()}
                </span>
              </div>
            </div>
            <Button
              variant='outline'
              size='sm'
              className='h-7 shrink-0 gap-1 px-2 text-[11px]'
              onClick={(event) => {
                event.stopPropagation()
                setOpenId(order.id)
              }}
            >
              <Eye className='size-3.5' />
              {t('View delivery')}
            </Button>
          </div>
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
