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

import { CollapsibleCard } from '@/components/collapsible-card'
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
import { ConcurrencyPassPoolsPanel } from '@/features/concurrency-pass/admin-pools-panel'
import { ForbiddenError } from '@/features/errors/forbidden'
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
import { hasPermission } from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { useCommerceStats } from './api'
import { BalanceSummaryCards } from './components/balance-summary-cards'
import { OrdersTab } from './components/orders-tab'
import { ReceiptLedger } from './components/receipt-ledger'
import { RefundRequestsTab } from './components/refund-requests-tab'
import {
  getCalendarPeriodRange,
  type CommerceRange,
} from './lib/calendar-period'
import { formatCny } from './lib/receipt'

function toUnixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000)
}

/** 默认区间：本月自然月，与收入卡此前的默认一致。 */
function defaultRange(): CommerceRange {
  const { start, end } = getCalendarPeriodRange('month')
  return { start: toUnixSeconds(start), end: toUnixSeconds(end) }
}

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
                    {row.countOnly ? `${row.value}` : formatCny(row.value)}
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
      <ConcurrencyPassPoolsPanel />
      <SubscriptionsTable />
      <SubscriptionsDialogs />
    </div>
  )
}

type CommerceTab = 'orders' | 'refunds' | 'plans' | 'redemptions'

export function Commerce() {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadOrders = hasPermission(
    currentUser,
    'billing_order',
    'order_read'
  )
  const canReadRecharges = hasPermission(
    currentUser,
    'billing_recharge',
    'recharge_read'
  )
  const canReadOrdersTab = canReadOrders || canReadRecharges
  const canReadRefunds = hasPermission(
    currentUser,
    'billing_refund',
    'refund_read'
  )
  const canReadPlans = hasPermission(currentUser, 'billing_plan', 'plan_read')
  const canReadRedemptions = hasPermission(currentUser, 'redemption', 'read')
  const allowedTabs: CommerceTab[] = []
  if (canReadOrdersTab) allowedTabs.push('orders')
  if (canReadRefunds) allowedTabs.push('refunds')
  if (canReadPlans) allowedTabs.push('plans')
  if (canReadRedemptions) allowedTabs.push('redemptions')
  const [range, setRange] = useState<CommerceRange>(defaultRange)
  const statsQuery = useCommerceStats(range, canReadOrders)
  const data = statsQuery.data
  const [tab, setTab] = useState<CommerceTab>(allowedTabs[0] ?? 'orders')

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

  if (allowedTabs.length === 0) {
    return <ForbiddenError />
  }
  const activeTab = allowedTabs.includes(tab) ? tab : allowedTabs[0]

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('Commerce & Payments')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='flex flex-col gap-3 sm:gap-4'>
          {canReadOrders && (
            <>
              <BalanceSummaryCards />
              <ReceiptLedger />
              <CollapsibleCard title={t('Order statistics')}>
                <div className='space-y-3'>
                  <CommerceRangeBar range={range} onChange={setRange} />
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
                </div>
              </CollapsibleCard>
            </>
          )}
          <Tabs
            value={activeTab}
            onValueChange={(value) => setTab(value as CommerceTab)}
            className='gap-3'
          >
            <TabsList className='max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto'>
              {canReadOrdersTab && (
                <TabsTrigger value='orders' className='gap-1.5 px-3'>
                  <ReceiptText className='size-4' />
                  {t('Order stream')}
                </TabsTrigger>
              )}
              {canReadRefunds && (
                <TabsTrigger value='refunds' className='gap-1.5 px-3'>
                  <Wallet className='size-4' />
                  {t('Refund requests')}
                </TabsTrigger>
              )}
              {canReadPlans && (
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
              )}
              {canReadRedemptions && (
                <TabsTrigger value='redemptions' className='gap-1.5 px-3'>
                  <TicketPercent className='size-4' />
                  {t('Redemption codes')}
                </TabsTrigger>
              )}
            </TabsList>

            {canReadOrdersTab && (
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

            {canReadRefunds && (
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

            {canReadPlans && (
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
            )}

            {canReadRedemptions && (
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
            )}
          </Tabs>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
