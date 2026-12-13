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
import { CalendarRange, ReceiptText, TicketPercent, Wallet } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TitledCard } from '@/components/ui/titled-card'
import { RedemptionsDialogs } from '@/features/redemption-codes/components/redemptions-dialogs'
import { RedemptionsPrimaryButtons } from '@/features/redemption-codes/components/redemptions-primary-buttons'
import { RedemptionsProvider } from '@/features/redemption-codes/components/redemptions-provider'
import { RedemptionsTable } from '@/features/redemption-codes/components/redemptions-table'
import { SubscriptionsDialogs } from '@/features/subscriptions/components/subscriptions-dialogs'
import { SubscriptionsPrimaryButtons } from '@/features/subscriptions/components/subscriptions-primary-buttons'
import {
  SubscriptionsProvider,
  useSubscriptions,
} from '@/features/subscriptions/components/subscriptions-provider'
import { SubscriptionsTable } from '@/features/subscriptions/components/subscriptions-table'
import { CompactDateTimeRangePicker } from '@/features/usage-logs/components/compact-date-time-range-picker'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { useCommerceStats } from './api'
import { CommerceStatsPanel } from './components/commerce-stats-panel'
import { OrdersTab } from './components/orders-tab'
import { ProfitPanel } from './components/profit-panel'
import { RefundRequestsTab } from './components/refund-requests-tab'
import {
  getCalendarPeriodRange,
  type CommerceRange,
} from './lib/calendar-period'

function formatMoney(value: number): string {
  return `¥${value.toFixed(2)}`
}

function toUnixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000)
}

/** 默认区间：本月自然月，与收入卡此前的默认一致。 */
function defaultRange(): CommerceRange {
  const { start, end } = getCalendarPeriodRange('month')
  return { start: toUnixSeconds(start), end: toUnixSeconds(end) }
}

/**
 * 页面级时间范围：整页只有一个时间选择器，收入、收入构成与利润核算共用，
 * 切换后三块同时刷新，避免各卡片各自计时导致对不上账。
 */
function CommerceRangeBar(props: {
  range: CommerceRange
  onChange: (range: CommerceRange) => void
}) {
  const { t } = useTranslation()
  return (
    <Card className='flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4'>
      <div className='flex min-w-0 items-center gap-2'>
        <CalendarRange className='text-muted-foreground size-4 shrink-0' />
        <span className='shrink-0 text-sm font-semibold'>
          {t('Time range')}
        </span>
        <span className='text-muted-foreground hidden truncate text-[11px] sm:block'>
          {t('Applies to revenue, composition and profit.')}
        </span>
      </div>
      <CompactDateTimeRangePicker
        start={new Date(props.range.start * 1000)}
        end={new Date(props.range.end * 1000)}
        onChange={(next) => {
          if (!next.start || !next.end) return
          const start = Math.min(next.start.getTime(), next.end.getTime())
          const end = Math.max(next.start.getTime(), next.end.getTime())
          props.onChange({
            start: Math.floor(start / 1000),
            end: Math.floor(end / 1000),
          })
        }}
        className='w-full sm:w-[340px]'
      />
    </Card>
  )
}

type CompositionRow = {
  label: string
  value: number
  hint?: string
  countOnly?: boolean
}

type CompositionDim =
  | 'type'
  | 'provider'
  | 'plan'
  | 'activeSub'
  | 'topupProvider'
  | 'redemption'

/**
 * 收入构成卡：单卡用下拉切换维度（业务类型 / 支付渠道 / 商品套餐 / 兑换码），
 * 一次只显示一个维度的构成条，极大节省纵向空间，直接回答「钱从哪来」。
 */
