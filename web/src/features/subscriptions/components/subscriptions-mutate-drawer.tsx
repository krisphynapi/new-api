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
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import {
  CalendarClock,
  CreditCard,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useForm, type Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { getTopupInfo } from '@/features/wallet/api'
import { getPaymentErrorTranslation } from '@/features/wallet/lib/payment'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import {
  createPlan,
  updatePlan,
  getGroups,
  getGroupModels,
  createWaffoPancakeSubscriptionProduct,
  listWaffoPancakeSubscriptionProductOptions,
} from '../api'
import { getDurationUnitOptions, getResetPeriodOptions } from '../constants'
import {
  getPlanFormSchema,
  PLAN_FORM_DEFAULTS,
  planToFormValues,
  formValuesToPlanPayload,
  type PlanFormValues,
} from '../lib'
import {
  GROUP_SCOPED_RULE_TYPES,
  MODEL_SCOPED_RULE_TYPES,
  WINDOWED_RULE_TYPES,
  type EligibilityOperator,
  type EligibilityRangeType,
  type PlanRecord,
  type PurchaseEligibilityRule,
  type PurchaseEligibilityRuleType,
} from '../types'
import { useSubscriptions } from './subscriptions-provider'

// unix 秒 <-> datetime-local 字符串（本地时区），供自定义时间范围区间使用。
function toLocalInput(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fromLocalInput(value: string): number {
  if (!value) return 0
  const t = new Date(value).getTime()
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: PlanRecord
}

export function SubscriptionsMutateDrawer({
  open,
  onOpenChange,
  currentRow,
}: Props) {
  const { t } = useTranslation()
  const isEdit = !!currentRow?.plan?.id
  const { triggerRefresh } = useSubscriptions()
  const { meta: currencyMeta } = getCurrencyDisplay()

  // spec 260：按支付方式定价。可用方式来自充值信息（易支付的微信/支付宝等）。
  const { data: topupInfo } = useQuery({
    queryKey: ['topup-info'],
    queryFn: async () => (await getTopupInfo()).data,
    staleTime: 5 * 60 * 1000,
  })
  const epayMethods = (topupInfo?.pay_methods ?? []).filter(
    (m) => m?.type && m.type !== 'stripe' && m.type !== 'creem'
  )
  const [priceOverrides, setPriceOverrides] = useState<Record<string, string>>(
    {}
  )
  // 打开编辑时回填已配置的价格
  useEffect(() => {
    if (!open) return
    let parsed: Record<string, unknown> = {}
    try {
      parsed = currentRow?.plan?.payment_prices
        ? JSON.parse(currentRow.plan.payment_prices)
        : {}
    } catch {
      parsed = {}
    }
    const next: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      const price = Number(value)
      if (Number.isFinite(price) && price >= 0 && key !== 'balance') {
        next[key] = String(price)
      }
    }
    setPriceOverrides(next)
  }, [open, currentRow?.plan?.id, currentRow?.plan?.payment_prices])
  const tokensOnly = currencyMeta.kind === 'tokens'
  const currencyLabel = getCurrencyLabel()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [groupOptions, setGroupOptions] = useState<string[]>([])
  const [meterGroupModels, setMeterGroupModels] = useState<string[]>([])
  const [meterModelSearch, setMeterModelSearch] = useState('')
  const [creatingPancakeProduct, setCreatingPancakeProduct] = useState(false)
  const [pancakeProducts, setPancakeProducts] = useState<
    { id: string; name: string; status: string }[]
  >([])

  const schema = getPlanFormSchema(t)
  const form = useForm<PlanFormValues>({
    resolver: zodResolver(schema) as unknown as Resolver<PlanFormValues>,
    defaultValues: PLAN_FORM_DEFAULTS,
  })

  const eligibilityRules = (form.watch('purchase_eligibility_rules') ??
    []) as PurchaseEligibilityRule[]
  const setEligibilityRules = (next: PurchaseEligibilityRule[]) =>
    form.setValue('purchase_eligibility_rules', next, {
      shouldDirty: true,
      shouldValidate: true,
    })
  const addEligibilityRule = () =>
    setEligibilityRules([
      ...eligibilityRules,
      { type: 'registered_days', min: 7 },
    ])
  const updateEligibilityRule = (
    index: number,
    patch: Partial<PurchaseEligibilityRule>
  ) =>
    setEligibilityRules(
      eligibilityRules.map((rule, i) => {
        if (i !== index) return rule
        const next = { ...rule, ...patch }
        // 切换类型时清掉不适用于新类型的范围/窗口字段，避免脏数据被序列化。
        if (!GROUP_SCOPED_RULE_TYPES.includes(next.type)) next.group = ''
        if (!MODEL_SCOPED_RULE_TYPES.includes(next.type)) next.model = ''
        if (!WINDOWED_RULE_TYPES.includes(next.type)) next.window_hours = 0
        return next
      })
    )
  const removeEligibilityRule = (index: number) =>
    setEligibilityRules(eligibilityRules.filter((_, i) => i !== index))
  const eligibilityUnitLabel = (type: PurchaseEligibilityRule['type']) => {
    if (
      type === 'group_quota' ||
      type === 'total_quota' ||
      type === 'model_quota'
    ) {
      return currencyLabel
    }
    if (
      type === 'group_tokens' ||
      type === 'total_tokens' ||
      type === 'model_tokens'
    ) {
      return t('tokens')
    }
    if (
      type === 'group_requests' ||
      type === 'total_requests' ||
      type === 'model_requests'
    ) {
      return t('times')
    }
    if (type === 'registered_days' || type === 'active_days') return t('days')
    if (type === 'quota_balance' || type === 'topup_amount') {
      return currencyLabel
    }
    if (type === 'token_count') return t('keys')
    if (type === 'invited_users') return t('people')
    return t('times')
  }

  const eligibilityRuleTypes: PurchaseEligibilityRuleType[] = [
    'group_quota',
    'group_tokens',
    'group_requests',
    'total_quota',
    'total_tokens',
    'total_requests',
    'model_quota',
    'model_tokens',
    'model_requests',
    'registered_days',
    'paid_orders',
    'quota_balance',
    'active_days',
    'token_count',
    'topup_amount',
    'invited_users',
  ]

  const eligibilityRuleLabel = (type: PurchaseEligibilityRuleType) =>
    t(`eligibility_rule_${type}`)

  const isMoneyRule = (type: PurchaseEligibilityRuleType) =>
    type === 'group_quota' ||
    type === 'total_quota' ||
    type === 'model_quota' ||
    type === 'quota_balance' ||
    type === 'topup_amount'

  useEffect(() => {
    if (open) {
      if (currentRow?.plan) {
        form.reset(planToFormValues(currentRow.plan))
      } else {
        form.reset(PLAN_FORM_DEFAULTS)
      }
      getGroups()
        .then((res) => {
          if (res.success) {
            setGroupOptions(res.data || [])
          } else {
            handleServerError(res)
          }
        })
        .catch(() => {})
      // Best-effort — empty list still lets the operator use "+ Create".
      listWaffoPancakeSubscriptionProductOptions()
        .then((res) => {
          if (
            res.message === 'success' &&
            typeof res.data === 'object' &&
            res.data &&
            Array.isArray((res.data as { products?: unknown }).products)
          ) {
            setPancakeProducts(
              (res.data as { products: typeof pancakeProducts }).products
            )
          } else {
            setPancakeProducts([])
          }
        })
        .catch(() => setPancakeProducts([]))
    }
  }, [open, currentRow, form])

  const durationUnit = form.watch('duration_unit')
  const resetPeriod = form.watch('quota_reset_period')
  const isPriorityPass = form.watch('plan_type') === 'priority_pass'
  const isMeteredToken = form.watch('plan_type') === 'metered_token'
  const isConcurrencyDayPass =
    form.watch('plan_type') === 'concurrency_day_pass'
  const watchedPlanType = form.watch('plan_type')
  const planTypeLabelMap: Record<string, string> = {
    priority_pass: t('Priority pass'),
    metered_token: t('Metered token plan'),
    concurrency_day_pass: t('Concurrency day pass'),
    standard: t('Quota plan (standard)'),
  }
  const selectedPlanTypeLabel =
    planTypeLabelMap[watchedPlanType || 'standard'] ||
    t('Quota plan (standard)')
  const planTypeDescriptionMap: Record<string, string> = {
    priority_pass: t(
      'Priority pass grants queue priority only: no quota, no group upgrade.'
    ),
    metered_token: t(
      'Metered token plan bills by weighted tokens for a group and selected models.'
    ),
    concurrency_day_pass: t(
      'Concurrency day pass: unlimited tokens in a dedicated group for the pass duration; only concurrent in-flight requests are limited per user.'
    ),
    standard: t('Quota plan consumes subscription quota for billing.'),
  }
  const selectedPlanTypeDescription =
    planTypeDescriptionMap[watchedPlanType || 'standard'] ||
    t('Quota plan consumes subscription quota for billing.')
  // Gate "+ Create on Pancake" on the same checks the mint handler runs.
  const watchedMeterGroup = form.watch('meter_group')
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const map = await getGroupModels()
        if (cancelled) return
        const names = map[watchedMeterGroup || ''] ?? []
        setMeterGroupModels(names)
        setMeterModelSearch('')
      } catch {
        if (!cancelled) setMeterGroupModels([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [watchedMeterGroup])

  const watchedMeterModels = form.watch('meter_models')
  const filteredMeterModels = useMemo(() => {
    const selected = new Set(
      (watchedMeterModels || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    )
    const keyword = meterModelSearch.trim().toLowerCase()
    const available = keyword
      ? meterGroupModels.filter((name) => name.toLowerCase().includes(keyword))
      : []
    return [
      ...selected,
      ...available.filter((name) => !selected.has(name)),
    ].sort((a, b) => {
      if (selected.has(a) && !selected.has(b)) return -1
      if (!selected.has(a) && selected.has(b)) return 1
      return a.localeCompare(b)
    })
  }, [meterGroupModels, meterModelSearch, watchedMeterModels])
  const watchedTitle = form.watch('title')
  const watchedPrice = form.watch('price_amount')
  const pancakeCreateReady =
    typeof watchedTitle === 'string' &&
    watchedTitle.trim().length > 0 &&
    Number(watchedPrice ?? 0) > 0

  const onSubmit = async (values: PlanFormValues) => {
    setIsSubmitting(true)
    try {
      const payload = formValuesToPlanPayload(values)
      // 只提交填了正数价格的方式；余额支付不使用该表（固定用基准价）。
      const overrides: Record<string, number> = {}
      for (const [method, raw] of Object.entries(priceOverrides)) {
        const price = Number.parseFloat(raw)
        if (Number.isFinite(price) && price >= 0) overrides[method] = price
      }
      payload.plan.payment_prices =
        Object.keys(overrides).length > 0 ? JSON.stringify(overrides) : ''
      if (isEdit && currentRow?.plan?.id) {
        const res = await updatePlan(currentRow.plan.id, payload)
        if (res.success) {
          toast.success(t('Update succeeded'))
          onOpenChange(false)
          triggerRefresh()
        } else {
          handleServerError(res)
        }
      } else {
        const res = await createPlan(payload)
        if (res.success) {
          toast.success(t('Create succeeded'))
          onOpenChange(false)
          triggerRefresh()
        } else {
          handleServerError(res)
        }
      }
    } catch (error) {
      handleServerError(error, t('Request failed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  // Mints a Pancake OnetimeProduct (not SubscriptionProduct — see
  // controller) using persisted creds + the form's title/price, then
  // pins the returned PROD_ ID into the form field.
  const handleCreatePancakeProduct = async () => {
    const title = form.getValues('title').trim()
    const priceAmount = Number(form.getValues('price_amount') || 0)
    if (!title) {
      toast.error(t('Plan title is required'))
      return
    }
    if (priceAmount <= 0) {
      toast.error(t('Plan price must be greater than zero'))
      return
    }
    setCreatingPancakeProduct(true)
    try {
      const res = await createWaffoPancakeSubscriptionProduct({
        name: title,
        amount: priceAmount.toFixed(2),
      })
      if (
        res.message === 'success' &&
        typeof res.data === 'object' &&
        res.data
      ) {
        const created = res.data as { product_id: string; product_name: string }
        form.setValue('waffo_pancake_product_id', created.product_id, {
          shouldDirty: true,
        })
        // Refetch from GraphQL so the dropdown reflects authoritative state.
        try {
          const refresh = await listWaffoPancakeSubscriptionProductOptions()
          if (
            refresh.message === 'success' &&
            typeof refresh.data === 'object' &&
            refresh.data &&
            Array.isArray((refresh.data as { products?: unknown }).products)
          ) {
            setPancakeProducts(
              (refresh.data as { products: typeof pancakeProducts }).products
            )
          }
        } catch {
          // Best-effort — form value already points at the new product;
          // raw-ID fallback covers the missing label.
        }
        toast.success(
          `${t('Waffo Pancake product created')}: ${created.product_id}`
        )
      } else {
        const reason =
          getPaymentErrorTranslation(res) ??
          (typeof res.data === 'string' ? res.data : undefined)
        handleServerError(res.data, undefined, {
          title: reason
            ? `${t('Waffo Pancake product creation failed')}: ${reason}`
            : t('Waffo Pancake product creation failed'),
        })
      }
    } catch (err) {
      handleServerError(
        err,
        `${t('Waffo Pancake product creation failed')}: ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      setCreatingPancakeProduct(false)
    }
  }

  const durationUnitOpts = getDurationUnitOptions(t)
  const resetPeriodOpts = getResetPeriodOptions(t)

  return (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) {
          form.reset()
        }
      }}
    >
      <SheetContent className={sideDrawerContentClassName('sm:max-w-[600px]')}>
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isEdit ? t('Update plan info') : t('Create new subscription plan')}
          </SheetTitle>
          <SheetDescription>
            {isEdit
              ? t('Modify existing subscription plan configuration')
              : t(
                  'Fill in the following info to create a new subscription plan'
                )}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            id='subscription-form'
            onSubmit={form.handleSubmit(onSubmit)}
            className={sideDrawerFormClassName()}
          >
            {/* Basic Info */}
            <SideDrawerSection>
              <h3 className='flex items-center gap-2 text-sm font-medium'>
                <IconBadge tone='info' size='xs'>
                  <Settings2 />
                </IconBadge>
                {t('Basic Info')}
              </h3>

              <FormField
                control={form.control}
                name='plan_type'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Plan type')}</FormLabel>
                    <Select
                      onValueChange={(value) => {
                        field.onChange(value)
                        if (value === 'concurrency_day_pass') {
                          form.setValue('duration_unit', 'day', {
                            shouldDirty: true,
                          })
                          form.setValue('duration_value', 1, {
                            shouldDirty: true,
                          })
                          form.setValue('quota_reset_period', 'never', {
                            shouldDirty: true,
                          })
                          form.setValue('total_amount', 0, {
                            shouldDirty: true,
                          })
                          form.setValue('upgrade_group', '', {
                            shouldDirty: true,
                          })
                          form.setValue('downgrade_group', '', {
                            shouldDirty: true,
                          })
                        }
                      }}
                      value={field.value || 'standard'}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue>{selectedPlanTypeLabel}</SelectValue>
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value='standard'>
                          {t('Quota plan (standard)')}
                        </SelectItem>
                        <SelectItem value='priority_pass'>
                          {t('Priority pass')}
                        </SelectItem>
                        <SelectItem value='metered_token'>
                          {t('Metered token plan')}
                        </SelectItem>
                        <SelectItem value='concurrency_day_pass'>
                          {t('Concurrency day pass')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {selectedPlanTypeDescription}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {isMeteredToken && (
                <div className='bg-muted/40 grid gap-3 rounded-lg border p-3'>
                  <FormField
                    control={form.control}
                    name='meter_group'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Metered group')}</FormLabel>
                        <FormControl>
                          <Combobox
                            options={groupOptions.map((group) => ({
                              label: group,
                              value: group,
                            }))}
                            allowCustomValue
                            value={field.value || ''}
                            onValueChange={(value) =>
                              field.onChange(value ?? '')
                            }
                            placeholder={t('Search group…')}
                            searchPlaceholder={t('Search group…')}
                            emptyText={t('No group found')}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='meter_models'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t('Metered models (comma separated)')}
                        </FormLabel>
                        <FormControl>
                          <div className='space-y-2'>
                            <Input
                              value={meterModelSearch}
                              onChange={(e) =>
                                setMeterModelSearch(e.target.value)
                              }
                              placeholder={t('Search models in this group')}
                            />
                            <div className='flex max-h-36 flex-wrap gap-1.5 overflow-y-auto rounded-lg border p-2'>
                              {filteredMeterModels.length === 0 ? (
                                <span className='text-muted-foreground text-xs'>
                                  {t('No models in this group')}
                                </span>
                              ) : (
                                filteredMeterModels.map((name) => {
                                  const selected = (watchedMeterModels || '')
                                    .split(',')
                                    .map((item) => item.trim())
                                    .filter(Boolean)
                                    .includes(name)
                                  return (
                                    <button
                                      key={name}
                                      type='button'
                                      onClick={() => {
                                        const values = new Set(
                                          (watchedMeterModels || '')
                                            .split(',')
                                            .map((item) => item.trim())
                                            .filter(Boolean)
                                        )
                                        if (values.has(name)) {
                                          values.delete(name)
                                        } else {
                                          values.add(name)
                                        }
                                        field.onChange([...values].join(', '))
                                      }}
                                      className={cn(
                                        'rounded-full border px-2.5 py-1 text-xs transition-colors',
                                        selected
                                          ? 'bg-primary text-primary-foreground border-primary'
                                          : 'bg-muted/40 text-muted-foreground hover:text-foreground'
                                      )}
                                    >
                                      {name}
                                    </button>
                                  )
                                })
                              )}
                            </div>
                            {Boolean(watchedMeterModels) && (
                              <div className='text-muted-foreground text-xs'>
                                {t('Selected')}: {watchedMeterModels}
                              </div>
                            )}
                          </div>
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Only requests matching both group and model use this plan.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='meter_token_total'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Metered token total')}</FormLabel>
                        <FormControl>
                          <Input type='number' min='0' {...field} />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Weighted tokens available in this subscription period.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              )}

              {isConcurrencyDayPass && (
                <div className='bg-muted/40 grid gap-3 rounded-lg border p-3'>
                  <FormField
                    control={form.control}
                    name='concurrency_group'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Dedicated group')}</FormLabel>
                        <FormControl>
                          <Combobox
                            options={groupOptions.map((group) => ({
                              label: group,
                              value: group,
                            }))}
                            allowCustomValue
                            value={field.value || ''}
                            onValueChange={(value) =>
                              field.onChange(value ?? '')
                            }
                            placeholder={t('Search group…')}
                            searchPlaceholder={t('Search group…')}
                            emptyText={t('No group found')}
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'The group must already exist in GroupRatio. Active passes unlock this group dynamically without changing the user group.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                    <FormField
                      control={form.control}
                      name='concurrency_per_unit'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Slots per unit')}</FormLabel>
                          <FormControl>
                            <Input
                              type='number'
                              min={1}
                              max={1000}
                              {...field}
                              onChange={(e) =>
                                field.onChange(
                                  Number.parseInt(e.target.value, 10) || 1
                                )
                              }
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Concurrent requests granted per purchased quantity unit.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name='max_quantity_per_order'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Max quantity per order')}</FormLabel>
                          <FormControl>
                            <Input
                              type='number'
                              min={1}
                              max={1000}
                              {...field}
                              onChange={(e) =>
                                field.onChange(
                                  Number.parseInt(e.target.value, 10) || 1
                                )
                              }
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Maximum number of units a user can buy in one order.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                  <FormField
                    control={form.control}
                    name='max_purchase_per_user'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Purchase Limit')}</FormLabel>
                        <FormControl>
                          <Input
                            type='number'
                            min={0}
                            {...field}
                            onChange={(e) =>
                              field.onChange(
                                Number.parseInt(e.target.value, 10) || 0
                              )
                            }
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            '0 means unlimited. For day passes, only currently active passes count.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              )}

              <FormField
                control={form.control}
                name='title'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Plan Title')}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder={t('e.g. Basic Plan')} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='subtitle'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Plan Subtitle')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        placeholder={t('e.g. Suitable for light usage')}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='price_amount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Plan Price')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          step='0.01'
                          min={0}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseFloat(e.target.value) || 0
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Amount the user pays to purchase this plan; the actual currency depends on the payment gateway.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className='sm:col-span-2'>
                  <p className='text-sm font-medium'>
                    {t('Price by payment method')}
                  </p>
                  <p className='text-muted-foreground mt-1 text-xs'>
                    {t(
                      'Optional. Set a different price per online payment method (e.g. WeChat/Alipay cheaper than balance). Balance payment always uses the plan price above.'
                    )}
                  </p>
                  <div className='mt-2 grid gap-2 sm:grid-cols-2'>
                    {epayMethods.length === 0 ? (
                      <p className='text-muted-foreground text-xs'>
                        {t('No online payment method is enabled.')}
                      </p>
                    ) : (
                      epayMethods.map((method) => (
                        <div
                          key={method.type}
                          className='flex items-center gap-2'
                        >
                          <span className='text-muted-foreground w-20 shrink-0 truncate text-xs'>
                            {method.name || method.type}
                          </span>
                          <Input
                            type='number'
                            step='0.01'
                            min={0}
                            value={priceOverrides[method.type] ?? ''}
                            placeholder={t('Same as plan price')}
                            onChange={(event) =>
                              setPriceOverrides((prev) => ({
                                ...prev,
                                [method.type]: event.target.value,
                              }))
                            }
                            aria-label={`${t('Price by payment method')} - ${
                              method.name || method.type
                            }`}
                          />
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {!isMeteredToken && !isConcurrencyDayPass && (
                  <FormField
                    control={form.control}
                    name='total_amount'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t('Quota ({{currency}})', {
                            currency: currencyLabel,
                          })}
                        </FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            type='number'
                            min={0}
                            step={tokensOnly ? 1 : 0.01}
                            placeholder={
                              tokensOnly
                                ? t('Enter quota in tokens')
                                : t('Enter quota in {{currency}}', {
                                    currency: currencyLabel,
                                  })
                            }
                            onChange={(e) =>
                              field.onChange(
                                Number.parseFloat(e.target.value) || 0
                              )
                            }
                          />
                        </FormControl>
                        <FormDescription>
                          {isPriorityPass
                            ? t(
                                'Quota included in the plan, usable per billing period. 0 means unlimited, just like other plans; any positive amount (e.g. 0.01) sets a real quota limit. Priority passes additionally grant queue priority.'
                              )
                            : t(
                                'Total quota included in the plan, usable per billing period. 0 means unlimited.'
                              )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

                {isPriorityPass && (
                  <FormField
                    control={form.control}
                    name='priority_enabled'
                    render={({ field }) => (
                      <FormItem className='flex flex-row items-center justify-between rounded-lg border p-3'>
                        <div className='space-y-0.5'>
                          <FormLabel>{t('Enable queue priority')}</FormLabel>
                          <FormDescription>
                            {t(
                              'When off, this pass plan stays purchasable but grants no priority.'
                            )}
                          </FormDescription>
                        </div>
                        <FormControl>
                          <Switch
                            checked={field.value !== false}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                )}
              </div>

              {!isMeteredToken && !isConcurrencyDayPass && (
                <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                  <FormField
                    control={form.control}
                    name='upgrade_group'
                    render={({ field }) => (
                      <FormItem
                        className={isPriorityPass ? 'hidden' : undefined}
                      >
                        <FormLabel>{t('Upgrade Group')}</FormLabel>
                        <FormControl>
                          <Combobox
                            options={[
                              { value: '__none__', label: t('No Upgrade') },
                              ...groupOptions.map((g) => ({
                                value: g,
                                label: g,
                              })),
                            ]}
                            onValueChange={(v) =>
                              field.onChange(v === '__none__' ? '' : v)
                            }
                            value={field.value || ''}
                            className='w-full'
                            placeholder={t('No Upgrade')}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name='downgrade_group'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Downgrade Group')}</FormLabel>
                        <FormControl>
                          <Combobox
                            options={[
                              {
                                value: '__none__',
                                label: t('Downgrade to pre-purchase group'),
                              },
                              ...groupOptions.map((g) => ({
                                value: g,
                                label: g,
                              })),
                            ]}
                            onValueChange={(v) =>
                              field.onChange(v === '__none__' ? '' : v)
                            }
                            value={field.value || ''}
                            className='w-full'
                            placeholder={t('Downgrade to pre-purchase group')}
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Downgrade to this group after the subscription expires'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name='max_purchase_per_user'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Purchase Limit')}</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            type='number'
                            min={0}
                            onChange={(e) =>
                              field.onChange(
                                Number.parseInt(e.target.value, 10) || 0
                              )
                            }
                          />
                        </FormControl>
                        <FormDescription>
                          {t('0 means unlimited')}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              )}

              <FormItem className='space-y-2'>
                <div className='flex items-start justify-between gap-3'>
                  <div className='space-y-0.5'>
                    <FormLabel>{t('Purchase eligibility rules')}</FormLabel>
                  </div>
                  <div className='flex shrink-0 items-center gap-2'>
                    <Select
                      items={[
                        { value: 'all', label: t('Match all') },
                        { value: 'any', label: t('Match any') },
                      ]}
                      value={form.watch('purchase_eligibility_match') ?? 'all'}
                      onValueChange={(value) =>
                        form.setValue(
                          'purchase_eligibility_match',
                          value === 'any' ? 'any' : 'all',
                          { shouldDirty: true }
                        )
                      }
                    >
                      <SelectTrigger className='h-8 w-32 text-xs'>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value='all'>{t('Match all')}</SelectItem>
                        <SelectItem value='any'>{t('Match any')}</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='shrink-0'
                      onClick={addEligibilityRule}
                    >
                      <Plus className='size-4' />
                      {t('Add rule')}
                    </Button>
                  </div>
                </div>

                {eligibilityRules.length === 0 ? (
                  <p className='text-muted-foreground text-xs'>
                    {t('No rules. Everyone can buy this plan.')}
                  </p>
                ) : (
                  <div className='space-y-3'>
                    {eligibilityRules.map((rule, index) => (
                      <div
                        // eslint-disable-next-line react/no-array-index-key -- rules are an ordered, locally edited list without stable ids
                        key={`${rule.type}-${index}`}
                        className='bg-muted/30 space-y-2.5 rounded-xl border p-3'
                      >
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='text-muted-foreground w-16 shrink-0 text-xs'>
                            {t('Metric')}
                          </span>
                          <Select
                            items={eligibilityRuleTypes.map((type) => ({
                              value: type,
                              label: eligibilityRuleLabel(type),
                            }))}
                            value={rule.type}
                            onValueChange={(value) => {
                              if (!value) return
                              updateEligibilityRule(index, {
                                type: value as PurchaseEligibilityRule['type'],
                              })
                            }}
                          >
                            <SelectTrigger className='h-8 w-52 text-xs'>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {eligibilityRuleTypes.map((type) => (
                                <SelectItem key={type} value={type}>
                                  {eligibilityRuleLabel(type)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>

                          {GROUP_SCOPED_RULE_TYPES.includes(rule.type) && (
                            <Select
                              value={rule.group || ''}
                              onValueChange={(value) =>
                                updateEligibilityRule(index, {
                                  group: value ?? '',
                                })
                              }
                            >
                              <SelectTrigger className='h-8 w-36 text-xs'>
                                <SelectValue placeholder={t('Select group')} />
                              </SelectTrigger>
                              <SelectContent>
                                {groupOptions.map((group) => (
                                  <SelectItem key={group} value={group}>
                                    {group}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}

                          {MODEL_SCOPED_RULE_TYPES.includes(rule.type) && (
                            <Input
                              placeholder={t('Model name')}
                              value={rule.model ?? ''}
                              onChange={(event) =>
                                updateEligibilityRule(index, {
                                  model: event.target.value,
                                })
                              }
                              className='h-8 w-40 text-xs'
                            />
                          )}
                        </div>

                        {WINDOWED_RULE_TYPES.includes(rule.type) && (
                          <div className='flex flex-wrap items-center gap-2'>
                            <span className='text-muted-foreground w-16 shrink-0 text-xs'>
                              {t('Time range')}
                            </span>
                            <Select
                              items={[
                                {
                                  value: 'all',
                                  label: t('eligibility_range_all'),
                                },
                                {
                                  value: 'recent',
                                  label: t('eligibility_range_recent'),
                                },
                                {
                                  value: 'week',
                                  label: t('eligibility_range_week'),
                                },
                                {
                                  value: 'month',
                                  label: t('eligibility_range_month'),
                                },
                                {
                                  value: 'custom',
                                  label: t('eligibility_range_custom'),
                                },
                              ]}
                              value={rule.range ?? 'all'}
                              onValueChange={(value) => {
                                if (!value) return
                                const nextRange = value as EligibilityRangeType
                                const patch: Partial<PurchaseEligibilityRule> =
                                  {
                                    range: nextRange,
                                  }
                                // 切到 recent 且原来没设数量时给个默认值
                                if (
                                  nextRange === 'recent' &&
                                  !(rule.window_hours ?? 0)
                                ) {
                                  patch.window_hours = 30
                                  patch.window_unit = 'day'
                                }
                                updateEligibilityRule(index, patch)
                              }}
                            >
                              <SelectTrigger className='h-8 w-44 text-xs'>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value='all'>
                                  {t('eligibility_range_all')}
                                </SelectItem>
                                <SelectItem value='recent'>
                                  {t('eligibility_range_recent')}
                                </SelectItem>
                                <SelectItem value='week'>
                                  {t('eligibility_range_week')}
                                </SelectItem>
                                <SelectItem value='month'>
                                  {t('eligibility_range_month')}
                                </SelectItem>
                                <SelectItem value='custom'>
                                  {t('eligibility_range_custom')}
                                </SelectItem>
                              </SelectContent>
                            </Select>

                            {(rule.range ?? 'all') === 'recent' && (
                              <>
                                <Input
                                  type='number'
                                  min={1}
                                  step={1}
                                  value={rule.window_hours ?? 0}
                                  onChange={(event) =>
                                    updateEligibilityRule(index, {
                                      window_hours:
                                        Number(event.target.value) || 0,
                                    })
                                  }
                                  className='h-8 w-20 text-xs'
                                />
                                <Select
                                  items={[
                                    {
                                      value: 'hour',
                                      label: t('eligibility_unit_hours'),
                                    },
                                    {
                                      value: 'day',
                                      label: t('eligibility_unit_days'),
                                    },
                                  ]}
                                  value={rule.window_unit ?? 'hour'}
                                  onValueChange={(value) => {
                                    if (!value) return
                                    updateEligibilityRule(index, {
                                      window_unit: value as 'hour' | 'day',
                                    })
                                  }}
                                >
                                  <SelectTrigger className='h-8 w-24 text-xs'>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value='hour'>
                                      {t('eligibility_unit_hours')}
                                    </SelectItem>
                                    <SelectItem value='day'>
                                      {t('eligibility_unit_days')}
                                    </SelectItem>
                                  </SelectContent>
                                </Select>
                              </>
                            )}

                            {(rule.range ?? 'all') === 'custom' && (
                              <>
                                <Input
                                  type='datetime-local'
                                  value={toLocalInput(rule.range_start)}
                                  onChange={(event) =>
                                    updateEligibilityRule(index, {
                                      range_start: fromLocalInput(
                                        event.target.value
                                      ),
                                    })
                                  }
                                  className='h-8 w-auto text-xs'
                                />
                                <span className='text-muted-foreground text-xs'>
                                  ~
                                </span>
                                <Input
                                  type='datetime-local'
                                  value={toLocalInput(rule.range_end)}
                                  onChange={(event) =>
                                    updateEligibilityRule(index, {
                                      range_end: fromLocalInput(
                                        event.target.value
                                      ),
                                    })
                                  }
                                  className='h-8 w-auto text-xs'
                                />
                              </>
                            )}
                          </div>
                        )}

                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='text-muted-foreground w-16 shrink-0 text-xs'>
                            {t('Threshold')}
                          </span>
                          <Select
                            items={[
                              { value: 'gte', label: `≥ ${t('op_gte')}` },
                              { value: 'gt', label: `> ${t('op_gt')}` },
                              { value: 'eq', label: `= ${t('op_eq')}` },
                              { value: 'lte', label: `≤ ${t('op_lte')}` },
                              { value: 'lt', label: `< ${t('op_lt')}` },
                            ]}
                            value={rule.op ?? 'gte'}
                            onValueChange={(value) => {
                              if (!value) return
                              updateEligibilityRule(index, {
                                op: value as EligibilityOperator,
                                // 用运算符时清掉区间上限
                                max: 0,
                              })
                            }}
                          >
                            <SelectTrigger className='h-8 w-20 text-xs'>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value='gte'>
                                ≥ {t('op_gte')}
                              </SelectItem>
                              <SelectItem value='gt'>
                                &gt; {t('op_gt')}
                              </SelectItem>
                              <SelectItem value='eq'>= {t('op_eq')}</SelectItem>
                              <SelectItem value='lte'>
                                ≤ {t('op_lte')}
                              </SelectItem>
                              <SelectItem value='lt'>
                                &lt; {t('op_lt')}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                          <Input
                            type='number'
                            min={0}
                            step={isMoneyRule(rule.type) ? 0.01 : 1}
                            value={rule.min}
                            onChange={(event) =>
                              updateEligibilityRule(index, {
                                min: Number(event.target.value) || 0,
                              })
                            }
                            className='h-8 w-28 text-xs'
                          />
                          <span className='text-muted-foreground text-xs'>
                            {eligibilityUnitLabel(rule.type)}
                          </span>

                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            className='ml-auto h-8 px-2'
                            onClick={() => removeEligibilityRule(index)}
                            aria-label={t('Remove rule')}
                          >
                            <Trash2 className='size-4' />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </FormItem>

              <FormField
                control={form.control}
                name='sort_order'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Sort Order')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        type='number'
                        onChange={(e) =>
                          field.onChange(
                            Number.parseInt(e.target.value, 10) || 0
                          )
                        }
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className='flex flex-col gap-3'>
                <FormField
                  control={form.control}
                  name='enabled'
                  render={({ field }) => (
                    <FormItem className={sideDrawerSwitchItemClassName()}>
                      <FormLabel className='!mt-0'>
                        {t('Enabled Status')}
                      </FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='allow_balance_pay'
                  render={({ field }) => (
                    <FormItem className={sideDrawerSwitchItemClassName()}>
                      <FormLabel className='!mt-0'>
                        {t('Allow balance redemption')}
                      </FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />

                {!isMeteredToken && !isConcurrencyDayPass && (
                  <FormField
                    control={form.control}
                    name='allow_wallet_overflow'
                    render={({ field }) => (
                      <FormItem className={sideDrawerSwitchItemClassName()}>
                        <FormLabel className='!mt-0'>
                          {t('Allow wallet balance after quota used up')}
                        </FormLabel>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                )}
              </div>
            </SideDrawerSection>

            {/* Duration Settings */}
            <SideDrawerSection>
              <h3 className='flex items-center gap-2 text-sm font-medium'>
                <IconBadge tone='chart-4' size='xs'>
                  <CalendarClock />
                </IconBadge>
                {t('Duration Settings')}
              </h3>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='duration_unit'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Duration Unit')}</FormLabel>
                      <Select
                        items={durationUnitOpts.map((o) => ({
                          value: o.value,
                          label: o.label,
                        }))}
                        onValueChange={field.onChange}
                        value={field.value}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent alignItemWithTrigger={false}>
                          <SelectGroup>
                            {durationUnitOpts.map((o) => (
                              <SelectItem key={o.value} value={o.value}>
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {durationUnit === 'custom' ? (
                  <FormField
                    control={form.control}
                    name='custom_seconds'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Custom Seconds')}</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            type='number'
                            min={1}
                            onChange={(e) =>
                              field.onChange(
                                Number.parseInt(e.target.value, 10) || 0
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ) : (
                  <FormField
                    control={form.control}
                    name='duration_value'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Duration Value')}</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            type='number'
                            min={1}
                            onChange={(e) =>
                              field.onChange(
                                Number.parseInt(e.target.value, 10) || 0
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </div>
            </SideDrawerSection>

            {/* Quota Reset */}
            {!isMeteredToken && !isConcurrencyDayPass && (
              <SideDrawerSection>
                <h3 className='flex items-center gap-2 text-sm font-medium'>
                  <IconBadge tone='success' size='xs'>
                    <RefreshCw />
                  </IconBadge>
                  {t('Quota Reset')}
                </h3>

                <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                  <FormField
                    control={form.control}
                    name='quota_reset_period'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Reset Cycle')}</FormLabel>
                        <Select
                          items={resetPeriodOpts.map((o) => ({
                            value: o.value,
                            label: o.label,
                          }))}
                          onValueChange={field.onChange}
                          value={field.value}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent alignItemWithTrigger={false}>
                            <SelectGroup>
                              {resetPeriodOpts.map((o) => (
                                <SelectItem key={o.value} value={o.value}>
                                  {o.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name='quota_reset_custom_seconds'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Custom Seconds')}</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            type='number'
                            min={0}
                            disabled={resetPeriod !== 'custom'}
                            onChange={(e) =>
                              field.onChange(
                                Number.parseInt(e.target.value, 10) || 0
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </SideDrawerSection>
            )}

            {/* Payment Config */}
            <SideDrawerSection>
              <h3 className='flex items-center gap-2 text-sm font-medium'>
                <IconBadge tone='warning' size='xs'>
                  <CreditCard />
                </IconBadge>
                {t('Third-party Payment Config')}
              </h3>

              <FormField
                control={form.control}
                name='stripe_price_id'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Stripe Price ID</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder='price_...' />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='creem_product_id'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Creem Product ID</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder='prod_...' />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='waffo_pancake_product_id'
                render={({ field }) => {
                  // Raw-ID fallback for IDs not yet in the catalog.
                  const items = pancakeProducts.map((p) => ({
                    value: p.id,
                    label: `${p.name} (${p.id})`,
                  }))
                  if (
                    field.value &&
                    !pancakeProducts.some((p) => p.id === field.value)
                  ) {
                    items.push({ value: field.value, label: field.value })
                  }
                  return (
                    <FormItem>
                      <FormLabel>Waffo Pancake Product ID</FormLabel>
                      <div className='flex gap-2'>
                        <Combobox
                          options={items}
                          value={field.value || ''}
                          onValueChange={(v) => field.onChange(v)}
                          disabled={items.length === 0}
                          className='w-full flex-1'
                          placeholder={t('Select a product')}
                        />
                        <Button
                          type='button'
                          variant='outline'
                          onClick={handleCreatePancakeProduct}
                          disabled={
                            creatingPancakeProduct || !pancakeCreateReady
                          }
                          className='shrink-0'
                        >
                          {creatingPancakeProduct
                            ? t('Creating...')
                            : `+ ${t('Create')}`}
                        </Button>
                      </div>
                      <FormDescription>
                        {t(
                          'Creates a Pancake product in the saved store using this plan’s title and price. Requires Waffo Pancake to be fully configured in Payment settings first.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )
                }}
              />
            </SideDrawerSection>
          </form>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose render={<Button variant='outline' />}>
            {t('Close')}
          </SheetClose>
          <Button
            form='subscription-form'
            type='submit'
            disabled={isSubmitting}
          >
            {isSubmitting ? t('Saving...') : t('Save changes')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
