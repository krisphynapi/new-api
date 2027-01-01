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
  ChevronDown,
  Crown,
  RefreshCw,
  Sparkles,
  Check,
  Wallet,
  CreditCard,
} from 'lucide-react'
import { useState, useEffect, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  StatusBadge,
  dotColorMap,
  textColorMap,
} from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  getPublicPlans,
  getSelfSubscriptionFull,
  updateBillingPreference,
} from '@/features/subscriptions/api'
import { SubscriptionPurchaseDialog } from '@/features/subscriptions/components/dialogs/subscription-purchase-dialog'
import { HoldButton } from '@/features/subscriptions/components/hold-button/hold-button'
import { PriorityPassBadge } from '@/features/subscriptions/components/priority-pass-badge'
import {
  formatDuration,
  formatResetPeriod,
  planLowestPrice,
  planPriceForMethod,
} from '@/features/subscriptions/lib'
import type {
  PlanRecord,
  UserSubscriptionRecord,
} from '@/features/subscriptions/types'
import { useSystemConfig } from '@/hooks/use-system-config'
import { formatQuota, formatTokens } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { DEFAULT_CURRENCY_CONFIG } from '@/stores/system-config-store'

import type { PaymentMethod, TopupInfo } from '../types'

interface SubscriptionPlansCardProps {
  topupInfo: TopupInfo | null
  onAvailabilityChange?: (available: boolean) => void
  userQuota?: number
  onPurchaseSuccess?: () => void | Promise<void>
}

function getEpayMethods(payMethods: PaymentMethod[] = []): PaymentMethod[] {
  return payMethods.filter(
    (m) => m?.type && m.type !== 'stripe' && m.type !== 'creem'
  )
}

function getBillingPreferenceLabel(
  preference: string,
  t: (key: string) => string
): string {
  switch (preference) {
    case 'subscription_first':
      return t('Subscription First')
    case 'wallet_first':
      return t('Wallet First')
    case 'subscription_only':
      return t('Subscription Only')
    case 'wallet_only':
      return t('Wallet Only')
    default:
      return preference
  }
}

