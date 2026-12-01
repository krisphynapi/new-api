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
import { Eraser, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Textarea } from '@/components/ui/textarea'
import { formatNumber } from '@/lib/format'

import {
  clearWildMonkeyCaptures,
  deleteWildMonkeyCapture,
  getWildMonkeyCapture,
  getWildMonkeyCaptures,
  type WildMonkeyCapture,
} from '../api'
import { formatBytes } from '../lib/format-bytes'

/** 把毫秒时间戳格式化成 "HH:MM:SS" 这种紧凑形式，列表里够看就行。 */
function formatClock(ts: number): string {
  if (!ts) return '—'
  const d = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * WildMonkeyCapturesDialog 调试抓包查看器。
 *
 * 一次调用会留下三份正文：客户端原始请求体、改写后真正发往上游的请求体、
 * 上游响应体。三段并排看，就能判断是「我们改坏了」还是「上游本来就不对」。
 */
export function WildMonkeyCapturesDialog(props: {
  channelId: number
  channelName: string
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState(0)
  const [confirmClear, setConfirmClear] = useState(false)

  const listQuery = useQuery({
    queryKey: ['wild-monkey-captures', props.channelId, page],
    queryFn: () =>
      getWildMonkeyCaptures({
        channelId: props.channelId,
        page,
        pageSize: 10,
      }),
    enabled: props.open,
  })

  // 详情单独取：列表接口刻意不带正文，避免一页几十条 256KB 把响应撑爆。
  const detailQuery = useQuery({
    queryKey: ['wild-monkey-capture', selectedId],
    queryFn: () => getWildMonkeyCapture(selectedId),
    enabled: props.open && selectedId > 0,
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({
      queryKey: ['wild-monkey-captures', props.channelId],
    })
    setSelectedId(0)
  }

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteWildMonkeyCapture(id),
    onSuccess: (res) => {
      if ((res as { success?: boolean }).success) {
        toast.success(t('Capture deleted'))
        invalidate()
      } else {
        toast.error((res as { message?: string }).message || t('Failed to delete'))
      }
    },
    onError: () => toast.error(t('Failed to delete')),
  })

  const clearMutation = useMutation({
    mutationFn: () => clearWildMonkeyCaptures(props.channelId),
    onSuccess: (res) => {
      if ((res as { success?: boolean }).success) {
        toast.success(t('Captures cleared'))
        setConfirmClear(false)
        invalidate()
      } else {
        toast.error((res as { message?: string }).message || t('Failed to clear'))
      }
    },
    onError: () => toast.error(t('Failed to clear')),
  })

  const items = listQuery.data?.items ?? []
  const total = listQuery.data?.total ?? 0
  const pageSize = listQuery.data?.page_size ?? 10
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const detail = detailQuery.data

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-4xl'>
        <DialogHeader>
          <DialogTitle>
            {t('Debug captures')} · {props.channelName}
          </DialogTitle>
          <DialogDescription>
            {t(
              'Only recorded while debug mode is on. Each capture keeps the inbound body, the rewritten body and the upstream response for 7 days, truncated at 256KB.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className='flex flex-wrap items-center gap-2'>
          <span className='text-muted-foreground text-xs'>
            {t('{{count}} capture(s) stored', { count: formatNumber(total) })}
          </span>
          <Button
            size='sm'
            variant='ghost'
            className='text-destructive ml-auto h-7 text-xs'
            disabled={total === 0}
            onClick={() => setConfirmClear(true)}
          >
            <Eraser className='size-3' aria-hidden='true' />
            {t('Clear all')}
          </Button>
        </div>

        <div className='space-y-2'>
          {items.length === 0 ? (
            <p className='text-muted-foreground text-xs'>
              {t('No captures yet. Turn on debug mode and send a request.')}
            </p>
          ) : (
            items.map((item: WildMonkeyCapture) => (
              <div
                key={item.id}
                className='flex flex-wrap items-center gap-2 rounded-md border p-2 text-xs'
              >
                <span className='font-mono'>{formatClock(item.created_at)}</span>
                <span className='text-muted-foreground'>{item.status}</span>
                <span className='text-muted-foreground font-mono'>
                  HTTP {item.http_code || '—'}
                </span>
                <span className='text-muted-foreground'>
                  {formatBytes(
                    item.body_in_bytes + item.body_out_bytes + item.resp_bytes
                  )}
                </span>
                {item.stream && (
                  <span className='text-muted-foreground'>({t('stream')})</span>
                )}
                <Button
                  size='sm'
                  variant='outline'
                  className='ml-auto h-7 text-xs'
                  onClick={() => setSelectedId(item.id)}
                >
                  {t('View')}
                </Button>
                <Button
                  size='sm'
                  variant='ghost'
                  className='text-destructive h-7 text-xs'
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(item.id)}
                >
                  <Trash2 className='size-3' aria-hidden='true' />
                </Button>
              </div>
            ))
          )}
        </div>

        <div className='flex items-center justify-end gap-2'>
          <Button
            size='sm'
            variant='outline'
            className='h-7 text-xs'
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            {t('Previous')}
          </Button>
          <span className='text-muted-foreground text-xs'>
            {page} / {totalPages}
          </span>
          <Button
            size='sm'
            variant='outline'
            className='h-7 text-xs'
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            {t('Next')}
          </Button>
        </div>

        {selectedId > 0 && (
          <div className='space-y-3 rounded-lg border p-3'>
            <div className='flex flex-wrap items-center gap-2'>
              <span className='text-xs font-medium'>
                #{selectedId} · {formatClock(detail?.created_at ?? 0)}
              </span>
              {detail?.truncated ? (
                <span className='text-muted-foreground text-xs'>
                  ({t('truncated')})
                </span>
              ) : null}
              <Button
                size='sm'
                variant='ghost'
                className='ml-auto h-7 text-xs'
                onClick={() => setSelectedId(0)}
              >
                {t('Close')}
              </Button>
            </div>

            {(
              [
                ['body_in', t('Client request body')],
                ['body_out', t('Body sent upstream')],
                ['resp_body', t('Upstream response')],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className='space-y-1'>
                <p className='text-muted-foreground text-xs'>{label}</p>
                <ScrollArea className='bg-muted/30 max-h-40 rounded-md border'>
                  <Textarea
                    readOnly
                    value={(detail?.[key] as string) ?? ''}
                    className='min-h-24 resize-none border-0 bg-transparent font-mono text-xs focus-visible:ring-0'
                  />
                </ScrollArea>
              </div>
            ))}
          </div>
        )}

        <ConfirmDialog
          open={confirmClear}
          onOpenChange={setConfirmClear}
          title={t('Clear all captures')}
          desc={t(
            'Every stored request and response body for this channel will be deleted. This cannot be undone.'
          )}
          destructive
          isLoading={clearMutation.isPending}
          confirmText={t('Clear all')}
          handleConfirm={() => clearMutation.mutate()}
        />
      </DialogContent>
    </Dialog>
  )
}
