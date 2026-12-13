import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { BookOpen, ImageIcon, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { CommerceStats } from '../api'
import {
  listReceipts,
  receiptPath,
  type Receipt,
  formatCny,
} from '../lib/receipt'
import { ReceiptFormDialog } from './receipt-form'

export function ReceiptLedger(props: {
  summary: CommerceStats['receipts']
  range: { start: number; end: number }
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [form, setForm] = useState(false)
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const [page, setPage] = useState(1)
  const [target, setTarget] = useState<Receipt>()
  const [image, setImage] = useState('')
  const params = { p: page, ...(all ? {} : props.range) }
  const entries = useQuery({
    queryKey: ['commerce-receipts', params],
    queryFn: () => listReceipts(params),
    enabled: open,
    gcTime: 0,
  })
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['commerce-stats'] })
    void client.invalidateQueries({ queryKey: ['commerce-receipts'] })
  }
  const cancel = useMutation({
    mutationFn: async (id: number) =>
      requireServerSuccess(
        (await api.post(`${receiptPath}/${id}/void`, {})).data
      ),
    onSuccess: () => {
      setTarget(undefined)
      refresh()
    },
  })
  const proof = useMutation({
    mutationFn: async (id: number) => {
      const res = await api.get<Blob>(`${receiptPath}/${id}/image`, {
        responseType: 'blob',
      })
      if (!['image/jpeg', 'image/png'].includes(res.data.type)) {
        throw new Error(t('Invalid receipt image'))
      }
      return res.data
    },
    onSuccess: (blob) => setImage(URL.createObjectURL(blob)),
    gcTime: 0,
  })
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image)
    },
    [image]
  )
  const names = {
    wechat: t('WeChat Pay'),
    alipay: t('Alipay'),
    other: t('Other'),
  }
  return (
    <div className='flex flex-wrap items-center justify-between gap-3 border-t px-3 py-3 sm:px-5'>
      <div className='flex flex-wrap items-baseline gap-3 text-sm'>
        <span>{t('Manual receipts')}</span>
        <strong className='text-lg tabular-nums'>
          {formatCny(props.summary.amount_fen / 100)}
        </strong>
        <span className='text-muted-foreground text-xs'>
          {t('{{count}} receipts outside orders', {
            count: props.summary.count,
          })}
        </span>
      </div>
      <div className='flex flex-wrap gap-2'>
        <Button
          variant='outline'
          onClick={() => {
            setOpen(true)
            setAll(false)
            setPage(1)
          }}
        >
          <BookOpen />
          {t('Details')}
        </Button>
        {props.summary.can_write && (
          <Button onClick={() => setForm(true)}>
            <Plus />
            {t('Record receipt')}
          </Button>
        )}
      </div>
      {form && (
        <ReceiptFormDialog
          close={() => setForm(false)}
          saved={() => {
            setForm(false)
            refresh()
            toast.success(t('Saved'))
          }}
        />
      )}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('Manual receipts')}
        footer={
          <>
            <Button
              variant='outline'
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              {t('Previous')}
            </Button>
            <Button
              variant='outline'
              disabled={!entries.data?.more}
              onClick={() => setPage(page + 1)}
            >
              {t('Next')}
            </Button>
          </>
        }
      >
        <Button
          variant={all ? 'default' : 'outline'}
          aria-pressed={all}
          onClick={() => {
            setAll(!all)
            setPage(1)
          }}
        >
          {t('All')}
        </Button>
        {entries.isLoading && <p role='status'>{t('Loading...')}</p>}
        {entries.isError && (
          <Button variant='outline' onClick={() => void entries.refetch()}>
            {t('Retry')}
          </Button>
        )}
        {entries.data?.items.length === 0 && (
          <p className='py-6 text-center text-sm'>{t('No records')}</p>
        )}
        <ul className='divide-y'>
          {entries.data?.items.map((r) => (
            <li
              key={r.id}
              className='flex flex-wrap items-center justify-between gap-2 py-3 text-sm'
            >
              <div className='min-w-0 flex-1 basis-56 space-y-1'>
                <div className='flex flex-wrap gap-2'>
                  <strong className={r.voided_at ? 'line-through' : ''}>
                    {formatCny(r.amount_fen / 100)}
                  </strong>
                  {names[r.method]}
                  {r.voided_at > 0 && (
                    <span className='text-destructive'>
                      {t('Voided')} #{r.voided_by}
                    </span>
                  )}
                </div>
                <p className='text-muted-foreground text-xs'>
                  {dayjs.unix(r.received_at).format('YYYY-MM-DD HH:mm')} ·{' '}
                  {t('Admin')} #{r.created_by}
                </p>
                {r.note && <p className='wrap-anywhere'>{r.note}</p>}
              </div>
              <div className='flex flex-wrap gap-2'>
                {r.has_image && (
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={proof.isPending}
                    onClick={() => proof.mutate(r.id)}
                  >
                    <ImageIcon />
                    {t('Payment screenshot')}
                  </Button>
                )}
                {!r.voided_at && props.summary.can_write && (
                  <Button
                    size='sm'
                    variant='ghost'
                    onClick={() => setTarget(r)}
                  >
                    {t('Void')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Dialog>
      <Dialog
        open={!!image}
        onOpenChange={(v) => {
          if (!v) setImage('')
        }}
        title={t('Payment screenshot')}
      >
        {image && (
          <img
            src={image}
            className='mx-auto max-w-full'
            alt={t('Payment screenshot')}
          />
        )}
      </Dialog>
      {target && (
        <ConfirmDialog
          open
          onOpenChange={(v) => {
            if (!v) setTarget(undefined)
          }}
          title={t('Void')}
          desc={t(
            'Exclude {{amount}} from manual receipts and keep the record?',
            { amount: formatCny(target.amount_fen / 100) }
          )}
          destructive
          confirmText={t('Void')}
          isLoading={cancel.isPending}
          handleConfirm={() => cancel.mutate(target.id)}
        />
      )}
    </div>
  )
}
