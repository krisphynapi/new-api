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
import { Crown, CalendarClock, Minus, Package, Plus } from 'lucide-react'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { GroupBadge } from '@/components/group-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Separator } from '@/components/ui/separator'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { formatCurrencyUSD, formatQuota, formatTokens } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'
import { DEFAULT_CURRENCY_CONFIG } from '@/stores/system-config-store'

import {
  paySubscriptionStripe,
  paySubscriptionCreem,
  paySubscriptionEpay,
  paySubscriptionWaffoPancake,
  paySubscriptionBalance,
  getPlanEligibility,
} from '../../api'
import {
  formatDuration,
  formatResetPeriod,
  planPriceForMethod,
} from '../../lib'
import type { PlanRecord, PurchaseEligibilityResult } from '../../types'

interface PaymentMethod {
  type: string
  name?: string
  /** 绑定的易支付账号 id（多账号时使用） */
  provider?: string
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  plan: PlanRecord | null
  enableStripe?: boolean
  enableCreem?: boolean
  enableWaffoPancake?: boolean
  enableOnlineTopUp?: boolean
  epayMethods?: PaymentMethod[]
  purchaseLimit?: number
  purchaseCount?: number
  userQuota?: number
  /**
   * 从套餐卡片上预先选定的支付方式（spec 260）。
   * 传了非余额方式时，弹窗只呈现该方式，不再重复展示「余额支付」区块。
   */
  initialMethod?: string
  /** Remaining slots in the dedicated group pool (undefined = no pool info). */
  poolRemaining?: number
  /** Whether the group pool has been configured (undefined = no pool info). */
  poolConfigured?: boolean
  onPurchaseSuccess?: () => void | Promise<void>
}