export function SubscriptionPlansCard({
  topupInfo,
  onAvailabilityChange,
  userQuota,
  onPurchaseSuccess,
}: SubscriptionPlansCardProps) {
  const { t } = useTranslation()

  const [plans, setPlans] = useState<PlanRecord[]>([])
  const [activeSubscriptions, setActiveSubscriptions] = useState<
    UserSubscriptionRecord[]
  >([])
  const [allSubscriptions, setAllSubscriptions] = useState<
    UserSubscriptionRecord[]
  >([])
  const [billingPreference, setBillingPreference] =
    useState('subscription_first')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<PlanRecord | null>(null)
  // 滑动解锁后展开支付方式的套餐 id（spec 255）
  const [payingPlanId, setPayingPlanId] = useState<number | null>(null)
  // 从卡片上直接点某个支付方式时，弹窗只呈现该方式（spec 260）
  const [initialPayMethod, setInitialPayMethod] = useState<string>('')

  const { currency } = useSystemConfig()
  const quotaPerUnit =
    currency?.quotaPerUnit && currency.quotaPerUnit > 0
      ? currency.quotaPerUnit
      : DEFAULT_CURRENCY_CONFIG.quotaPerUnit

  const enableStripe = !!topupInfo?.enable_stripe_topup
  const enableCreem = !!topupInfo?.enable_creem_topup
  const enableWaffoPancake = !!topupInfo?.enable_waffo_pancake_topup
  const enableOnlineTopUp = !!topupInfo?.enable_online_topup
  const epayMethods = useMemo(
    () => getEpayMethods(topupInfo?.pay_methods),
    [topupInfo?.pay_methods]
  )

  const fetchPlans = useCallback(async () => {
    try {
      const res = requireServerSuccess(await getPublicPlans())
      if (res.success) {
        setPlans(
          (res.data || []).filter(
            (item) => item.plan?.plan_type !== 'concurrency_day_pass'
          )
        )
      }
    } catch (error) {
      handleServerError(error)
      setPlans([])
    }
  }, [])

  const fetchSelfSubscription = useCallback(async () => {
    try {
      const res = requireServerSuccess(await getSelfSubscriptionFull())
      if (res.success && res.data) {
        setBillingPreference(
          res.data.billing_preference || 'subscription_first'
        )
        const isRegularSubscription = (item: UserSubscriptionRecord) =>
          item.plan_type !== 'concurrency_day_pass'
        setActiveSubscriptions(
          (res.data.subscriptions || []).filter(isRegularSubscription)
        )
        setAllSubscriptions(
          (res.data.all_subscriptions || []).filter(isRegularSubscription)
        )
      }
    } catch (error) {
      handleServerError(error)
    }
  }, [])

  useEffect(() => {
    const init = async () => {
      setLoading(true)
      await Promise.all([fetchPlans(), fetchSelfSubscription()])
      setLoading(false)
    }
    init()
  }, [fetchPlans, fetchSelfSubscription])

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await fetchSelfSubscription()
    } finally {
      setRefreshing(false)
    }
  }

  const handlePreferenceChange = async (pref: string) => {
    const previous = billingPreference
    setBillingPreference(pref)
    try {
      const res = await updateBillingPreference(pref)
      if (res.success) {
        toast.success(t('Updated successfully'))
        const normalized = res.data?.billing_preference || pref
        setBillingPreference(normalized)
      } else {
        handleServerError(res, t('Update failed'))
        setBillingPreference(previous)
      }
    } catch (error) {
      handleServerError(error, t('Request failed'))
      setBillingPreference(previous)
    }
  }

  const hasActive = activeSubscriptions.length > 0
  const hasAny = allSubscriptions.length > 0
  const isAvailable = loading || plans.length > 0 || hasAny
  const disablePref = !hasActive
  const isSubPref =
    billingPreference === 'subscription_first' ||
    billingPreference === 'subscription_only'

  const planPurchaseCountMap = useMemo(() => {
    const map = new Map<number, number>()
    for (const sub of allSubscriptions) {
      const planId = sub?.subscription?.plan_id
      if (!planId) continue
      map.set(planId, (map.get(planId) || 0) + 1)
    }
    return map
  }, [allSubscriptions])

  useEffect(() => {
    onAvailabilityChange?.(isAvailable)
  }, [isAvailable, onAvailabilityChange])

  const planTitleMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const p of plans) {
      if (p?.plan?.id) {
        map.set(p.plan.id, p.plan.title || '')
      }
    }
    return map
  }, [plans])

  const getRemainingDays = (sub: UserSubscriptionRecord) => {
    const endTime = sub?.subscription?.end_time || 0
    if (!endTime) return 0
    const now = Date.now() / 1000
    return Math.max(0, Math.ceil((endTime - now) / 86400))
  }

  const getUsagePercent = (sub: UserSubscriptionRecord) => {
    if (sub.plan_type === 'metered_token') {
      const total = Number(
        sub.meter_token_total ?? sub.subscription?.amount_total ?? 0
      )
      const used = Number(sub.subscription?.meter_token_used || 0)
      if (total <= 0) return 0
      return Math.round((used / total) * 100)
    }
    const total = Number(sub?.subscription?.amount_total || 0)
    const used = Number(sub?.subscription?.amount_used || 0)
    if (total <= 0) return 0
    return Math.round((used / total) * 100)
  }

  if (loading) {
    return (
      <Card
        data-card-hover='false'
        className='gap-0 overflow-hidden rounded-lg py-0'
      >
        <CardHeader className='border-b p-3 !pb-3 sm:p-5 sm:!pb-5'>
          <Skeleton className='h-6 w-32' />
        </CardHeader>
        <CardContent className='space-y-4 p-3 sm:p-5'>
          <Skeleton className='h-20 w-full' />
          <div className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3'>
            {['first', 'second', 'third'].map((key) => (
              <Skeleton key={key} className='h-48 w-full' />
            ))}
          </div>
        </CardContent>
      </Card>
    )
  }

  if (plans.length === 0 && !hasAny) {
    return null
  }

  return (
    <>
      <TitledCard
        title={t('Subscription Plans')}
        description={t('Subscribe to a plan for model access')}
        icon={<Crown className='h-4 w-4' />}
        iconTone='warning'
        disableHoverEffect
        className='rounded-lg'
        headerClassName='p-4 !pb-4 sm:p-5 sm:!pb-5'
        titleClassName='text-base sm:text-base'
        descriptionClassName='text-xs'
        iconClassName='rounded-md'
        contentClassName='space-y-4 p-4 sm:space-y-4 sm:p-5'
      >
        {/* My subscriptions & billing preference */}
        <div className='rounded-md border p-3 sm:p-4'>
          <div className='flex flex-wrap items-center justify-between gap-2.5 sm:gap-3'>
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <span className='text-sm font-medium'>
                {t('My Subscriptions')}
              </span>
              <span className='flex items-center gap-1.5 text-xs font-medium'>
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    hasActive ? dotColorMap.success : dotColorMap.neutral
                  )}
                  aria-hidden='true'
                />
                {hasActive ? (
                  <span className={cn(textColorMap.success)}>
                    {activeSubscriptions.length} {t('active')}
                  </span>
                ) : (
                  <span className='text-muted-foreground'>
                    {t('No Active')}
                  </span>
                )}
                {allSubscriptions.length > activeSubscriptions.length && (
                  <>
                    <span className='text-muted-foreground/30'>·</span>
                    <span className='text-muted-foreground'>
                      {allSubscriptions.length - activeSubscriptions.length}{' '}
                      {t('expired')}
                    </span>
                  </>
                )}
              </span>
            </div>
            <div className='flex w-full items-center gap-2 sm:w-auto'>
              <Select
                items={[
                  {
                    value: 'subscription_first',
                    label: (
                      <>
                        {getBillingPreferenceLabel('subscription_first', t)}
                        {disablePref ? ` (${t('No Active')})` : ''}
                      </>
                    ),
                  },
                  {
                    value: 'wallet_first',
                    label: getBillingPreferenceLabel('wallet_first', t),
                  },
                  {
                    value: 'subscription_only',
                    label: (
                      <>
                        {getBillingPreferenceLabel('subscription_only', t)}
                        {disablePref ? ` (${t('No Active')})` : ''}
                      </>
                    ),
                  },
                  {
                    value: 'wallet_only',
                    label: getBillingPreferenceLabel('wallet_only', t),
                  },
                ]}
                value={billingPreference}
                onValueChange={(v) => v !== null && handlePreferenceChange(v)}
              >
                <SelectTrigger className='h-8 flex-1 text-xs sm:w-[140px] sm:flex-none'>
                  <SelectValue>
                    {getBillingPreferenceLabel(billingPreference, t)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    <SelectItem
                      value='subscription_first'
                      disabled={disablePref}
                    >
                      {getBillingPreferenceLabel('subscription_first', t)}
                      {disablePref ? ` (${t('No Active')})` : ''}
                    </SelectItem>
                    <SelectItem value='wallet_first'>
                      {getBillingPreferenceLabel('wallet_first', t)}
                    </SelectItem>
                    <SelectItem
                      value='subscription_only'
                      disabled={disablePref}
                    >
                      {getBillingPreferenceLabel('subscription_only', t)}
                      {disablePref ? ` (${t('No Active')})` : ''}
                    </SelectItem>
                    <SelectItem value='wallet_only'>
                      {getBillingPreferenceLabel('wallet_only', t)}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                variant='ghost'
                size='icon'
                className='h-8 w-8'
                onClick={handleRefresh}
                disabled={refreshing}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                />
              </Button>
            </div>
          </div>

          {disablePref && isSubPref && (
            <p className='text-muted-foreground mt-2 text-xs'>
              {billingPreference === 'subscription_only'
                ? t(
                    'Preference saved as {{pref}}, but no active subscription. Requests will be rejected.',
                    { pref: t('Subscription Only') }
                  )
                : t(
                    'Preference saved as {{pref}}, but no active subscription. Wallet will be used automatically.',
                    { pref: t('Subscription First') }
                  )}
            </p>
          )}

          {hasAny && (
            <>
              <Separator className='my-3' />
              <div className='max-h-64 space-y-3 overflow-y-auto pr-1'>
                {allSubscriptions.map((sub) => {
                  const subscription = sub.subscription
                  const totalAmount = Number(subscription?.amount_total || 0)
                  const usedAmount = Number(subscription?.amount_used || 0)
                  const remainAmount =
                    totalAmount > 0 ? Math.max(0, totalAmount - usedAmount) : 0
                  const planTitle =
                    sub.plan_title ||
                    planTitleMap.get(subscription?.plan_id) ||
                    ''
                  const planType = sub.plan_type || 'standard'
                  const isMeteredToken = planType === 'metered_token'
                  const isPriorityPass = planType === 'priority_pass'
                  const meterTotal = Number(
                    sub.meter_token_total || sub.subscription?.amount_total || 0
                  )

                  const meterUsed = Number(subscription?.meter_token_used || 0)
                  const meterRemaining = Math.max(0, meterTotal - meterUsed)
                  let planTypeLabel = t('Standard')
                  if (isMeteredToken) {
                    planTypeLabel = t('Metered token')
                  } else if (isPriorityPass) {
                    planTypeLabel = t('Priority pass')
                  }
                  const remainDays = getRemainingDays(sub)
                  const usagePercent = getUsagePercent(sub)
                  const now = Date.now() / 1000
                  const isExpired = (subscription?.end_time || 0) < now
                  const isCancelled = subscription?.status === 'cancelled'
                  const isActive =
                    subscription?.status === 'active' && !isExpired
                  const nextResetTime = subscription?.next_reset_time ?? 0
                  let statusBadge = (
                    <StatusBadge
                      label={t('Expired')}
                      variant='neutral'
                      copyable={false}
                    />
                  )
                  if (isActive) {
                    statusBadge = (
                      <StatusBadge
                        label={t('Active')}
                        variant='success'
                        copyable={false}
                      />
                    )
                  } else if (isCancelled) {
                    statusBadge = (
                      <StatusBadge
                        label={t('Cancelled')}
                        variant='neutral'
                        copyable={false}
                      />
                    )
                  }

                  let endTimeLabel = t('Expired at')
                  if (isActive) {
                    endTimeLabel = t('Until')
                  } else if (isCancelled) {
                    endTimeLabel = t('Cancelled at')
                  }

                  return (
                    <div
                      key={subscription?.id}
                      className='bg-background rounded-md border p-3 text-xs'
                    >
                      <div className='flex items-center justify-between'>
                        <div className='flex items-center gap-2'>
                          <span className='font-medium'>
                            {planTitle
                              ? `${planTitle} · ${t('Subscription')} #${subscription?.id}`
                              : `${planTypeLabel} · ${t('Subscription')} #${subscription?.id}`}
                          </span>
                          {isPriorityPass && <PriorityPassBadge />}
                          {statusBadge}
                        </div>
                        {isActive && (
                          <span className='text-muted-foreground'>
                            {t('{{count}} days remaining', {
                              count: remainDays,
                            })}
                          </span>
                        )}
                      </div>
                      <div className='text-muted-foreground mt-1.5'>
                        {endTimeLabel}{' '}
                        {new Date(
                          (subscription?.end_time || 0) * 1000
                        ).toLocaleString()}
                      </div>
                      {isActive && nextResetTime > 0 && (
                        <div className='text-muted-foreground mt-1'>
                          {t('Next reset')}:{' '}
                          {new Date(nextResetTime * 1000).toLocaleString()}
                        </div>
                      )}

                      {isMeteredToken ? (
                        <>
                          <div className='text-muted-foreground mt-1'>
                            {t('Billing Type')}: {planTypeLabel}
                          </div>
                          {meterTotal > 0 ? (
                            <>
                              <div className='text-muted-foreground mt-1'>
                                {t('Total Tokens')}: {formatTokens(meterTotal)}
                              </div>
                              <div className='text-muted-foreground mt-1'>
                                {t('Used Tokens')}:{' '}
                                {meterUsed > 0 ? formatTokens(meterUsed) : '0'}{' '}
                                · {usagePercent}%
                              </div>
                              <div className='text-muted-foreground mt-1'>
                                {t('Remaining Tokens')}:{' '}
                                {meterRemaining > 0
                                  ? formatTokens(meterRemaining)
                                  : '0'}
                              </div>
                            </>
                          ) : (
                            <div className='text-muted-foreground mt-1'>
                              {t('Not configured')}
                            </div>
                          )}
                          {sub.meter_group && (
                            <div className='text-muted-foreground mt-1'>
                              {t('Metered group')}: {sub.meter_group}
                            </div>
                          )}
                          {sub.meter_models && (
                            <div className='text-muted-foreground mt-1'>
                              {t('Metered models')}: {sub.meter_models}
                            </div>
                          )}
                          {meterTotal > 0 && isActive && (
                            <Progress
                              value={usagePercent}
                              className='mt-2 h-1.5'
                            />
                          )}
                        </>
                      ) : (
                        <>
                          <div className='text-muted-foreground mt-1'>
                            {t('Total Quota')}:{' '}
                            {totalAmount > 0 ? (
                              <Tooltip>
                                <TooltipTrigger
                                  render={<span className='cursor-help' />}
                                >
                                  {formatQuota(usedAmount)}/
                                  {formatQuota(totalAmount)} · {t('Remaining')}{' '}
                                  {formatQuota(remainAmount)}
                                </TooltipTrigger>
                                <TooltipContent>
                                  {t('Raw Quota')}: {usedAmount}/{totalAmount} ·{' '}
                                  {t('Remaining')} {remainAmount}
                                </TooltipContent>
                              </Tooltip>
                            ) : (
                              t('Unlimited')
                            )}
                            {totalAmount > 0 && (
                              <span className='ml-2'>
                                {t('Used')} {usagePercent}%
                              </span>
                            )}
                          </div>
                          {totalAmount > 0 && isActive && (
                            <Progress
                              value={usagePercent}
                              className='mt-2 h-1.5'
                            />
                          )}
                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {!hasAny && (
            <p className='text-muted-foreground mt-2 text-xs'>
              {t('Subscribe to a plan for model access')}
            </p>
          )}
        </div>

        {/* Available plans grid */}
        {plans.length > 0 ? (
          <div className='grid grid-cols-1 gap-3 2xl:grid-cols-2 2xl:gap-4'>
            {plans.map((p, index) => {
              const plan = p?.plan
              if (!plan) return null
              const totalAmount = Number(plan.total_amount || 0)
              // spec 260：同一套餐按「最低可支付价」展示，避免同一张卡出现多个价格。
              const price = planLowestPrice(plan).toFixed(2)
              const isPopular = index === 0 && plans.length > 1
              const limit = Number(plan.max_purchase_per_user || 0)
              const count = planPurchaseCountMap.get(plan.id) || 0
              const reached = limit > 0 && count >= limit

              const isPriorityPass = plan.plan_type === 'priority_pass'
              const isMeteredToken = plan.plan_type === 'metered_token'
              const resetLabel = formatResetPeriod(plan, t)
              const quotaLabel =
                totalAmount > 0
                  ? `${t('Total Quota')}: ${formatQuota(totalAmount)}`
                  : `${t('Total Quota')}: ${t('Unlimited')}`
              const benefits: string[] = [
                `${t('Validity Period')}: ${formatDuration(plan, t)}`,
              ]
              if (isMeteredToken) {
                benefits.push(t('Metered token plan'))
                const meterTotal = Number(plan.meter_token_total || 0)
                benefits.push(
                  meterTotal > 0
                    ? `${t('Metered token total')}: ${formatTokens(meterTotal)}`
                    : `${t('Metered token total')}: ${t('Not configured')}`
                )
                if (plan.meter_group) {
                  benefits.push(`${t('Metered group')}: ${plan.meter_group}`)
                }
                if (plan.meter_models) {
                  benefits.push(`${t('Metered models')}: ${plan.meter_models}`)
                }
                benefits.push(t('Billed by actual weighted token usage'))
              } else if (isPriorityPass) {
                benefits.push(
                  t('Queue priority: always served before free traffic')
                )
                // spec243：通行证同样可以带额度，卡片上要能看到额度（0 = 不限）。
                benefits.push(quotaLabel)
              } else {
                if (resetLabel !== t('No Reset')) {
                  benefits.push(`${t('Quota Reset')}: ${resetLabel}`)
                }
                benefits.push(quotaLabel)
              }
              if (limit > 0) benefits.push(`${t('Purchase Limit')}: ${limit}`)
              if (!isPriorityPass && plan.upgrade_group) {
                benefits.push(`${t('Upgrade Group')}: ${plan.upgrade_group}`)
              }

              return (
                <Card
                  key={plan.id}
                  data-card-hover='false'
                  className={cn(
                    'rounded-lg',
                    isPopular && 'border-primary/70 shadow-sm'
                  )}
                >
                  <CardContent className='flex h-full flex-col p-3.5 sm:p-4'>
                    <div className='mb-2 flex items-start justify-between gap-3'>
                      <div className='min-w-0'>
                        <h4 className='truncate font-semibold'>
                          {plan.title || t('Subscription Plans')}
                        </h4>
                        {plan.subtitle && (
                          <p className='text-muted-foreground truncate text-xs'>
                            {plan.subtitle}
                          </p>
                        )}
                        {isPriorityPass && (
                          <div className='mt-1'>
                            <PriorityPassBadge />
                          </div>
                        )}
                      </div>
                      {isPopular && (
                        <StatusBadge
                          variant='info'
                          copyable={false}
                          className='shrink-0'
                        >
                          <Sparkles className='h-3 w-3' />
                          {t('Recommended')}
                        </StatusBadge>
                      )}
                    </div>

                    <div className='py-2'>
                      <span className='text-primary text-2xl font-bold'>
                        ${price}
                      </span>
                    </div>

                    <div className='flex-1 space-y-1.5 pb-3'>
                      {benefits.map((label) => (
                        <div
                          key={label}
                          className='text-muted-foreground flex items-center gap-2 text-xs'
                        >
                          <Check className='text-primary h-3 w-3 shrink-0' />
                          <span>{label}</span>
                        </div>
                      ))}
                    </div>

                    <Separator className='mb-3' />

                    {reached ? (
                      <Tooltip>
                        <TooltipTrigger render={<div />}>
                          <Button variant='outline' className='w-full' disabled>
                            {t('Limit Reached')}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {t('Purchase limit reached')} ({count}/{limit})
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      <div className='space-y-2'>
                        {/* spec 262：按住蓄力（React Bits HoldButton），蓄满后展开支付方式 */}
                        <div className='space-y-1'>
                          <HoldButton
                            size='sm'
                            radius={10}
                            fillColor='#006dff'
                            waveAmplitude={7}
                            holdTime={1200}
                            releaseTime={170}
                            backgroundColor='#18181b'
                            textColor='#fafafa'
                            doneLabel={t('Choose payment method…')}
                            resetAfter={900}
                            className='w-full'
                            onHold={() => setPayingPlanId(plan.id)}
                          >
                            {t('Hold to choose payment method')}
                          </HoldButton>
                          <p className='text-muted-foreground px-0.5 text-[10px] leading-snug'>
                            {t(
                              'Press and hold for about 1 second to show payment options.'
                            )}
                          </p>
                        </div>
                        <div
                          className={cn(
                            'grid transition-[grid-template-rows,opacity] duration-300 ease-out',
                            payingPlanId === plan.id
                              ? 'grid-rows-[1fr] opacity-100'
                              : 'grid-rows-[0fr] opacity-0'
                          )}
                          aria-hidden={payingPlanId !== plan.id}
                        >
                          <div className='overflow-hidden'>
                            <div className='space-y-1.5 pt-1'>
                              {(() => {
                                const balanceCost = Math.max(
                                  0,
                                  Math.ceil(
                                    Number(plan.price_amount || 0) *
                                      quotaPerUnit
                                  )
                                )
                                const allowBalance =
                                  plan.allow_balance_pay !== false
                                const insufficient =
                                  Math.max(0, Number(userQuota || 0)) <
                                  balanceCost
                                return (
                                  <>
                                    <button
                                      type='button'
                                      disabled={!allowBalance || insufficient}
                                      onClick={() => {
                                        setInitialPayMethod('balance')
                                        setSelectedPlan(p)
                                        setPurchaseOpen(true)
                                      }}
                                      className='hover:bg-muted/70 flex w-full items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50'
                                    >
                                      <Wallet className='text-muted-foreground size-3.5 shrink-0' />
                                      <span className='min-w-0 flex-1 truncate font-medium'>
                                        {t('Pay with Balance')}
                                      </span>
                                      <span className='shrink-0 tabular-nums'>
                                        {formatQuota(balanceCost)}
                                      </span>
                                    </button>
                                    {epayMethods.map((method) => (
                                      <button
                                        key={method.type}
                                        type='button'
                                        onClick={() => {
                                          setInitialPayMethod(method.type)
                                          setSelectedPlan(p)
                                          setPurchaseOpen(true)
                                        }}
                                        className='hover:bg-muted/70 flex w-full items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors'
                                      >
                                        <CreditCard className='text-muted-foreground size-3.5 shrink-0' />
                                        <span className='min-w-0 flex-1 truncate font-medium'>
                                          {method.name || method.type}
                                        </span>
                                        <span className='shrink-0 tabular-nums'>
                                          $
                                          {planPriceForMethod(
                                            plan,
                                            method.type
                                          ).toFixed(2)}
                                        </span>
                                      </button>
                                    ))}
                                    <p className='text-muted-foreground flex items-start gap-1 px-0.5 pt-0.5 text-[10px] leading-snug'>
                                      <ChevronDown className='mt-0.5 size-2.5 shrink-0' />
                                      {t(
                                        'Online payment is cheaper than balance; balance payment does not include platform discounts.'
                                      )}
                                    </p>
                                  </>
                                )
                              })()}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        ) : (
          <p className='text-muted-foreground py-4 text-center text-sm'>
            {t('No plans available')}
          </p>
        )}
      </TitledCard>

      <SubscriptionPurchaseDialog
        open={purchaseOpen}
        onOpenChange={(open) => {
          setPurchaseOpen(open)
          if (!open) {
            fetchSelfSubscription()
          }
        }}
        plan={selectedPlan}
        enableStripe={enableStripe}
        enableCreem={enableCreem}
        enableWaffoPancake={enableWaffoPancake}
        enableOnlineTopUp={enableOnlineTopUp}
        epayMethods={epayMethods}
        userQuota={userQuota}
        initialMethod={initialPayMethod}
        onPurchaseSuccess={onPurchaseSuccess}
        purchaseLimit={
          selectedPlan?.plan?.max_purchase_per_user
            ? Number(selectedPlan.plan.max_purchase_per_user)
            : undefined
        }
        purchaseCount={
          selectedPlan?.plan?.id
            ? planPurchaseCountMap.get(selectedPlan.plan.id)
            : undefined
        }
      />
    </>
  )
}
