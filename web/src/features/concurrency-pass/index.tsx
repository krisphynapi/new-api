/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Coins,
  Gauge,
  History,
  Layers,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Ticket,
  Timer,
  Zap,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { SectionPageLayout } from '@/components/layout'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { SubscriptionPurchaseDialog } from '@/features/subscriptions/components/dialogs/subscription-purchase-dialog'
import {
  formatDuration,
  planPriceForMethod,
} from '@/features/subscriptions/lib'
import type { PlanRecord } from '@/features/subscriptions/types'
import { useTopupInfo } from '@/features/wallet/hooks'
import { useSystemConfig } from '@/hooks/use-system-config'
import { getSelf } from '@/lib/api'
import { formatCurrencyUSD, formatTokens } from '@/lib/format'
import { cn } from '@/lib/utils'

import { getConcurrencyPassOverview } from './api'
import type { ConcurrencyPassRecord } from './types'

function formatCountdown(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s'
  const total = Math.floor(seconds)
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (days > 0) return `${days}d ${hours}h ${minutes}m`
  if (hours > 0) return `${hours}h ${minutes}m ${secs}s`
  return `${minutes}m ${secs}s`
}

function formatTime(unix: number) {
  if (!unix) return '—'
  return new Date(unix * 1000).toLocaleString()
}

function StatTile(props: {
  icon: React.ReactNode
  label: string
  value: React.ReactNode
  hint?: string
  tone?: 'emerald' | 'amber' | 'sky' | 'violet' | 'muted'
}) {
  const toneClass = {
    emerald: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    amber: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    sky: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    violet: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
    muted: 'bg-muted text-muted-foreground',
  }[props.tone || 'muted']
  return (
    <div className='bg-card rounded-lg border p-4'>
      <div className='flex items-center gap-2'>
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-md',
            toneClass
          )}
        >
          {props.icon}
        </span>
        <span className='text-muted-foreground text-xs font-medium'>
          {props.label}
        </span>
      </div>
      <div className='mt-3 text-2xl font-bold tracking-tight break-all'>
        {props.value}
      </div>
      {props.hint ? (
        <div className='text-muted-foreground mt-1 text-xs'>{props.hint}</div>
      ) : null}
    </div>
  )
}

function PassStatusBadge({
  pass,
  t,
}: {
  pass: ConcurrencyPassRecord
  t: (key: string) => string
}) {
  if (pass.active) {
    return (
      <Badge className='gap-1 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400'>
        <CheckCircle2 className='size-3' />
        {t('Active')}
      </Badge>
    )
  }
  if (pass.status === 'expired') {
    return (
      <Badge variant='secondary' className='gap-1'>
        <Clock className='size-3' />
        {t('Expired')}
      </Badge>
    )
  }
  return (
    <Badge variant='outline' className='gap-1'>
      {pass.status}
    </Badge>
  )
}

