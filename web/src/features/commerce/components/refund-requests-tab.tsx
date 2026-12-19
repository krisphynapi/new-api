import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import {
  adminListRefundRequests,
  adminReviewRefundRequest,
} from '@/features/wallet/api/refund'
import type {
  RefundRequest,
  RefundRequestStatus,
} from '@/features/wallet/types/refund'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

function fmtMinor(minor: number, currency = 'USD'): string {
  return `${(minor / 100).toFixed(2)} ${currency}`
}

function variant(status: RefundRequestStatus) {
  if (status === 'approved') return 'default' as const
  if (status === 'rejected') return 'destructive' as const
  if (status === 'cancelled') return 'secondary' as const
  return 'warning' as const
}

export function RefundRequestsTab() {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReview = hasPermission(currentUser, 'billing_refund', 'refund_write')
  const [rows, setRows] = useState<RefundRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [status, setStatus] = useState('')
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await adminListRefundRequests({
        p: 1,
        page_size: 100,
        status: status || undefined,
        keyword: keyword || undefined,
      })
      setRows(res.data?.items ?? [])
    } finally {
      setLoading(false)
    }
  }, [status, keyword])

  useEffect(() => {
    void load()
  }, [load])

  const review = async (id: number, approve: boolean) => {
    setBusy(id)
    try {
      const res = await adminReviewRefundRequest(id, approve, notes[id] ?? '')
      if (res.success) {
        toast.success(t('Saved'))
        await load()
      } else {
        toast.error(res.message || t('Operation failed'))
      }
    } finally {
      setBusy(null)
    }
  }

  let listContent = (
    <>
      {rows.map((r) => (
        <Card key={r.id} className='space-y-3 p-4 text-xs'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <span className='font-medium'>
              #{r.id} · {t('User')} {r.user_id} · {r.trade_no}
            </span>
            <Badge variant={variant(r.status)}>{t(r.status)}</Badge>
          </div>
          <div className='text-muted-foreground'>
            {t('Refund amount')}: {fmtMinor(r.refund_amount_minor, r.currency)}{' '}
            / {fmtMinor(r.original_amount_minor, r.currency)} ·{' '}
            {r.ratio_basis_points / 100}% · {r.payment_provider}
          </div>
          {r.note && (
            <div className='text-muted-foreground'>
              {t('Note')}: {r.note}
            </div>
          )}
          <div className='flex items-start gap-3'>
            {r.qrcode_url && (
              <a
                href={r.qrcode_url}
                target='_blank'
                rel='noopener noreferrer'
                className='text-primary underline'
              >
                {t('View QR code')}
              </a>
            )}
          </div>
          {canReview && r.status === 'pending' && (
            <>
              <Textarea
                value={notes[r.id] ?? ''}
                onChange={(e) =>
                  setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                }
                placeholder={t('Admin note')}
                className='h-16'
              />
              <div className='flex gap-2'>
                <Button
                  type='button'
                  size='sm'
                  disabled={busy === r.id}
                  onClick={() => review(r.id, true)}
                >
                  {t('Approve')}
                </Button>
                <Button
                  type='button'
                  size='sm'
                  variant='destructive'
                  disabled={busy === r.id}
                  onClick={() => review(r.id, false)}
                >
                  {t('Reject')}
                </Button>
              </div>
            </>
          )}
        </Card>
      ))}
    </>
  )
  if (loading) {
    listContent = <Skeleton className='h-24 w-full' />
  } else if (rows.length === 0) {
    listContent = (
      <Card className='text-muted-foreground p-6 text-center text-sm'>
        {t('No refund requests')}
      </Card>
    )
  }

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap gap-2'>
        <Input
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder={t('Search by order or user ID')}
          className='h-8 w-56 text-xs'
        />
        <select
          className='border-input bg-background h-8 rounded-md border px-2 text-xs'
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value=''>{t('All statuses')}</option>
          <option value='pending'>{t('pending')}</option>
          <option value='approved'>{t('approved')}</option>
          <option value='rejected'>{t('rejected')}</option>
          <option value='cancelled'>{t('cancelled')}</option>
        </select>
        <Button variant='outline' size='sm' onClick={() => void load()}>
          {t('Refresh')}
        </Button>
      </div>

      {listContent}
    </div>
  )
}