function CompositionCard(props: {
  rowsByDim: Record<CompositionDim, CompositionRow[]>
}) {
  const { t } = useTranslation()
  const [dim, setDim] = useState<CompositionDim>('type')

  const dimOptions: { value: CompositionDim; label: string }[] = [
    { value: 'type', label: t('Revenue by business type') },
    { value: 'provider', label: t('Revenue by payment provider') },
    { value: 'plan', label: t('Revenue by plan') },
    { value: 'activeSub', label: t('Active subscriptions') },
    { value: 'topupProvider', label: t('Top-ups by payment method') },
    { value: 'redemption', label: t('Redemption usage') },
  ]

  const rows = props.rowsByDim[dim] ?? []
  const total = rows.reduce((sum, row) => sum + row.value, 0)

  return (
    <Card className='gap-2 px-4 py-3'>
      <div className='flex items-center justify-between gap-3'>
        <div className='text-sm font-semibold'>{t('Revenue composition')}</div>
        <Select
          items={dimOptions.map((o) => ({ value: o.value, label: o.label }))}
          value={dim}
          onValueChange={(value) => setDim(value as CompositionDim)}
        >
          <SelectTrigger size='sm' className='h-7 w-[150px] text-xs'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {dimOptions.map((o) => (
                <SelectItem key={o.value} value={o.value} className='text-xs'>
                  {o.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      {rows.length === 0 ? (
        <div className='text-muted-foreground flex h-16 items-center justify-center text-xs'>
          {t('No data')}
        </div>
      ) : (
        <div className='flex flex-col gap-1.5'>
          {rows.map((row) => {
            const pct = total > 0 ? (row.value / total) * 100 : 0
            return (
              <div key={row.label} className='flex flex-col gap-0.5'>
                <div className='flex items-baseline justify-between gap-2 text-[11px]'>
                  <span className='truncate'>{row.label}</span>
                  <span className='text-muted-foreground shrink-0 tabular-nums'>
                    {row.countOnly ? `${row.value}` : formatMoney(row.value)}
                    {row.hint ? ` · ${row.hint}` : ''}
                  </span>
                </div>
                <div className='bg-muted h-1.5 overflow-hidden rounded-full'>
                  <div
                    className={cn('bg-primary/70 h-full rounded-full')}
                    style={{ width: `${Math.max(pct, 1)}%` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

function PlansSection() {
  const { t } = useTranslation()
  const { complianceConfirmed } = useSubscriptions()

  return (
    <div className='flex flex-col gap-3'>
      {!complianceConfirmed ? (
        <div className='text-muted-foreground rounded-md border border-dashed px-3 py-2 text-xs'>
          {t(
            'Subscription plan creation and changes are locked until the administrator confirms compliance terms in Payment Gateway settings.'
          )}
        </div>
      ) : null}
      <SubscriptionsTable />
      <SubscriptionsDialogs />
    </div>
  )
}

type CommerceTab = 'orders' | 'refunds' | 'plans' | 'redemptions'

/**
 * 商品与支付（融合页）
 *
 * 组织逻辑「钱从哪来 → 卖什么 → 逐笔交易」：
 *   ⓪ 时间范围：页面顶部唯一的区间选择器，收入、收入构成与利润核算共用
 *   ① 收入卡（复用 CommerceStatsPanel）：总收入 + 订阅/充值两格明细
 *   ② 收入构成：单卡 + 下拉维度切换（业务类型 / 支付渠道 / 套餐 / 兑换码），极省空间
 *   ③ 交易工作台：订单 / 套餐 / 兑换码 三个**平级**分区用顶部标签切换，
 *      每块都是带图标徽章的独立卡片、操作按钮常驻头部——不再折叠到页面底部。
 */
export function Commerce() {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const isRoot = (currentUser?.role ?? 0) >= ROLE.SUPER_ADMIN
  const [range, setRange] = useState<CommerceRange>(defaultRange)
  const statsQuery = useCommerceStats(range)
  const data = statsQuery.data
  const [tab, setTab] = useState<CommerceTab>('orders')

  const businessTypeLabel = (type: string): string => {
    if (type === 'topup') return t('Top-up records')
    if (type === 'subscription') return t('Subscription orders')
    return type
  }

  const typeRows: CompositionRow[] = (data?.by_type ?? []).map((row) => ({
    label: businessTypeLabel(row.type),
    value: row.success_amount,
    hint: `${row.success_orders}`,
  }))

  const providerRows: CompositionRow[] = (data?.by_provider ?? [])
    .map((row) => ({
      label: row.provider || t('Unknown'),
      value: row.success_amount,
      hint: `${row.success_count}`,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8)

  const planRows: CompositionRow[] = (data?.by_plan ?? [])
    .map((row) => ({
      label: row.title || `#${row.plan_id}`,
      value: row.success_amount,
      hint: `${row.count}`,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8)

  const activeSubRows: CompositionRow[] = (data?.subscription.by_plan ?? [])
    .map((row) => ({
      label: row.title || `#${row.plan_id}`,
      value: row.count,
      countOnly: true,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8)

  const topupProviderRows: CompositionRow[] = (data?.topup.by_provider ?? [])
    .map((row) => ({
      label: row.provider || t('Unknown'),
      value: row.success_amount,
      hint: `${row.count}`,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8)

  const redemptionRows: CompositionRow[] = data
    ? [
        {
          label: t('Redemption codes'),
          value: data.redemption.redeemed_quota / 500000,
          hint: `${data.redemption.used}/${data.redemption.total}`,
        },
      ]
    : []

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('Commerce & Payments')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='flex flex-col gap-3 sm:gap-4'>
          <CommerceRangeBar range={range} onChange={setRange} />

          <CommerceStatsPanel range={range} />

          <ProfitPanel range={range} />

          <CompositionCard
            rowsByDim={{
              type: typeRows,
              provider: providerRows,
              plan: planRows,
              activeSub: activeSubRows,
              topupProvider: topupProviderRows,
              redemption: redemptionRows,
            }}
          />

          <Tabs
            value={tab}
            onValueChange={(value) => setTab(value as CommerceTab)}
            className='gap-3'
          >
            <TabsList className='max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto'>
              {isRoot && (
                <TabsTrigger value='orders' className='gap-1.5 px-3'>
                  <ReceiptText className='size-4' />
                  {t('Order stream')}
                </TabsTrigger>
              )}
              {isRoot && (
                <TabsTrigger value='refunds' className='gap-1.5 px-3'>
                  <Wallet className='size-4' />
                  {t('Refund requests')}
                </TabsTrigger>
              )}
              <TabsTrigger value='plans' className='gap-1.5 px-3'>
                <Wallet className='size-4' />
                {t('Subscription plans')}
                {data ? (
                  <Badge
                    variant='secondary'
                    className='ml-0.5 px-1.5 py-0 text-[10px]'
                  >
                    {data.by_plan?.length ?? 0}
                  </Badge>
                ) : null}
              </TabsTrigger>
              <TabsTrigger value='redemptions' className='gap-1.5 px-3'>
                <TicketPercent className='size-4' />
                {t('Redemption codes')}
              </TabsTrigger>
            </TabsList>

            {isRoot && (
              <TabsContent value='orders'>
                <TitledCard
                  title={t('Order stream')}
                  description={t(
                    'Subscription and top-up orders in one stream, newest first.'
                  )}
                  icon={<ReceiptText className='h-4 w-4' />}
                  iconTone='chart-1'
                  disableHoverEffect
                >
                  <OrdersTab />
                </TitledCard>
              </TabsContent>
            )}

            {isRoot && (
              <TabsContent value='refunds'>
                <TitledCard
                  title={t('Refund requests')}
                  description={t(
                    'Review refund applications. No automatic payment is performed.'
                  )}
                  icon={<Wallet className='h-4 w-4' />}
                  iconTone='chart-4'
                  disableHoverEffect
                >
                  <RefundRequestsTab />
                </TitledCard>
              </TabsContent>
            )}

            <TabsContent value='plans'>
              <SubscriptionsProvider>
                <TitledCard
                  title={t('Subscription plans')}
                  description={t(
                    'Manage the product plans offered on this site.'
                  )}
                  icon={<Wallet className='h-4 w-4' />}
                  iconTone='chart-2'
                  action={<SubscriptionsPrimaryButtons />}
                  disableHoverEffect
                >
                  <PlansSection />
                </TitledCard>
              </SubscriptionsProvider>
            </TabsContent>

            <TabsContent value='redemptions'>
              <RedemptionsProvider>
                <TitledCard
                  title={t('Redemption codes')}
                  description={t('Issue and manage redemption codes.')}
                  icon={<TicketPercent className='h-4 w-4' />}
                  iconTone='chart-3'
                  action={<RedemptionsPrimaryButtons />}
                  disableHoverEffect
                >
                  <RedemptionsTable />
                  <RedemptionsDialogs />
                </TitledCard>
              </RedemptionsProvider>
            </TabsContent>
          </Tabs>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