export function ConcurrencyPassPage() {
  const { t } = useTranslation()
  useSystemConfig()
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<PlanRecord | null>(null)
  const [userQuota, setUserQuota] = useState(0)

  const { topupInfo } = useTopupInfo()

  const enableStripe = !!topupInfo?.enable_stripe_topup
  const enableCreem = !!topupInfo?.enable_creem_topup
  const enableWaffoPancake = !!topupInfo?.enable_waffo_pancake_topup
  const enableOnlineTopUp = !!topupInfo?.enable_online_topup
  const epayMethods = useMemo(
    () =>
      (topupInfo?.pay_methods || []).filter(
        (m) => m?.type && m.type !== 'stripe' && m.type !== 'creem'
      ),
    [topupInfo?.pay_methods]
  )

  useEffect(() => {
    const timer = window.setInterval(
      () => setNow(Math.floor(Date.now() / 1000)),
      30000
    )
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    getSelf()
      .then((res) => {
        if (res.success && res.data) {
          setUserQuota(Number((res.data as { quota?: number }).quota || 0))
        }
      })
      .catch(() => undefined)
  }, [])

  const overviewQuery = useQuery({
    queryKey: ['concurrency-pass', 'overview'],
    queryFn: getConcurrencyPassOverview,
    refetchInterval: 10000,
    refetchOnWindowFocus: true,
  })

  const data = overviewQuery.data?.data
  const loading = overviewQuery.isLoading
  let error = ''
  if (overviewQuery.isError) {
    error =
      overviewQuery.error instanceof Error
        ? overviewQuery.error.message
        : t('Failed to load')
  } else if (overviewQuery.data && overviewQuery.data.success === false) {
    error = overviewQuery.data.message || t('Failed to load')
  }

  const refresh = () => {
    void overviewQuery.refetch()
  }

  const handleOpenPurchase = (plan: PlanRecord) => {
    setSelectedPlan(plan)
    setPurchaseOpen(true)
  }

  const activePasses = data?.active_passes ?? []
  const allPasses = data?.passes ?? []
  const groups = data?.groups ?? []
  const pools = useMemo(() => data?.pools ?? [], [data?.pools])
  const poolByGroup = useMemo(
    () => new Map(pools.map((pool) => [pool.group, pool])),
    [pools]
  )
  const selectedPool = selectedPlan?.plan?.concurrency_group
    ? poolByGroup.get(selectedPlan.plan.concurrency_group)
    : undefined
  const usage = data?.usage
  const plans = data?.plans ?? []
  const activeSlots = data?.active_slots ?? 0
  const inUseSlots = data?.in_use_slots ?? 0
  const availableSlots = data?.available_slots ?? 0
  const usagePercent =
    activeSlots > 0 ? Math.min(100, (inUseSlots / activeSlots) * 100) : 0
  const historyPasses = allPasses.filter((p) => !p.active)
  let selectedPoolRemaining: number | undefined
  if (selectedPlan) {
    selectedPoolRemaining = selectedPool?.configured
      ? selectedPool.remaining_slots
      : 0
  }

  const renderUsageMetrics = (
    prompt: number,
    completion: number,
    total: number,
    requests: number
  ) => (
    <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
      {[
        { label: t('Total tokens'), value: formatTokens(total) },
        { label: t('Prompt tokens'), value: formatTokens(prompt) },
        { label: t('Completion tokens'), value: formatTokens(completion) },
        { label: t('Requests'), value: requests.toLocaleString() },
      ].map((item) => (
        <div
          key={item.label}
          className='bg-muted/40 rounded-md border px-3 py-2'
        >
          <div className='text-muted-foreground text-[11px]'>{item.label}</div>
          <div className='mt-0.5 text-sm font-semibold'>{item.value}</div>
        </div>
      ))}
    </div>
  )

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='flex items-center gap-2'>
          <Ticket className='size-5' />
          {t('Concurrency Day Pass')}
        </span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          size='sm'
          onClick={refresh}
          disabled={overviewQuery.isFetching}
        >
          <RefreshCw
            className={cn(
              'me-1.5 size-3.5',
              overviewQuery.isFetching && 'animate-spin'
            )}
          />
          {t('Refresh')}
        </Button>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        <SubscriptionPurchaseDialog
          open={purchaseOpen}
          onOpenChange={setPurchaseOpen}
          plan={selectedPlan}
          enableStripe={enableStripe}
          enableCreem={enableCreem}
          enableWaffoPancake={enableWaffoPancake}
          enableOnlineTopUp={enableOnlineTopUp}
          epayMethods={epayMethods}
          userQuota={userQuota}
          poolRemaining={selectedPoolRemaining}
          poolConfigured={selectedPool?.configured ?? false}
          onPurchaseSuccess={() => {
            void overviewQuery.refetch()
          }}
        />
        <div className='mx-auto flex w-full max-w-5xl flex-col gap-4 pb-6'>
          {error ? (
            <Alert variant='destructive'>
              <AlertTriangle className='size-4' />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          {loading ? (
            <div className='grid gap-3 sm:grid-cols-3'>
              <Skeleton className='h-28 rounded-lg' />
              <Skeleton className='h-28 rounded-lg' />
              <Skeleton className='h-28 rounded-lg' />
            </div>
          ) : (
            <>
              {/* Hero: live concurrency */}
              <section className='bg-card overflow-hidden rounded-lg border'>
                <div className='p-4 sm:p-5'>
                  <div className='flex flex-wrap items-start justify-between gap-3'>
                    <div className='flex min-w-0 items-center gap-2.5'>
                      <span className='flex size-9 shrink-0 items-center justify-center rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400'>
                        <Gauge className='size-4' />
                      </span>
                      <div>
                        <div className='text-sm font-semibold'>
                          {t('Live concurrency')}
                        </div>
                        <div className='text-muted-foreground mt-0.5 text-xs'>
                          {t(
                            'Concurrency is counted per account, shared by all API keys.'
                          )}
                        </div>
                      </div>
                    </div>
                    <Badge variant='outline' className='gap-1'>
                      <Activity className='size-3' />
                      {t('Updates every 10s')}
                    </Badge>
                  </div>

                  {activeSlots > 0 ? (
                    <>
                      <div className='mt-5 grid gap-3 sm:grid-cols-3'>
                        <StatTile
                          icon={<Layers className='size-4' />}
                          label={t('Total concurrency')}
                          value={activeSlots}
                          hint={t('Active day-pass slots')}
                          tone='violet'
                        />
                        <StatTile
                          icon={<Zap className='size-4' />}
                          label={t('In use')}
                          value={inUseSlots < 0 ? '—' : inUseSlots}
                          hint={t('In-flight requests right now')}
                          tone='amber'
                        />
                        <StatTile
                          icon={<CheckCircle2 className='size-4' />}
                          label={t('Available')}
                          value={availableSlots}
                          hint={t('Slots free to start a request')}
                          tone='emerald'
                        />
                      </div>
                      <div className='mt-4 space-y-1.5'>
                        <div className='text-muted-foreground flex items-center justify-between text-xs'>
                          <span>{t('Concurrency usage')}</span>
                          <span>
                            {inUseSlots < 0
                              ? '—'
                              : `${inUseSlots} / ${activeSlots}`}
                          </span>
                        </div>
                        <Progress value={usagePercent} className='h-2' />
                      </div>
                    </>
                  ) : (
                    <div className='mt-4 rounded-lg border border-dashed p-4 text-center'>
                      <div className='text-sm font-medium'>
                        {t('No active day pass')}
                      </div>
                      <div className='text-muted-foreground mt-1 text-xs'>
                        {t(
                          'Buy a day pass below to unlock the dedicated group with unlimited tokens for the pass duration.'
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* Active passes */}
              {activePasses.length > 0 && (
                <section className='bg-card rounded-lg border'>
                  <div className='flex items-center gap-2 border-b p-4'>
                    <Sparkles className='size-4 text-emerald-600 dark:text-emerald-400' />
                    <h2 className='text-sm font-semibold'>
                      {t('Active passes')}
                    </h2>
                    <Badge variant='secondary' className='ms-auto'>
                      {activePasses.length}
                    </Badge>
                  </div>
                  <div className='divide-y'>
                    {activePasses.map((pass) => {
                      const remaining = Math.max(0, pass.end_time - now)
                      const total = Math.max(1, pass.end_time - pass.start_time)
                      const remainPct = Math.min(100, (remaining / total) * 100)
                      return (
                        <div key={pass.id} className='space-y-3 p-4'>
                          <div className='flex flex-wrap items-center justify-between gap-2'>
                            <div className='flex min-w-0 flex-wrap items-center gap-2'>
                              <span className='truncate font-medium'>
                                {pass.plan_title}
                              </span>
                              <GroupBadge group={pass.group} />
                              <Badge variant='secondary'>
                                {pass.slots} {t('slots')}
                              </Badge>
                            </div>
                            <PassStatusBadge pass={pass} t={t} />
                          </div>
                          <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs'>
                            <span className='flex items-center gap-1'>
                              <CalendarClock className='size-3.5' />
                              {formatTime(pass.start_time)} →{' '}
                              {formatTime(pass.end_time)}
                            </span>
                            <span className='flex items-center gap-1 text-emerald-600 dark:text-emerald-400'>
                              <Timer className='size-3.5' />
                              {t('Remaining')}: {formatCountdown(remaining)}
                            </span>
                          </div>
                          <Progress value={remainPct} className='h-1.5' />
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

              {/* Per-group usage */}
              {groups.length > 0 && (
                <section className='space-y-3'>
                  <div className='flex items-center gap-2'>
                    <Coins className='text-muted-foreground size-4' />
                    <h2 className='text-sm font-semibold'>
                      {t('Usage by group')}
                    </h2>
                  </div>
                  {groups.map((group) => (
                    <div
                      key={group.group}
                      className='bg-card space-y-4 rounded-lg border p-4'
                    >
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <GroupBadge group={group.group} />
                          <span className='text-muted-foreground text-xs'>
                            {group.desc && group.desc !== group.group
                              ? group.desc
                              : group.group}
                          </span>
                        </div>
                        <div className='text-muted-foreground flex items-center gap-1 text-xs'>
                          <Timer className='size-3.5' />
                          {t('Expires')}: {formatTime(group.expires_at)}
                        </div>
                      </div>
                      <div className='grid grid-cols-3 gap-2'>
                        <div className='bg-muted/40 rounded-md border px-3 py-2'>
                          <div className='text-muted-foreground text-[11px]'>
                            {t('Slots')}
                          </div>
                          <div className='mt-0.5 text-lg font-semibold'>
                            {group.slots}
                          </div>
                        </div>
                        <div className='bg-muted/40 rounded-md border px-3 py-2'>
                          <div className='text-muted-foreground text-[11px]'>
                            {t('In use')}
                          </div>
                          <div className='mt-0.5 text-lg font-semibold'>
                            {group.in_use < 0 ? '—' : group.in_use}
                          </div>
                        </div>
                        <div className='bg-muted/40 rounded-md border px-3 py-2'>
                          <div className='text-muted-foreground text-[11px]'>
                            {t('Available')}
                          </div>
                          <div className='mt-0.5 text-lg font-semibold'>
                            {group.available}
                          </div>
                        </div>
                      </div>
                      {group.pool_size > 0 && (
                        <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs'>
                          <span className='flex items-center gap-1'>
                            <Layers className='size-3.5' />
                            {t('Pool total')}: {group.pool_size}
                          </span>
                          <span className='flex items-center gap-1'>
                            <CheckCircle2 className='size-3.5' />
                            {t('Remaining to sell')}: {group.pool_remaining}
                          </span>
                        </div>
                      )}
                      {renderUsageMetrics(
                        group.usage?.prompt_tokens ?? 0,
                        group.usage?.completion_tokens ?? 0,
                        group.usage?.total_tokens ?? 0,
                        group.usage?.requests ?? 0
                      )}
                      {(group.usage?.models?.length ?? 0) > 0 && (
                        <div className='overflow-hidden rounded-md border'>
                          <div className='bg-muted/40 text-muted-foreground grid grid-cols-[minmax(0,1fr)_80px_80px_70px] gap-2 px-3 py-2 text-[11px] font-medium'>
                            <span>{t('Model')}</span>
                            <span className='text-right'>{t('Tokens')}</span>
                            <span className='text-right'>{t('Prompt')}</span>
                            <span className='text-right'>{t('Requests')}</span>
                          </div>
                          <div className='divide-y'>
                            {group.usage.models.slice(0, 12).map((model) => (
                              <div
                                key={model.model_name}
                                className='grid grid-cols-[minmax(0,1fr)_80px_80px_70px] gap-2 px-3 py-2 text-xs'
                              >
                                <span className='truncate font-medium'>
                                  {model.model_name}
                                </span>
                                <span className='text-right'>
                                  {formatTokens(model.total_tokens)}
                                </span>
                                <span className='text-right'>
                                  {formatTokens(model.prompt_tokens)}
                                </span>
                                <span className='text-right'>
                                  {model.requests.toLocaleString()}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className='text-muted-foreground flex items-center gap-1 text-[11px]'>
                        <History className='size-3' />
                        {t('Stats since')}:{' '}
                        {formatTime(group.usage?.since ?? 0)}
                      </div>
                    </div>
                  ))}
                </section>
              )}

              {/* Aggregate usage */}
              {usage && (usage.total_tokens > 0 || usage.requests > 0) && (
                <section className='bg-card rounded-lg border p-4'>
                  <div className='mb-3 flex items-center gap-2'>
                    <Activity className='text-muted-foreground size-4' />
                    <h2 className='text-sm font-semibold'>
                      {t('Day-pass usage summary')}
                    </h2>
                  </div>
                  {renderUsageMetrics(
                    usage.prompt_tokens,
                    usage.completion_tokens,
                    usage.total_tokens,
                    usage.requests
                  )}
                </section>
              )}

              {/* Plans */}
              <section className='space-y-3'>
                <div className='flex items-center gap-2'>
                  <ShoppingBag className='text-muted-foreground size-4' />
                  <h2 className='text-sm font-semibold'>
                    {t('Buy a concurrency day pass')}
                  </h2>
                </div>
                {plans.length === 0 ? (
                  <div className='bg-card text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm'>
                    {t('No day-pass plans are available right now.')}
                  </div>
                ) : (
                  <div className='grid gap-3 md:grid-cols-2'>
                    {plans.map((p) => {
                      const unitSlots = Math.max(
                        1,
                        Number(p.concurrency_per_unit || 1)
                      )
                      const maxQty = Math.max(
                        1,
                        Number(p.max_quantity_per_order || 1)
                      )
                      const basePrice =
                        Number(p.price_amount || 0) > 0
                          ? planPriceForMethod(
                              p,
                              epayMethods[0]?.type || 'balance'
                            )
                          : 0
                      const pool = poolByGroup.get(p.concurrency_group || '')
                      const poolConfigured = !!pool?.configured
                      const poolRemaining = pool?.remaining_slots ?? 0
                      const canBuy =
                        poolConfigured && poolRemaining >= unitSlots
                      return (
                        <div
                          key={p.id}
                          className='bg-card flex flex-col gap-3 rounded-lg border p-4'
                        >
                          <div className='flex items-start justify-between gap-3'>
                            <div className='min-w-0'>
                              <div className='truncate font-semibold'>
                                {p.title}
                              </div>
                              {p.subtitle ? (
                                <div className='text-muted-foreground mt-0.5 text-xs'>
                                  {p.subtitle}
                                </div>
                              ) : null}
                            </div>
                            <Badge variant='outline' className='shrink-0'>
                              {p.concurrency_group}
                            </Badge>
                          </div>
                          <div className='flex flex-wrap items-baseline gap-1.5'>
                            <span className='text-2xl font-bold'>
                              {formatCurrencyUSD(basePrice)}
                            </span>
                            <span className='text-muted-foreground text-xs'>
                              / {t('unit')}
                            </span>
                          </div>
                          <div className='text-muted-foreground grid gap-1.5 text-xs'>
                            <div className='flex items-center gap-1.5'>
                              <Gauge className='size-3.5' />
                              {unitSlots} {t('concurrent slots per unit')}
                            </div>
                            <div className='flex items-center gap-1.5'>
                              <CalendarClock className='size-3.5' />
                              {formatDuration(p, t)}
                            </div>
                            <div className='flex items-center gap-1.5'>
                              <Layers className='size-3.5' />
                              {t('Max {{max}} units per order', {
                                max: maxQty,
                              })}
                            </div>
                            <div className='flex items-center gap-1.5'>
                              <CheckCircle2 className='size-3.5' />
                              {poolConfigured
                                ? `${t('Pool remaining')}: ${poolRemaining} / ${pool?.pool_size ?? 0}`
                                : t('Not configured')}
                            </div>
                          </div>
                          <Button
                            className='mt-auto w-full'
                            disabled={!canBuy}
                            onClick={() => handleOpenPurchase({ plan: p })}
                          >
                            <ShoppingBag className='me-1.5 size-4' />
                            {canBuy ? t('Buy now') : t('Sold out')}
                          </Button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>

              {/* History */}
              {historyPasses.length > 0 && (
                <section className='bg-card rounded-lg border'>
                  <div className='flex items-center gap-2 border-b p-4'>
                    <History className='text-muted-foreground size-4' />
                    <h2 className='text-sm font-semibold'>
                      {t('Pass history')}
                    </h2>
                    <Badge variant='secondary' className='ms-auto'>
                      {historyPasses.length}
                    </Badge>
                  </div>
                  <div className='divide-y'>
                    {historyPasses.slice(0, 20).map((pass) => (
                      <div
                        key={pass.id}
                        className='flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm'
                      >
                        <div className='flex min-w-0 flex-wrap items-center gap-2'>
                          <span className='truncate font-medium'>
                            {pass.plan_title}
                          </span>
                          <GroupBadge group={pass.group} />
                          <Badge variant='secondary'>
                            {pass.slots} {t('slots')}
                          </Badge>
                        </div>
                        <div className='text-muted-foreground flex items-center gap-3 text-xs'>
                          <span>
                            {formatTime(pass.start_time)} →{' '}
                            {formatTime(pass.end_time)}
                          </span>
                          <PassStatusBadge pass={pass} t={t} />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
