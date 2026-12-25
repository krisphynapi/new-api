import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'

import {
  applyRefundRequest,
  cancelRefundRequest,
  getRefundEligibleOrders,
  getRefundSettings,
  getSelfRefundRequests,
  refundQrcodeUrl,
  uploadRefundQrcode,
} from '../api/refund'
import type {
  RefundEligibleOrder,
  RefundRequest,
  RefundSettings,
} from '../types/refund'

function formatMinor(minor: number, currency = 'USD'): string {
  return `${(minor / 100).toFixed(2)} ${currency}`
}

function statusVariant(status: RefundRequest['status']) {
  if (status === 'approved') return 'default' as const
  if (status === 'rejected') return 'destructive' as const
  if (status === 'cancelled') return 'secondary' as const
  return 'default' as const
}

export function RefundRequestCard() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<RefundSettings | null>(null)
  const [orders, setOrders] = useState<RefundEligibleOrder[]>([])
  const [requests, setRequests] = useState<RefundRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<number | null>(null)
  const [qrcodeName, setQrcodeName] = useState('')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [s, o, r] = await Promise.all([
        getRefundSettings(),
        getRefundEligibleOrders(),
        getSelfRefundRequests(),
      ])
      setSettings(s.data ?? null)
      setOrders(o.data ?? [])
      setRequests(r.data ?? [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const sortedOrders = useMemo(
    () => [...orders].sort((a, b) => b.complete_time - a.complete_time),
    [orders]
  )

  if (!settings?.enabled || (orders.length === 0 && requests.length === 0)) {
    return null
  }

  const handleUpload = async (file?: File) => {
    if (!file) return
    setSubmitting(true)
    try {
      const res = await uploadRefundQrcode(file)
      if (res.success && res.data?.object_name) {
        setQrcodeName(res.data.object_name)
        toast.success(t('Uploaded successfully'))
      } else {
        toast.error(res.message || t('Upload failed'))
      }
    } catch {
      toast.error(t('Upload failed'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmit = async () => {
    if (!selectedOrder || !qrcodeName) {
      toast.error(t('Please select an order and upload a QR code'))
      return
    }
    setSubmitting(true)
    try {
      const res = await applyRefundRequest({
        topup_id: selectedOrder,
        qrcode_object_name: qrcodeName,
        note,
      })
      if (res.success) {
        toast.success(t('Refund request submitted'))
        setOpen(false)
        setSelectedOrder(null)
        setQrcodeName('')
        setNote('')
        await load()
      } else {
        toast.error(res.message || t('Submit failed'))
      }
    } catch {
      toast.error(t('Submit failed'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleCancel = async (id: number) => {
    const res = await cancelRefundRequest(id)
    if (res.success) {
      toast.success(t('Cancelled'))
      await load()
    } else {
      toast.error(res.message || t('Operation failed'))
    }
  }

  return (
    <Card className='gap-0 rounded-lg py-0'>
      <div className='border-b p-4 sm:p-5'>
        <div className='flex items-start justify-between gap-3'>
          <div>
            <h3 className='text-base font-semibold'>{t('Refund requests')}</h3>
            <p className='text-muted-foreground mt-1 text-xs'>
              {settings.notice ||
                t('Only real recharge orders can request a refund. Approved requests are paid manually.')}
            </p>
          </div>
          <Badge variant='outline' className='rounded-md font-normal'>
            {t('Refundable')}: {settings.ratio_basis_points / 100}% ·{' '}
            {settings.deadline_days} {t('days')}
          </Badge>
        </div>
      </div>
      <div className='space-y-3 p-4 sm:p-5'>
        {loading ? (
          <Skeleton className='h-16 w-full' />
        ) : (
          <>
            {sortedOrders.length > 0 && (
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <span className='text-muted-foreground text-xs'>
                  {t('Eligible orders')}: {sortedOrders.length}
                </span>
                <Button size='sm' onClick={() => setOpen(true)}>
                  {t('Apply for refund')}
                </Button>
              </div>
            )}
            {requests.map((r) => (
              <div key={r.id} className='rounded-md border p-3 text-xs'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='font-medium'>
                    {t('Refund request')} #{r.id}
                  </span>
                  <Badge variant={statusVariant(r.status)}>{t(r.status)}</Badge>
                </div>
                <div className='text-muted-foreground mt-1'>
                  {formatMinor(r.refund_amount_minor, r.currency)} · {r.trade_no}
                </div>
                {r.admin_note && (
                  <div className='text-muted-foreground mt-1'>
                    {t('Admin note')}: {r.admin_note}
                  </div>
                )}
                {r.status === 'pending' && (
                  <Button
                    variant='ghost'
                    size='sm'
                    className='mt-2'
                    onClick={() => handleCancel(r.id)}
                  >
                    {t('Cancel request')}
                  </Button>
                )}
              </div>
            ))}
          </>
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Apply for refund')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-4'>
            <div className='space-y-2'>
              <label className='text-sm font-medium'>{t('Recharge order')}</label>
              <select
                className='border-input bg-background h-9 w-full rounded-md border px-3 text-sm'
                value={selectedOrder ?? ''}
                onChange={(e) => setSelectedOrder(Number(e.target.value) || null)}
              >
                <option value=''>{t('Select an order')}</option>
                {sortedOrders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.trade_no} · {formatMinor(o.refund_amount_minor, 'USD')}
                  </option>
                ))}
              </select>
            </div>
            <div className='space-y-2'>
              <label className='text-sm font-medium'>{t('WeChat QR code')}</label>
              <Input
                type='file'
                accept='image/png,image/jpeg'
                onChange={(e) => handleUpload(e.target.files?.[0])}
              />
              {qrcodeName && (
                <img
                  src={refundQrcodeUrl(qrcodeName)}
                  alt='QR code'
                  className='mt-2 h-28 w-28 rounded border object-cover'
                />
              )}
            </div>
            <div className='space-y-2'>
              <label className='text-sm font-medium'>{t('Note')}</label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <Button onClick={handleSubmit} disabled={submitting} className='w-full'>
              {submitting ? t('Submitting…') : t('Submit')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
