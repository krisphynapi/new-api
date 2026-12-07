/*
Copyright (C) 2025 QuantumNous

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
import { Loader2, MessageSquareReply } from 'lucide-react'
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

import { listAdminMarketAfterSales, replyMarketAfterSale, type MarketAfterSale } from '../api'

function statusBadge(status: number, t: (key: string) => string) {
  if (status === 1)
    return (
      <Badge variant='secondary' className='text-[10px]'>
        {t('Replied')}
      </Badge>
    )
  if (status === 2)
    return (
      <Badge variant='outline' className='text-[10px]'>
        {t('Closed')}
      </Badge>
    )
  return (
    <Badge variant='destructive' className='text-[10px]'>
      {t('Waiting for reply')}
    </Badge>
  )
}

const FILTERS = [
  [-1, 'All'],
  [0, 'Waiting for reply'],
  [1, 'Replied'],
  [2, 'Closed'],
] as const

/** 管理端「售后」面板：所有售后都汇总到站长这里，回复后用户在订单详情里看到。 */
export function AfterSaleAdminPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<number>(-1)
  const [replyTarget, setReplyTarget] = useState<MarketAfterSale | null>(null)
  const [reply, setReply] = useState('')
  const [saving, setSaving] = useState(false)

  const query = useQuery({
    queryKey: ['market', 'admin', 'after-sales', status],
    queryFn: () => listAdminMarketAfterSales(status),
  })
  const rows = query.data ?? []

  const submit = async () => {
    if (!replyTarget) return
    if (!reply.trim()) {
      toast.error(t('Reply content is required'))
      return
    }
    setSaving(true)
    try {
      await replyMarketAfterSale(replyTarget.id, reply.trim())
      toast.success(t('Replied'))
      setReplyTarget(null)
      setReply('')
      await queryClient.invalidateQueries({ queryKey: ['market', 'admin', 'after-sales'] })
      await queryClient.invalidateQueries({ queryKey: ['market', 'after-sales', 'mine'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Operation failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-wrap items-center gap-2'>
        {FILTERS.map(([value, label]) => (
          <button
            key={value}
            type='button'
            onClick={() => setStatus(value)}
            className={cn(
              'rounded-full border px-3 py-1 text-xs transition-colors duration-150',
              status === value
                ? 'bg-primary text-primary-foreground border-primary'
                : 'hover:bg-muted'
            )}
          >
            {t(label)}
          </button>
        ))}
        <span className='text-muted-foreground ml-auto text-[11px]'>
          {t('After-sales requests are handled by the site admin, not the seller')}
        </span>
      </div>

      {query.isLoading ? (
        <div className='text-muted-foreground rounded-lg border border-dashed px-4 py-12 text-center text-xs'>
          {t('Loading...')}
        </div>
      ) : rows.length === 0 ? (
        <div className='text-muted-foreground rounded-lg border border-dashed px-4 py-12 text-center text-xs'>
          {t('No after-sales requests')}
        </div>
      ) : (
        <div className='grid grid-cols-1 gap-3 lg:grid-cols-2'>
          {rows.map((row) => (
            <div key={row.id} className='bg-card flex flex-col gap-1.5 rounded-lg border p-3 text-xs'>
              <div className='flex flex-wrap items-center gap-2'>
                <span className='truncate font-medium'>{row.product_name}</span>
                {statusBadge(row.status, t)}
                <span className='text-muted-foreground ml-auto font-mono text-[10px]'>
                  #{row.id}
                </span>
              </div>
              <div className='text-muted-foreground flex flex-wrap gap-x-3 font-mono text-[10px]'>
                <span>{t('Order')} #{row.order_id}</span>
                <span>{t('Buyer')} #{row.user_id}</span>
                <span>{new Date(row.created_at * 1000).toLocaleString()}</span>
              </div>
              <div className='bg-muted/40 rounded-md border px-2 py-1.5 break-all'>{row.reason}</div>
              {row.reply ? (
                <div className='rounded-md border border-emerald-500/40 px-2 py-1.5 break-all text-emerald-600'>
                  {t('Reply')}: {row.reply}
                </div>
              ) : null}
              <div className='mt-1 flex justify-end'>
                <Button
                  variant='outline'
                  size='sm'
                  className='h-7 gap-1 text-[11px]'
                  onClick={() => {
                    setReplyTarget(row)
                    setReply(row.reply || '')
                  }}
                >
                  <MessageSquareReply className='size-3' />
                  {row.reply ? t('Edit reply') : t('Reply')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={Boolean(replyTarget)} onOpenChange={(v) => !v && setReplyTarget(null)}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {replyTarget?.product_name} · {t('After-sales reply')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t('The buyer sees this reply in the order detail')}
            </DialogDescription>
          </DialogHeader>
          {replyTarget ? (
            <div className='text-muted-foreground rounded-md border px-2 py-1.5 text-[11px] break-all'>
              {replyTarget.reason}
            </div>
          ) : null}
          <div className='flex flex-col gap-1.5'>
            <Label className='text-xs'>{t('Reply')}</Label>
            <Textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              className='min-h-[100px] text-xs'
              maxLength={500}
              placeholder={t('Explain how it was resolved, or what the buyer should do next')}
            />
          </div>
          <div className='flex justify-end gap-2'>
            <Button variant='outline' size='sm' onClick={() => setReplyTarget(null)}>
              {t('Cancel')}
            </Button>
            <Button size='sm' disabled={saving} className='gap-1.5' onClick={() => void submit()}>
              {saving ? <Loader2 className='size-3 animate-spin' /> : null}
              {t('Send reply')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
