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
import { Coins, Percent, TrendingDown, TrendingUp } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StatCard } from '@/features/dashboard/components/ui/stat-card'
import { cn } from '@/lib/utils'

import { useCommerceProfit, type CommerceProfitRow } from '../api'
import { getCalendarPeriodRange } from './commerce-stats-panel'

type PeriodSelection = 'day' | 'week' | 'month'
type ProfitView = 'channel' | 'group' | 'channel_group'

const PERIOD_OPTIONS: Array<{ value: PeriodSelection; label: string }> = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
]

function formatMoney(value: number): string {
  // 站点计价单位是草，不再显示美元符号
  return `${Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} 草`
}

function formatRatio(value: number): string {
  return `${Number(value || 0).toFixed(2)}x`
}

function formatPercent(rate: number): string {
  return `${(Number(rate || 0) * 100).toFixed(1)}%`
}

/**
 * 利润核算面板（spec 341）。
 *
 * 计算口径：
 *   挂牌价 = tokens × 模型基础倍率（不含任何分组倍率，取自模型定价表）
 *   卖价   = 挂牌价 × 该请求实际计费分组的倍率
 *   成本   = 挂牌价 × 该请求最终落地渠道的上游成本倍率（channel setting）
 *   利润   = 卖价 − 成本 = 挂牌价 × (分组倍率 − 渠道成本倍率)
 *
 * 渠道归属用日志里的 channel_id，重试时记录的是真正完成请求的那个渠道，
 * 所以不会把利润错记到首个被尝试的渠道上。
 */
function ProfitRowItem(props: { row: CommerceProfitRow }) {
  const { t } = useTranslation()
  const row = props.row
  const positive = row.profit >= 0

  return (
    <div className='border-border/60 bg-background/60 rounded-lg border px-3 py-2'>
      <div className='flex items-center justify-between gap-2'>
        <span className='min-w-0 truncate text-sm font-medium' title={row.label}>
          {row.label}
        </span>
        <span
          className={cn(
            'shrink-0 font-mono text-sm font-semibold tabular-nums',
            positive ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
          )}
        >
          {formatMoney(row.profit)}
        </span>
      </div>
      <div className='text-muted-foreground mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px]'>
        <span>
          {t('Sell ratio')} <span className='text-foreground/80 font-mono'>{formatRatio(row.sell_ratio)}</span>
        </span>
        <span>
          {t('Cost ratio')} <span className='text-foreground/80 font-mono'>{formatRatio(row.cost_ratio)}</span>
        </span>
        <span>
          {t('Revenue')} <span className='text-foreground/80 font-mono'>{formatMoney(row.revenue)}</span>
        </span>
        <span>
          {t('Upstream cost')} <span className='text-foreground/80 font-mono'>{formatMoney(row.cost)}</span>
        </span>
        <span>
          {t('Margin')} <span className='text-foreground/80 font-mono'>{formatPercent(row.margin)}</span>
        </span>
        <span>
          {t('Requests')} <span className='text-foreground/80 font-mono'>{row.requests}</span>
        </span>
      </div>
    </div>
  )
}

export function ProfitPanel() {
  const { t } = useTranslation()
  const [period, setPeriod] = useState<PeriodSelection>('day')
  const [view, setView] = useState<ProfitView>('channel')

  const range = getCalendarPeriodRange(period)
  const params = {
    start: Math.floor(range.start.getTime() / 1000),
    end: Math.floor(range.end.getTime() / 1000),
  }
  const query = useCommerceProfit(params)
  const data = query.data ?? null
  const loading = query.isLoading
  const error = query.isError

  const rows =
    view === 'channel'
      ? data?.by_channel ?? []
      : view === 'group'
        ? data?.by_group ?? []
        : data?.by_channel_group ?? []
  const totals = data?.totals
  const missing = data?.pricing_missing ?? []

  return (
    <section className='bg-card overflow-hidden rounded-xl border shadow-xs'>
      <div className='border-border/60 flex flex-col gap-2 border-b px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4'>
        <div className='flex min-w-0 items-center gap-2'>
          <h3 className='shrink-0 text-sm font-semibold whitespace-nowrap'>
            {t('Profit calculation')}
          </h3>
          <span className='text-muted-foreground truncate text-[11px]'>
            {t('Sell ratio')} − {t('Cost ratio')} × {t('Listed price')}
          </span>
        </div>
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
          {(['channel', 'group', 'channel_group'] as const).map((item) => (
            <button
              key={item}
              type='button'
              aria-pressed={view === item}
              onClick={() => setView(item)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs transition-colors',
                view === item
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border text-muted-foreground hover:text-foreground'
              )}
            >
              {item === 'channel'
                ? t('By channel')
                : item === 'group'
                  ? t('By group')
                  : t('Channel × group')}
            </button>
          ))}
        </div>
      </div>

      <div className='space-y-3 p-3 sm:p-4'>
        <div className='grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:gap-3'>
          <div className='bg-background/60 rounded-lg border px-2 py-1.5 sm:rounded-xl sm:p-3'>
            <StatCard
              title={t('Revenue')}
              value={loading ? '—' : formatMoney(totals?.revenue ?? 0)}
              description={t('Listed price') + ' ' + formatMoney(totals?.base ?? 0)}
              icon={Coins}
              tone='accent-1'
              loading={loading}
              error={error}
              compactMobile
            />
          </div>
          <div className='bg-background/60 rounded-lg border px-2 py-1.5 sm:rounded-xl sm:p-3'>
            <StatCard
              title={t('Upstream cost')}
              value={loading ? '—' : formatMoney(totals?.cost ?? 0)}
              description={`${t('Cost ratio')} ${formatRatio(totals?.cost_ratio ?? 0)}`}
              icon={TrendingDown}
              tone='accent-3'
              loading={loading}
              error={error}
              compactMobile
            />
          </div>
          <div className='bg-background/60 rounded-lg border px-2 py-1.5 sm:rounded-xl sm:p-3'>
            <StatCard
              title={t('Profit')}
              value={loading ? '—' : formatMoney(totals?.profit ?? 0)}
              description={`${t('Margin')} ${formatPercent(totals?.margin ?? 0)}`}
              icon={TrendingUp}
              tone='accent-2'
              loading={loading}
              error={error}
              compactMobile
            />
          </div>
          <div className='bg-background/60 rounded-lg border px-2 py-1.5 sm:rounded-xl sm:p-3'>
            <StatCard
              title={t('Profit margin')}
              value={loading ? '—' : formatPercent(totals?.margin ?? 0)}
              description={`${t('Sell ratio')} ${formatRatio(totals?.sell_ratio ?? 0)}`}
              icon={Percent}
              tone='accent-2'
              loading={loading}
              error={error}
              compactMobile
            />
          </div>
        </div>

        {missing.length > 0 ? (
          <div className='text-muted-foreground rounded-md border border-dashed px-3 py-2 text-[11px]'>
            {t('Models priced by the default ratio (no configured model ratio):')}{' '}
            <span className='text-foreground/80 font-mono'>{missing.join(', ')}</span>
          </div>
        ) : null}

        {rows.length === 0 ? (
          <div className='text-muted-foreground rounded-md border border-dashed px-3 py-6 text-center text-xs'>
            {loading ? t('Loading...') : t('No consumption in this period.')}
          </div>
        ) : (
          <div className='flex flex-col gap-2'>
            {rows.map((row) => (
              <ProfitRowItem key={`${view}-${row.key}`} row={row} />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
