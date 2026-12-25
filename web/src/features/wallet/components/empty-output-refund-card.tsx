import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { formatQuota } from '@/lib/format'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

interface Summary {
  today_pending_tokens: number
  today_pending_quota: number
  today_pending_count: number
  total_refund_tokens: number
  total_refund_quota: number
  total_refund_count: number
}

function fmtTokens(n: number): string {
  if (n === 0) return '0'
  if (n < 1000) return String(n)
  if (n < 1000000) return `${(n / 1000).toFixed(1)}K`
  return `${(n / 1000000).toFixed(2)}M`
}

export function EmptyOutputRefundCard() {
  const { t } = useTranslation()
  const [summary, setSummary] = useState<Summary | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const res = requireServerSuccess(
          await api.get('/api/user/empty-output-refund/summary')
        )
        if (alive) setSummary((res.data as Summary) ?? null)
      } catch {
        if (alive) setSummary(null)
      } finally {
        if (alive) setLoading(false)
      }
    }
    void load()
    return () => {
      alive = false
    }
  }, [])

  if (loading) return <Skeleton className='h-20 w-full' />
  if (!summary) return null
  if (
    summary.today_pending_count === 0 &&
    summary.total_refund_count === 0
  ) {
    return null
  }

  return (
    <Card className='gap-0 rounded-lg py-0'>
      <div className='flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:p-5'>
        <div>
          <h3 className='text-base font-semibold'>
            {t('Empty output compensation')}
          </h3>
          <p className='text-muted-foreground mt-1 text-xs'>
            {t('Zero-output requests are credited back automatically.')}
          </p>
        </div>
        <Badge variant='outline' className='rounded-md font-normal'>
          {t('Today pending')}: {summary.today_pending_count}
        </Badge>
      </div>
      <div className='grid gap-3 p-4 text-xs sm:grid-cols-2 sm:p-5'>
        <div className='rounded-md border p-3'>
          <div className='text-muted-foreground'>{t('Today pending')}</div>
          <div className='mt-1 font-medium'>
            {fmtTokens(summary.today_pending_tokens)} {t('Tokens')} ·{' '}
            {formatQuota(summary.today_pending_quota)}
          </div>
        </div>
        <div className='rounded-md border p-3'>
          <div className='text-muted-foreground'>{t('Historical refunded')}</div>
          <div className='mt-1 font-medium'>
            {fmtTokens(summary.total_refund_tokens)} {t('Tokens')} ·{' '}
            {formatQuota(summary.total_refund_quota)}
          </div>
        </div>
      </div>
    </Card>
  )
}
