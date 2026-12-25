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
import { Loader2, MessageSquare, Send } from 'lucide-react'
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
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  getMarketAfterSale,
  postMarketAfterSaleMessage,
  type MarketAfterSaleMessage,
} from '../api'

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

function roleLabel(
  role: MarketAfterSaleMessage['author_role'],
  t: (key: string) => string
) {
  if (role === 'admin') return t('Admin')
  if (role === 'seller') return t('Seller')
  if (role === 'system') return t('System')
  return t('Buyer')
}

function roleClass(role: MarketAfterSaleMessage['author_role']) {
  if (role === 'admin') return 'border-sky-500/40 bg-sky-500/5'
  if (role === 'seller') return 'border-amber-500/40 bg-amber-500/5'
  return 'bg-muted/40'
}

export function AfterSaleThreadDialog(props: {
  afterSaleId: number | null
  onClose: () => void
  onChanged?: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const open = (props.afterSaleId ?? 0) > 0
  const query = useQuery({
    queryKey: ['market-after-sale-detail', props.afterSaleId],
    queryFn: () => getMarketAfterSale(props.afterSaleId ?? 0),
    enabled: open,
    staleTime: 0,
  })
  const detail = query.data

  const send = async () => {
    const content = reply.trim()
    if (!content || !props.afterSaleId) {
      toast.error(t('Message content is required'))
      return
    }
    setSending(true)
    try {
      await postMarketAfterSaleMessage(props.afterSaleId, content)
      setReply('')
      await query.refetch()
      await queryClient.invalidateQueries({
        queryKey: ['market-inbox-summary'],
      })
      await queryClient.invalidateQueries({ queryKey: ['market-after-sales'] })
      await queryClient.invalidateQueries({
        queryKey: ['market-seller-after-sales'],
      })
      props.onChanged?.()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !value && props.onClose()}>
      <DialogContent className='flex h-[88svh] max-h-[88svh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0'>
        <DialogHeader className='border-b px-4 pt-4 pb-3'>
          <DialogTitle className='flex items-center gap-2 text-base'>
            <MessageSquare className='size-4' />
            {t('After-sales conversation')}
          </DialogTitle>
          <DialogDescription className='text-xs'>
            {detail
              ? `${detail.product_name} · ${t('Order')} #${detail.order_id}`
              : t('Loading...')}
          </DialogDescription>
        </DialogHeader>

        {query.isLoading ? (
          <div className='text-muted-foreground flex flex-1 items-center justify-center text-xs'>
            {t('Loading...')}
          </div>
        ) : !detail ? (
          <div className='text-muted-foreground flex flex-1 items-center justify-center text-xs'>
            {t('After-sales record not found')}
          </div>
        ) : (
          <>
            <div className='border-b px-4 py-2 text-[11px]'>
              <div className='flex flex-wrap items-center gap-2'>
                {statusBadge(detail.status, t)}
                <span className='text-muted-foreground'>
                  {t('Buyer')} #{detail.user_id}
                </span>
                {detail.seller_user_id > 0 ? (
                  <span className='text-muted-foreground'>
                    {t('Seller')} #{detail.seller_user_id}
                  </span>
                ) : (
                  <span className='text-muted-foreground'>
                    {t('Official product')}
                  </span>
                )}
                <span className='text-muted-foreground ml-auto'>
                  {new Date(detail.created_at * 1000).toLocaleString()}
                </span>
              </div>
            </div>

            <div className='flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-3'>
              {(detail.messages ?? []).length === 0 ? (
                <div className='text-muted-foreground py-8 text-center text-xs'>
                  {t('No messages yet')}
                </div>
              ) : (
                (detail.messages ?? []).map((message) => (
                  <div
                    key={message.id}
                    className={cn(
                      'rounded-md border px-2.5 py-2 text-xs',
                      roleClass(message.author_role)
                    )}
                  >
                    <div className='mb-1 flex items-center gap-2 text-[10px]'>
                      <span className='font-medium'>
                        {message.author_name ||
                          roleLabel(message.author_role, t)}
                      </span>
                      <span className='text-muted-foreground'>
                        {roleLabel(message.author_role, t)}
                      </span>
                      <span className='text-muted-foreground ml-auto'>
                        {new Date(message.created_at * 1000).toLocaleString()}
                      </span>
                    </div>
                    <div className='break-all whitespace-pre-wrap'>
                      {message.content}
                    </div>
                  </div>
                ))
              )}
            </div>

            {detail.status === 2 ? (
              <div className='text-muted-foreground border-t px-4 py-3 text-center text-xs'>
                {t('This after-sales ticket is closed')}
              </div>
            ) : (
              <div className='flex flex-col gap-2 border-t px-3 py-3'>
                <Textarea
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                  className='min-h-[72px] text-xs'
                  maxLength={2000}
                  placeholder={t('Reply to this after-sales conversation')}
                />
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-muted-foreground text-[10px]'>
                    {reply.length}/2000
                  </span>
                  <Button
                    size='sm'
                    className='gap-1.5'
                    disabled={sending}
                    onClick={() => void send()}
                  >
                    {sending ? (
                      <Loader2 className='size-3.5 animate-spin' />
                    ) : (
                      <Send className='size-3.5' />
                    )}
                    {t('Send message')}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