export function SubscriptionPurchaseDialog(props: Props) {
  const { t } = useTranslation()
  const { currency } = useSystemConfig()
  const { status } = useStatus()
  // spec 238：与充值确认弹窗一致，展示管理员配置的手续费/付款提示。
  const paymentNotice =
    status?.recharge_notice_enabled === false
      ? ''
      : ((status?.recharge_notice as string | undefined) ?? '')
  const [paying, setPaying] = useState(false)
  const [quantity, setQuantity] = useState(1)
  const [eligibility, setEligibility] =
    useState<PurchaseEligibilityResult | null>(null)
  const [selectedEpayMethod, setSelectedEpayMethod] = useState('')
  const epayKey = (method: PaymentMethod) =>
    `${method.type}|${(method.provider ?? '').trim()}`
  const selectedEpayEntry = (props.epayMethods || []).find(
    (method) => epayKey(method) === selectedEpayMethod
  )
  const selectedEpayType =
    selectedEpayEntry?.type ?? (selectedEpayMethod.split('|')[0] || '')

  useEffect(() => {
    setQuantity(1)
    if (!props.open) {
      setSelectedEpayMethod('')
      return
    }
    const preset = (props.initialMethod || '').trim().toLowerCase()
    const methods = props.epayMethods || []
    const presetMethod = methods.find((m) => m.type === preset)
    if (preset && presetMethod) {
      setSelectedEpayMethod(epayKey(presetMethod))
      return
    }
    if (methods.length > 0) {
      setSelectedEpayMethod(epayKey(methods[0]))
    }
  }, [props.open, props.epayMethods, props.initialMethod])

  useEffect(() => {
    if (!props.open || !props.plan?.plan?.id) {
      setEligibility(null)
      return
    }
    let cancelled = false
    getPlanEligibility(props.plan.plan.id)
      .then((res) => {
        if (!cancelled && res.success) {
          setEligibility(res.data ?? null)
        }
      })
      .catch(() => {
        if (!cancelled) setEligibility(null)
      })
    return () => {
      cancelled = true
    }
  }, [props.open, props.plan?.plan?.id])

  // 从卡片直接选了某个支付方式时，弹窗只保留该方式（spec 265）：
  //   选微信/支付宝 → 隐藏余额区块；选余额 → 隐藏在线支付区块。
  const presetMethod = (props.initialMethod || '').trim().toLowerCase()
  const onlineOnly = presetMethod !== '' && presetMethod !== 'balance'
  const balanceOnly = presetMethod === 'balance'

  const plan = props.plan?.plan
  if (!plan) return null

  const hasStripe = props.enableStripe && !!plan.stripe_price_id
  const hasCreem = props.enableCreem && !!plan.creem_product_id
  const hasWaffoPancake =
    props.enableWaffoPancake && !!plan.waffo_pancake_product_id
  const hasEpay =
    props.enableOnlineTopUp && (props.epayMethods || []).length > 0
  const hasAnyPayment = hasStripe || hasCreem || hasWaffoPancake || hasEpay
  const totalAmount = Number(plan.total_amount || 0)
  const isMeteredToken = plan.plan_type === 'metered_token'
  const isConcurrencyPass = plan.plan_type === 'concurrency_day_pass'
  const unitSlots = Math.max(1, Number(plan.concurrency_per_unit || 1))
  const maxQuantity = Math.max(1, Number(plan.max_quantity_per_order || 1))
  const hasPoolInfo = isConcurrencyPass && props.poolRemaining !== undefined
  const poolConfigured = !hasPoolInfo || props.poolConfigured !== false
  const poolRemaining = Math.max(0, Number(props.poolRemaining || 0))
  const poolMaxQuantity = hasPoolInfo
    ? Math.floor(poolRemaining / unitSlots)
    : maxQuantity
  const effectiveMaxQuantity = Math.max(
    0,
    Math.min(maxQuantity, poolMaxQuantity)
  )
  const poolExhausted =
    hasPoolInfo && (!poolConfigured || effectiveMaxQuantity < 1)
  const effectiveQuantity = isConcurrencyPass
    ? Math.min(Math.max(1, quantity), Math.max(1, effectiveMaxQuantity))
    : 1
  const totalSlots = unitSlots * effectiveQuantity
  // spec 260：应付金额跟随选中的支付方式（余额仍用基准价）。
  const methodPrice =
    planPriceForMethod(
      plan,
      onlineOnly ? selectedEpayType || props.initialMethod || '' : 'balance'
    ) * effectiveQuantity
  const price = methodPrice.toFixed(2)
  const quotaPerUnit =
    currency?.quotaPerUnit && currency.quotaPerUnit > 0
      ? currency.quotaPerUnit
      : DEFAULT_CURRENCY_CONFIG.quotaPerUnit
  const balanceCost =
    Math.max(0, Math.ceil(Number(plan.price_amount || 0) * quotaPerUnit)) *
    effectiveQuantity
  const userQuota = Math.max(0, Number(props.userQuota || 0))
  const allowBalancePay = plan.allow_balance_pay !== false
  const insufficientBalance = userQuota < balanceCost
  const limitReached =
    (props.purchaseLimit || 0) > 0 &&
    (props.purchaseCount || 0) >= (props.purchaseLimit || 0)
  const eligibilityFailures = eligibility?.failures ?? []
  const eligibilityBlocked = eligibilityFailures.length > 0

  const handlePayStripe = async () => {
    if (poolExhausted) {
      toast.error(
        poolConfigured
          ? t(
              'The concurrency pool for this group is sold out. No more passes can be purchased right now.'
            )
          : t(
              'Pool not configured yet. Administrator must configure the concurrency pool before selling passes.'
            )
      )
      return
    }
    setPaying(true)
    try {
      const res = await paySubscriptionStripe({
        plan_id: plan.id,
        quantity: effectiveQuantity,
      })
      if (res.message === 'success' && res.data?.pay_link) {
        window.open(res.data.pay_link, '_blank')
        toast.success(t('Payment page opened'))
        props.onOpenChange(false)
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  const handlePayCreem = async () => {
    if (poolExhausted) {
      toast.error(
        poolConfigured
          ? t(
              'The concurrency pool for this group is sold out. No more passes can be purchased right now.'
            )
          : t(
              'Pool not configured yet. Administrator must configure the concurrency pool before selling passes.'
            )
      )
      return
    }
    setPaying(true)
    try {
      const res = await paySubscriptionCreem({
        plan_id: plan.id,
        quantity: effectiveQuantity,
      })
      if (res.message === 'success' && res.data?.checkout_url) {
        window.open(res.data.checkout_url, '_blank')
        toast.success(t('Payment page opened'))
        props.onOpenChange(false)
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  // In-tab redirect (not window.open) — user-gesture context is lost
  // across the await, so a popup would be blocked. Same as the wallet hook.
  const handlePayWaffoPancake = async () => {
    if (poolExhausted) {
      toast.error(
        poolConfigured
          ? t(
              'The concurrency pool for this group is sold out. No more passes can be purchased right now.'
            )
          : t(
              'Pool not configured yet. Administrator must configure the concurrency pool before selling passes.'
            )
      )
      return
    }
    setPaying(true)
    try {
      const res = await paySubscriptionWaffoPancake({
        plan_id: plan.id,
        quantity: effectiveQuantity,
      })
      if (res.message === 'success' && res.data?.checkout_url) {
        toast.success(t('Redirecting to payment page...'))
        window.location.href = res.data.checkout_url
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  const isSafari =
    typeof navigator !== 'undefined' &&
    /^((?!chrome|android).)*safari/i.test(navigator.userAgent)

  const handlePayEpay = async () => {
    if (poolExhausted) {
      toast.error(
        poolConfigured
          ? t(
              'The concurrency pool for this group is sold out. No more passes can be purchased right now.'
            )
          : t(
              'Pool not configured yet. Administrator must configure the concurrency pool before selling passes.'
            )
      )
      return
    }
    if (!selectedEpayMethod) {
      toast.error(t('Please select a payment method'))
      return
    }
    setPaying(true)
    try {
      const res = await paySubscriptionEpay({
        plan_id: plan.id,
        quantity: effectiveQuantity,
        payment_method: selectedEpayType,
        ...(selectedEpayEntry?.provider
          ? { provider: selectedEpayEntry.provider }
          : {}),
      })
      if (res.message === 'success' && res.url) {
        const form = document.createElement('form')
        form.action = res.url
        form.method = 'POST'
        if (!isSafari) {
          form.target = '_blank'
        }
        Object.entries(res.data || {}).forEach(([key, value]) => {
          const input = document.createElement('input')
          input.type = 'hidden'
          input.name = key
          input.value = String(value)
          form.appendChild(input)
        })
        document.body.appendChild(form)
        form.submit()
        document.body.removeChild(form)
        toast.success(t('Payment initiated'))
        props.onOpenChange(false)
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  const handlePayBalance = async () => {
    if (poolExhausted) {
      toast.error(
        poolConfigured
          ? t(
              'The concurrency pool for this group is sold out. No more passes can be purchased right now.'
            )
          : t(
              'Pool not configured yet. Administrator must configure the concurrency pool before selling passes.'
            )
      )
      return
    }
    if (!allowBalancePay) {
      toast.error(t('This plan does not allow balance redemption'))
      return
    }
    setPaying(true)
    try {
      const res = await paySubscriptionBalance({
        plan_id: plan.id,
        quantity: effectiveQuantity,
      })
      if (res.success) {
        toast.success(t('Subscription purchased successfully'))
        void props.onPurchaseSuccess?.()
        props.onOpenChange(false)
      } else {
        handleServerError(res, t('Payment request failed'))
      }
    } catch (error) {
      handleServerError(error, t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  const renderBillingDetails = () => {
    if (isMeteredToken) {
      return (
        <>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Billing Type')}
            </span>
            <span className='text-sm'>{t('Metered token plan')}</span>
          </div>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Metered token total')}
            </span>
            <span className='flex items-center gap-1 text-sm'>
              <Package className='h-3.5 w-3.5' />
              {Number(plan.meter_token_total || 0) > 0
                ? formatTokens(Number(plan.meter_token_total || 0))
                : t('Not configured')}
            </span>
          </div>
          {plan.meter_group && (
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground text-sm'>
                {t('Metered group')}
              </span>
              <span className='text-sm'>{plan.meter_group}</span>
            </div>
          )}
          {plan.meter_models && (
            <div className='flex items-start justify-between gap-3'>
              <span className='text-muted-foreground text-sm'>
                {t('Metered models')}
              </span>
              <span className='max-w-[220px] truncate text-right text-sm'>
                {plan.meter_models}
              </span>
            </div>
          )}
          <p className='text-muted-foreground text-xs'>
            {t('Billed by actual weighted token usage')}
          </p>
        </>
      )
    }
    if (isConcurrencyPass) {
      return (
        <>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Billing Type')}
            </span>
            <span className='text-sm'>{t('Concurrency day pass')}</span>
          </div>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Dedicated group')}
            </span>
            <GroupBadge group={plan.concurrency_group || ''} />
          </div>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Concurrency per unit')}
            </span>
            <span className='text-sm'>{unitSlots}</span>
          </div>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Purchase quantity')}
            </span>
            <div className='flex items-center gap-1.5'>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='h-7 w-7'
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                disabled={effectiveQuantity <= 1 || poolExhausted}
                aria-label={t('Decrease quantity')}
              >
                <Minus className='h-3.5 w-3.5' />
              </Button>
              <span className='w-8 text-center text-sm font-medium'>
                {effectiveQuantity}
              </span>
              <Button
                type='button'
                variant='outline'
                size='icon'
                className='h-7 w-7'
                onClick={() =>
                  setQuantity((q) =>
                    Math.min(Math.max(1, effectiveMaxQuantity), q + 1)
                  )
                }
                disabled={
                  effectiveQuantity >= effectiveMaxQuantity || poolExhausted
                }
                aria-label={t('Increase quantity')}
              >
                <Plus className='h-3.5 w-3.5' />
              </Button>
            </div>
          </div>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Total concurrency')}
            </span>
            <span className='text-primary text-sm font-semibold'>
              {totalSlots}
            </span>
          </div>
          {hasPoolInfo && (
            <>
              <div className='flex items-center justify-between'>
                <span className='text-muted-foreground text-sm'>
                  {t('Pool remaining')}
                </span>
                <span
                  className={cn(
                    'text-sm font-medium',
                    poolExhausted && 'text-destructive'
                  )}
                >
                  {poolConfigured ? poolRemaining : t('Not configured')}
                </span>
              </div>
              <div className='flex items-center justify-between'>
                <span className='text-muted-foreground text-sm'>
                  {t('Max purchasable now')}
                </span>
                <span className='text-sm font-medium'>
                  {poolConfigured ? effectiveMaxQuantity : 0}
                </span>
              </div>
            </>
          )}
          <p className='text-muted-foreground text-xs'>
            {t(
              'Unlimited tokens during the pass; only concurrent in-flight requests are limited.'
            )}
          </p>
        </>
      )
    }
    return (
      <div className='flex items-center justify-between'>
        <span className='text-muted-foreground text-sm'>{t('Plan Quota')}</span>
        <span className='flex items-center gap-1 text-sm'>
          <Package className='h-3.5 w-3.5' />
          {totalAmount > 0 ? formatQuota(totalAmount) : t('Unlimited')}
        </span>
      </div>
    )
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        <>
          <Crown className='h-5 w-5' />
          {t('Purchase Subscription')}
        </>
      }
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      titleClassName='flex items-center gap-2'
      contentHeight='auto'
      bodyClassName='space-y-4'
    >
      <div className='space-y-3 sm:space-y-4'>
        <div className='bg-muted/50 space-y-2.5 rounded-lg border p-3 sm:space-y-3 sm:p-4'>
          <div className='flex justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Plan Name')}
            </span>
            <span className='max-w-[200px] truncate text-sm font-medium'>
              {plan.title}
            </span>
          </div>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Validity Period')}
            </span>
            <span className='flex items-center gap-1 text-sm'>
              <CalendarClock className='h-3.5 w-3.5' />
              {formatDuration(plan, t)}
            </span>
          </div>
          {formatResetPeriod(plan, t) !== t('No Reset') && (
            <div className='flex justify-between'>
              <span className='text-muted-foreground text-sm'>
                {t('Reset Period')}
              </span>
              <span className='text-sm'>{formatResetPeriod(plan, t)}</span>
            </div>
          )}
          {renderBillingDetails()}
          {plan.upgrade_group && (
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground text-sm'>
                {t('Upgrade Group')}
              </span>
              <GroupBadge group={plan.upgrade_group} />
            </div>
          )}
          <Separator />
          <div className='flex items-center justify-between'>
            <span className='text-sm font-medium'>{t('Amount Due')}</span>
            <span className='text-primary text-lg font-bold'>
              {isConcurrencyPass ? formatCurrencyUSD(methodPrice) : `$${price}`}
            </span>
          </div>
        </div>

        {limitReached && (
          <Alert variant='destructive'>
            <AlertDescription>
              {t('Purchase limit reached')} ({props.purchaseCount}/
              {props.purchaseLimit})
            </AlertDescription>
          </Alert>
        )}

        {poolExhausted && (
          <Alert variant='destructive'>
            <AlertDescription>
              {poolConfigured
                ? t(
                    'The concurrency pool for this group is sold out. No more passes can be purchased right now.'
                  )
                : t(
                    'Pool not configured yet. Administrator must configure the concurrency pool before selling passes.'
                  )}
            </AlertDescription>
          </Alert>
        )}

        {eligibilityBlocked && (
          <Alert variant='destructive'>
            <AlertDescription>
              <p className='font-medium'>
                {t('Purchase requirements not met')}
              </p>
              <ul className='mt-1 list-inside list-disc text-xs'>
                {eligibilityFailures.map((failure) => (
                  <li
                    key={`${failure.type}-${failure.group ?? ''}-${failure.min}`}
                  >
                    {failure.message}
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {!onlineOnly && (
          <div className='flex flex-col gap-2 rounded-md border p-3'>
            <div className='flex items-center justify-between gap-2 text-xs'>
              <span className='text-muted-foreground'>{t('Required')}</span>
              <span>{formatQuota(balanceCost)}</span>
            </div>
            <div className='flex items-center justify-between gap-2 text-xs'>
              <span className='text-muted-foreground'>{t('Available')}</span>
              <span>{formatQuota(userQuota)}</span>
            </div>
            {!allowBalancePay ? (
              <Alert variant='destructive'>
                <AlertDescription>
                  {t('This plan does not allow balance redemption')}
                </AlertDescription>
              </Alert>
            ) : (
              insufficientBalance && (
                <Alert variant='destructive'>
                  <AlertDescription>
                    {t('Insufficient balance')}
                  </AlertDescription>
                </Alert>
              )
            )}
            <Button
              variant='outline'
              onClick={handlePayBalance}
              disabled={
                paying ||
                limitReached ||
                eligibilityBlocked ||
                poolExhausted ||
                !allowBalancePay ||
                insufficientBalance
              }
            >
              {t('Pay with Balance')}
            </Button>
          </div>
        )}

        {hasAnyPayment && !balanceOnly && (
          <div className='space-y-3'>
            {paymentNotice ? (
              <div className='bg-muted/50 text-muted-foreground rounded-lg border p-3 text-sm whitespace-pre-wrap'>
                {paymentNotice}
              </div>
            ) : null}
            {!allowBalancePay ? (
              <Alert variant='default'>
                <AlertDescription className='text-xs'>
                  {t(
                    'This plan cannot be paid with balance, please use the online payment method below (e.g. WeChat). The amount on the page does not include the payment platform fee, so please pay enough to cover the price plus the fee.'
                  )}
                </AlertDescription>
              </Alert>
            ) : null}
            <p className='text-muted-foreground text-xs'>
              {t('Select payment method')}
            </p>
            {isConcurrencyPass &&
              effectiveQuantity > 1 &&
              (hasStripe || hasCreem || hasWaffoPancake) && (
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Multi-unit day-pass orders are only supported via balance or Epay. Reduce quantity to 1 to use Stripe, Creem or Waffo Pancake.'
                  )}
                </p>
              )}
            {(hasStripe || hasCreem || hasWaffoPancake) && (
              <div className='grid grid-cols-2 gap-2 sm:flex'>
                {hasStripe && (
                  <Button
                    variant='outline'
                    className='flex-1'
                    onClick={handlePayStripe}
                    disabled={
                      paying ||
                      limitReached ||
                      eligibilityBlocked ||
                      poolExhausted ||
                      (isConcurrencyPass && effectiveQuantity > 1)
                    }
                  >
                    Stripe
                  </Button>
                )}
                {hasCreem && (
                  <Button
                    variant='outline'
                    className='flex-1'
                    onClick={handlePayCreem}
                    disabled={
                      paying ||
                      limitReached ||
                      eligibilityBlocked ||
                      poolExhausted ||
                      (isConcurrencyPass && effectiveQuantity > 1)
                    }
                  >
                    Creem
                  </Button>
                )}
                {hasWaffoPancake && (
                  <Button
                    variant='outline'
                    className='flex-1'
                    onClick={handlePayWaffoPancake}
                    disabled={
                      paying ||
                      limitReached ||
                      eligibilityBlocked ||
                      poolExhausted ||
                      (isConcurrencyPass && effectiveQuantity > 1)
                    }
                  >
                    Waffo Pancake
                  </Button>
                )}
              </div>
            )}
            {hasEpay && (
              <div className='grid grid-cols-[minmax(0,1fr)_auto] gap-2'>
                <Combobox
                  options={(props.epayMethods || []).map((m) => ({
                    value: epayKey(m),
                    label: m.name || m.type,
                  }))}
                  value={selectedEpayMethod}
                  onValueChange={(v) => v !== null && setSelectedEpayMethod(v)}
                  disabled={limitReached || eligibilityBlocked || poolExhausted}
                  className='flex-1'
                />
                <Button
                  onClick={handlePayEpay}
                  disabled={
                    paying ||
                    !selectedEpayMethod ||
                    limitReached ||
                    eligibilityBlocked ||
                    poolExhausted
                  }
                >
                  {t('Pay')}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}
