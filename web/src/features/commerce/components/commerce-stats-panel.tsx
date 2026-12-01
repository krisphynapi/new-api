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
import {
  Banknote,
  CreditCard,
  Ticket,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StatCard } from '@/features/dashboard/components/ui/stat-card'
import { cn } from '@/lib/utils'

import { useCommerceStats, type CommerceStats } from '../api'

type PeriodSelection = 'day' | 'week' | 'month'

const PERIOD_OPTIONS: Array<{ value: PeriodSelection; label: string }> = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
]

export function getCalendarPeriodRange(
  period: PeriodSelection,
  now = new Date()
): { start: Date; end: Date } {
  const start = new Date(now)
  let end = new Date(now)
  if (period === 'day') {
    start.setHours(0, 0, 0, 0)
    end.setHours(23, 59, 59, 999)
  } else if (period === 'week') {
    // Match dayjs().startOf('week'): Sunday through Saturday in local time.
    const weekStart = new Date(now)
    weekStart.setDate(weekStart.getDate() - weekStart.getDay())
    weekStart.setHours(0, 0, 0, 0)
    start.setTime(weekStart.getTime())
    end = new Date(weekStart)
    end.setDate(weekStart.getDate() + 6)
    end.setHours(23, 59, 59, 999)
  } else {
    start.setDate(1)
    start.setHours(0, 0, 0, 0)
    end.setMonth(end.getMonth() + 1, 0)
    end.setHours(23, 59, 59, 999)
  }
  return { start, end }
}

function formatMoney(value: number): string {
  return `$${Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatPercent(rate: number): string {
  return `${(Number(rate || 0) * 100).toFixed(1)}%`
}

/**
 * 与「概览 / 数据看板」页一致的统一卡片外壳：
 * bg-card + rounded-xl + border + shadow-xs。
 */
function PanelCard(props: {
  title?: string
  action?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section
      className={cn(
        'bg-card overflow-hidden rounded-xl border shadow-xs',
        props.className
      )}
    >
      {props.title ? (
        <div className='border-border/60 flex flex-col gap-2 border-b px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4'>
          <h3 className='shrink-0 text-sm font-semibold whitespace-nowrap'>
            {props.title}
          </h3>
          {props.action}
        </div>
      ) : null}
      {props.children}
    </section>
  )
}

type StatItem = {
  title: string
  value: string
  description: string
  icon: LucideIcon
  tone: 'accent-1' | 'accent-2' | 'accent-3'
  sparkline?: number[]
  sparklineVariant?: 'bars' | 'line'
}

/** 时间范围：预设天数，或自定义起止。 */
/** spec 293：商品与支付概览卡片，按本地自然日/周/月查看。 */
export function CommerceStatsPanel() {
  const { t } = useTranslation()
  const [period, setPeriod] = useState<PeriodSelection>('month')

  const range = getCalendarPeriodRange(period)
  const statsParams = {
    start: Math.floor(range.start.getTime() / 1000),
    end: Math.floor(range.end.getTime() / 1000),
  }

  const query = useCommerceStats(statsParams)
  const data: CommerceStats | null = query.data ?? null
  const loading = query.isLoading
  const error = query.isError

  const items: StatItem[] = [
    {
      // 总收入 = 订阅订单 + 钱包充值。之前概览只把订阅订单当作「收入」，
      // 而线上几乎全部收入来自充值，导致管理员误以为付款没被统计。
      title: t('Total revenue'),
      value: loading
        ? '—'
        : formatMoney(
            (data?.overview.success_amount ?? 0) +
              (data?.topup.overview.success_amount ?? 0)
          ),
      description: t('{{sub}} subscription · {{top}} top-up', {
        sub: formatMoney(data?.overview.success_amount ?? 0),
        top: formatMoney(data?.topup.overview.success_amount ?? 0),
      }),
      icon: Banknote,
      tone: 'accent-1',
      sparkline: (data?.trend ?? []).map(
        (p, index) =>
          p.success_amount + (data?.topup.trend[index]?.success_amount ?? 0)
      ),
      sparklineVariant: 'line',
    },
    {
      title: t('Subscription revenue'),
      value: loading ? '—' : formatMoney(data?.overview.success_amount ?? 0),
      description: t('{{count}} paid subscription orders', {
        count: data?.overview.success_orders ?? 0,
      }),
      icon: Wallet,
      tone: 'accent-2',
      sparkline: data?.trend.map((p) => p.success_amount) ?? [],
      sparklineVariant: 'line',
    },
    {
      title: t('Top-up revenue'),
      value: loading
        ? '—'
        : formatMoney(data?.topup.overview.success_amount ?? 0),
      description: t('{{count}} successful top-ups', {
        count: data?.topup.overview.success_orders ?? 0,
      }),
      icon: CreditCard,
      tone: 'accent-2',
      sparkline: data?.topup.trend.map((p) => p.success_amount) ?? [],
      sparklineVariant: 'line',
    },
    {
      title: t('Awaiting payment'),
      value: loading
        ? '—'
        : formatMoney(
            (data?.overview.pending_amount ?? 0) +
              (data?.topup.overview.pending_amount ?? 0)
          ),
      description: t('{{orders}} subscription · {{topups}} top-up pending', {
        orders: data?.overview.pending_orders ?? 0,
        topups: data?.topup.overview.pending_orders ?? 0,
      }),
      icon: TrendingUp,
      tone: 'accent-3',
    },
    {
      title: t('Redemption usage'),
      value: loading ? '—' : formatPercent(data?.redemption.usage_rate ?? 0),
      description: t('{{used}} used / {{total}} total', {
        used: data?.redemption.used ?? 0,
        total: data?.redemption.total ?? 0,
      }),
      icon: Ticket,
      tone: 'accent-2',
    },
  ]

  return (
    <div className='space-y-3'>
      {/* 概览：标题 + 时间切换 + 4 个统计块，全部装在统一卡片里 */}
      <PanelCard
        title={t('Commerce overview')}
        action={
          <div className='flex flex-wrap items-center justify-end gap-1.5'>
            {PERIOD_OPTIONS.map((option) => (
              <button
                key={option.value}
                type='button'
                aria-pressed={period === option.value}
                onClick={() => setPeriod(option.value)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs transition-colors',
                  period === option.value
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-border text-muted-foreground hover:text-foreground'
                )}
              >
                {t(option.label)}
              </button>
            ))}
          </div>
        }
      >
        <div className='grid grid-cols-2 gap-1.5 p-3 sm:grid-cols-4 sm:gap-3 sm:p-5'>
          {items.map((it) => (
            <div
              key={it.title}
              className='bg-background/60 rounded-lg border px-2 py-1.5 sm:rounded-xl sm:p-3'
            >
              <StatCard
                title={it.title}
                value={it.value}
                description={it.description}
                icon={it.icon}
                tone={it.tone}
                sparkline={it.sparkline}
                sparklineVariant={it.sparklineVariant}
                loading={loading}
                error={error}
                compactMobile
              />
            </div>
          ))}
        </div>
      </PanelCard>
    </div>
  )
}
