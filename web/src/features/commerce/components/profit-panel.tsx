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
import { Link } from '@tanstack/react-router'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Clover,
  Coins,
  Percent,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { StatCard } from '@/features/dashboard/components/ui/stat-card'
import { cn } from '@/lib/utils'

import { useCommerceProfit, type CommerceProfitRow } from '../api'
import type { CommerceRange } from '../lib/calendar-period'

type ProfitView = 'channel' | 'group' | 'channel_group'

const VIEW_OPTIONS: Array<{ value: ProfitView; label: string }> = [
  { value: 'channel', label: 'By channel' },
  { value: 'group', label: 'By group' },
  { value: 'channel_group', label: 'Channel × group' },
]

/** 金额只输出数字；单位统一由 CloverAmount 的三叶草图标表示。 */
function formatMoney(value: number): string {
  return Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function CloverAmount(props: {
  value: number
  className?: string
  /** brand：草图标固定绿色；inherit：跟随父级文字颜色（负利润显示红色） */
  tone?: 'brand' | 'inherit'
}) {
  return (
    <span className={cn('inline-flex items-center gap-1', props.className)}>
      <Clover
        className={cn(
          'size-3.5 shrink-0',
          props.tone === 'inherit'
            ? 'text-current'
            : 'text-emerald-600 dark:text-emerald-400'
        )}
      />
      <span className='font-mono tabular-nums'>{formatMoney(props.value)}</span>
    </span>
  )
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
 *   卖价   = 日志实际扣费额度（含缓存折扣与分组倍率）
 *   挂牌价 = 卖价 ÷ 分组倍率（剥掉分组加价）
 *   成本   = 挂牌价 × 该请求最终落地渠道的上游成本倍率（channel setting）
 *   利润   = 卖价 − 成本
 *
 * 渠道归属用日志里的 channel_id，重试时记录的是真正完成请求的那个渠道。
 * 同一渠道服务多个分组时，各分组倍率不同，按「渠道 × 分组」分开计算。
 */
function ProfitRowItem(props: { row: CommerceProfitRow }) {
  const { t } = useTranslation()
  const row = props.row
  const positive = row.profit >= 0
  const unconfigured = row.cost_configured === false

  return (
    <div className='border-border/60 bg-background/60 rounded-lg border px-3 py-2'>
      <div className='flex items-center justify-between gap-2'>
        <span className='flex min-w-0 items-center gap-1.5'>
          <span
            className='min-w-0 truncate text-sm font-medium'
            title={row.label}
          >
            {row.label}
          </span>
          {unconfigured ? (
            <span className='shrink-0 rounded-full border border-amber-500/40 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400'>
              {t('Not configured')}
            </span>
          ) : null}
        </span>
        <span
          className={cn(
            'shrink-0 font-mono text-sm font-semibold tabular-nums',
            positive
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-rose-600 dark:text-rose-400'
          )}
        >
          <CloverAmount value={row.profit} tone='inherit' />
        </span>
      </div>
      <div className='text-muted-foreground mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px]'>
        <span>
          {t('Sell ratio')}{' '}
          <span className='text-foreground/80 font-mono'>
            {formatRatio(row.sell_ratio)}
          </span>
        </span>
        <span>
          {t('Cost ratio')}{' '}
          <span className='text-foreground/80 font-mono'>
            {unconfigured ? '—' : formatRatio(row.cost_ratio)}
          </span>
        </span>
        <span className='inline-flex items-center gap-1'>
          {t('Revenue')}{' '}
          <CloverAmount value={row.revenue} className='text-foreground/80' />
        </span>
        <span className='inline-flex items-center gap-1'>
          {t('Upstream cost')}{' '}
          <CloverAmount value={row.cost} className='text-foreground/80' />
        </span>
        <span>
          {t('Margin')}{' '}
          <span className='text-foreground/80 font-mono'>
            {formatPercent(row.margin)}
          </span>
        </span>
        <span>
          {t('Requests')}{' '}
          <span className='text-foreground/80 font-mono'>{row.requests}</span>
        </span>
      </div>
    </div>
  )
}

export function ProfitPanel(props: { range: CommerceRange }) {
  const { t } = useTranslation()
  const [view, setView] = useState<ProfitView>('channel')

  const query = useCommerceProfit(props.range)
  const data = query.data ?? null
  const loading = query.isLoading
  const error = query.isError

  let rows = data?.by_channel_group ?? []
  if (view === 'channel') rows = data?.by_channel ?? []
  if (view === 'group') rows = data?.by_group ?? []
  const totals = data?.totals
  const missing = data?.pricing_missing ?? []
  const unconfiguredRows = data?.unconfigured?.by_channel ?? []
  const unconfiguredTotals = data?.unconfigured?.totals

  return (
    <section className='bg-card overflow-hidden rounded-xl border shadow-xs'>
      <div className='border-border/60 flex flex-col gap-2 border-b px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4'>
        <div className='flex min-w-0 items-center gap-2'>
          <h3 className='shrink-0 text-sm font-semibold whitespace-nowrap'>
            {t('Profit calculation')}
          </h3>
          <span className='text-muted-foreground truncate text-[11px]'>
            {t('Revenue')} − {t('Listed price')} × {t('Cost ratio')}
          </span>
        </div>
        <div className='flex flex-wrap items-center justify-end gap-1.5'>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              render={
                <button
                  type='button'
                  className='border-border text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs transition-colors'
                />
              }
            >
              <SlidersHorizontal className='size-3.5' />
              {t('Display')}:{' '}
              {t(VIEW_OPTIONS.find((item) => item.value === view)?.label ?? '')}
              <ChevronDown className='size-3.5 opacity-70' />
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-44'>
              {VIEW_OPTIONS.map((item) => (
                <DropdownMenuItem
                  key={item.value}
                  onClick={() => setView(item.value)}
                  className='flex items-center gap-2 text-xs'
                >
                  {t(item.label)}
                  {view === item.value ? (
                    <Check className='ml-auto size-3.5' />
                  ) : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className='space-y-3 p-3 sm:p-4'>
        <div className='grid grid-cols-2 gap-1.5 sm:grid-cols-4 sm:gap-3'>
          <div className='bg-background/60 rounded-lg border px-2 py-1.5 sm:rounded-xl sm:p-3'>
            <StatCard
              title={t('Revenue')}
              value={
                loading ? '—' : <CloverAmount value={totals?.revenue ?? 0} />
              }
              description={`${t('Listed price')} ${formatMoney(totals?.base ?? 0)}`}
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
              value={loading ? '—' : <CloverAmount value={totals?.cost ?? 0} />}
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
              value={
                loading ? '—' : <CloverAmount value={totals?.profit ?? 0} />
              }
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
            {t(
              'Models priced by the default ratio (no configured model ratio):'
            )}{' '}
            <span className='text-foreground/80 font-mono'>
              {missing.join(', ')}
            </span>
          </div>
        ) : null}

        {unconfiguredRows.length > 0 ? (
          <div className='rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2.5'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <span className='inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400'>
                <AlertTriangle className='size-3.5' />
                {t('{{count}} channel(s) without cost ratio', {
                  count: unconfiguredRows.length,
                })}
              </span>
              <Link
                to='/channels'
                className='border-border bg-background hover:text-foreground inline-flex items-center rounded-full border px-3 py-1 text-[11px] transition-colors'
              >
                {t('Configure')}
              </Link>
            </div>
            <div className='text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]'>
              <span>{t('Counted as 0 cost:')}</span>
              <span className='inline-flex items-center gap-1'>
                {t('Revenue')}{' '}
                <CloverAmount
                  value={unconfiguredTotals?.revenue ?? 0}
                  className='text-foreground/80'
                />
              </span>
              <span className='inline-flex items-center gap-1'>
                {t('Profit')}{' '}
                <CloverAmount
                  value={unconfiguredTotals?.profit ?? 0}
                  className='text-foreground/80'
                />
              </span>
            </div>
            <div className='mt-2 flex flex-wrap gap-1.5'>
              {unconfiguredRows.map((row) => (
                <span
                  key={`unconfigured-${row.key}`}
                  className='bg-background/80 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px]'
                >
                  <span className='max-w-40 truncate' title={row.label}>
                    {row.label}
                  </span>
                  <CloverAmount
                    value={row.profit}
                    className='text-foreground/70'
                  />
                </span>
              ))}
            </div>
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
