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
import { Banknote } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  StatCard,
  type StatCardDetail,
} from '@/features/dashboard/components/ui/stat-card'
import { cn } from '@/lib/utils'

import { useCommerceStats } from '../api'
import type { CommerceRange } from '../lib/calendar-period'
import { formatCny } from '../lib/receipt'
import { ReceiptLedger } from './receipt-ledger'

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

/**
 * spec 293 / spec 348：收入卡。
 *
 * 时间范围由「商品与支付」页面顶部唯一的时间选择器下发，本卡只呈现结果，
 * 不再自带「今日 / 本周 / 本月」切换，避免同页多个互不同步的时间维度。
 *
 * 指标收敛为一张收入卡：总收入为主数字，订阅营收与充值营收并列为两格明细；
 * 待支付与兑换码使用率已移除（前者是过程态，后者与收入无关）。
 */
export function CommerceStatsPanel(props: { range: CommerceRange }) {
  const { t } = useTranslation()
  const query = useCommerceStats(props.range)
  const data = query.data ?? null
  const loading = query.isLoading
  const error = query.isError

  const subscriptionAmount = data?.overview.success_amount ?? 0
  const topupAmount = data?.topup.overview.success_amount ?? 0
  const totalAmount = subscriptionAmount + topupAmount
  const paidOrders =
    (data?.overview.success_orders ?? 0) +
    (data?.topup.overview.success_orders ?? 0)

  const details: StatCardDetail[] = [
    {
      label: t('Subscription revenue'),
      value: loading ? '—' : formatCny(subscriptionAmount),
    },
    {
      label: t('Top-up revenue'),
      value: loading ? '—' : formatCny(topupAmount),
    },
  ]

  return (
    <PanelCard title={t('Revenue')}>
      <div className='p-2.5 sm:p-3'>
        <div className='bg-background/60 rounded-lg border p-2.5 sm:max-w-md sm:rounded-xl sm:p-3'>
          <StatCard
            title={t('Total revenue')}
            value={loading ? '—' : formatCny(totalAmount)}
            description={t('{{count}} paid orders', { count: paidOrders })}
            icon={Banknote}
            tone='accent-1'
            details={details}
            showVisualizationOnMobile
            loading={loading}
            error={error}
          />
        </div>
      </div>
      {data?.receipts && (
        <ReceiptLedger summary={data.receipts} range={props.range} />
      )}
    </PanelCard>
  )
}
