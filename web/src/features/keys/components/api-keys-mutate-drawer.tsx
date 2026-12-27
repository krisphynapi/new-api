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
  ArrowLeftRight,
  ChevronDown,
  KeyRound,
  Settings2,
  Trash2,
  WalletCards,
} from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { useForm, type SubmitErrorHandler } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { DateTimePicker } from '@/components/datetime-picker'
import {
  SideDrawerSection,
  SideDrawerSectionHeader,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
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
import { Textarea } from '@/components/ui/textarea'
import { useApiInfo } from '@/features/dashboard/hooks/use-status-data'
import { useStatus } from '@/hooks/use-status'
import { getUserModels, getUserGroups } from '@/lib/api'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import {
  defaultGroupCategorySetting,
  parseGroupCategorySetting,
} from '@/lib/group-categories'
import {
  buildGroupCategorySections,
  UNCATEGORIZED_SECTION_ID,
} from '@/lib/group-category-sections'
import { handleServerError } from '@/lib/handle-server-error'
import {
  requireServerSuccess,
  translateServerText,
} from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  createApiKey,
  updateApiKey,
  getApiKey,
  getTokenAutoGroups,
} from '../api'
import { ERROR_MESSAGES, SUCCESS_MESSAGES } from '../constants'
import {
  getApiKeyFormSchema,
  type ApiKeyFormValues,
  getApiKeyFormDefaultValues,
  transformFormDataToPayload,
  transformApiKeyToFormDefaults,
  PROTOCOL_RULE_OPTIONS,
  PROTOCOL_CONVERSION_RULE_LIMIT,
  type ProtocolConversionRule,
} from '../lib'
import type { ApiKey } from '../types'
import type { ApiKeyGroupOption } from './api-key-group-combobox'
import { ApiKeyGroupsSelector } from './api-key-groups-selector'
import { ApiKeyMonitorSection } from './api-key-monitor-section'
import { useApiKeys } from './api-keys-provider'

type ApiKeyMutateDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: ApiKey
}

function CreateKeyApiAddressPicker() {
  const { t } = useTranslation()
  const labelId = useId()
  const { items } = useApiInfo()
  const [selectedUrl, setSelectedUrl] = useState<string | null>(null)
  const address = items.find((item) => item.url === selectedUrl) ?? items[0]
  if (!address) return null

  return (
    <div className='space-y-2'>
      <Label id={labelId}>{t('API Addresses')}</Label>
      <div className='flex items-center gap-2'>
        <Select value={address.url} onValueChange={setSelectedUrl}>
          <SelectTrigger aria-labelledby={labelId} className='min-w-0 flex-1'>
            <SelectValue>{address.route}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.url} value={item.url}>
                {item.route}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <CopyButton value={address.url} tooltip={t('Copy API URL')} />
      </div>
      <code className='text-muted-foreground block text-xs break-all'>
        {address.url}
      </code>
    </div>
  )
}

function ProtocolConversionRuleSelect(props: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  disabledValues?: string[]
}) {
  return (
    <Select
      value={props.value}
      onValueChange={(value) => {
        if (value !== null) props.onChange(value)
      }}
    >
      <SelectTrigger className='w-full'>
        <SelectValue placeholder={props.placeholder} />
      </SelectTrigger>
      <SelectContent>
        {PROTOCOL_RULE_OPTIONS.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={props.disabledValues?.includes(option.value)}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function ProtocolConversionRulesField(props: {
  value: ProtocolConversionRule[]
  onChange: (rules: ProtocolConversionRule[]) => void
}) {
  const { t } = useTranslation()
  const [newFrom, setNewFrom] = useState('')
  const [newTo, setNewTo] = useState('')
  const value = props.value
  const onChange = props.onChange

  const usedSources = value.map((rule) => rule.from)
  const canAdd =
    newFrom !== '' &&
    newTo !== '' &&
    newFrom !== newTo &&
    !usedSources.includes(newFrom) &&
    value.length < PROTOCOL_CONVERSION_RULE_LIMIT

  const addRule = () => {
    if (!canAdd) return
    onChange([...value, { from: newFrom, to: newTo }])
    setNewFrom('')
    setNewTo('')
  }

  const updateRule = (
    index: number,
    patch: Partial<ProtocolConversionRule>
  ) => {
    const next = value.map((rule, i) =>
      i === index ? { ...rule, ...patch } : rule
    )
    onChange(next)
  }

  const removeRule = (index: number) => {
    onChange(value.filter((_, i) => i !== index))
  }

  return (
    <div className='space-y-2'>
      {value.length === 0 ? (
        <p className='text-muted-foreground text-xs'>
          {t('No conversion rules configured')}
        </p>
      ) : (
        value.map((rule, index) => (
          <div key={rule.from} className='flex items-center gap-2'>
            <ProtocolConversionRuleSelect
              value={rule.from}
              disabledValues={[
                rule.to,
                ...usedSources.filter((source) => source !== rule.from),
              ]}
              onChange={(from) => updateRule(index, { from })}
              placeholder={t('Source protocol')}
            />
            <span className='text-muted-foreground shrink-0 text-xs'>→</span>
            <ProtocolConversionRuleSelect
              value={rule.to}
              disabledValues={[rule.from]}
              onChange={(to) => updateRule(index, { to })}
              placeholder={t('Target protocol')}
            />
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='shrink-0'
              onClick={() => removeRule(index)}
              aria-label={t('Remove rule')}
            >
              <Trash2 className='size-4' />
            </Button>
          </div>
        ))
      )}
      <div className='flex items-center gap-2'>
        <ProtocolConversionRuleSelect
          value={newFrom}
          onChange={setNewFrom}
          placeholder={t('Source protocol')}
          disabledValues={
            value.length >= PROTOCOL_CONVERSION_RULE_LIMIT
              ? PROTOCOL_RULE_OPTIONS.map((o) => o.value)
              : usedSources
          }
        />
        <span className='text-muted-foreground shrink-0 text-xs'>→</span>
        <ProtocolConversionRuleSelect
          value={newTo}
          disabledValues={[newFrom]}
          onChange={setNewTo}
          placeholder={t('Target protocol')}
        />
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='shrink-0'
          onClick={addRule}
          disabled={!canAdd}
        >
          {t('Add rule')}
        </Button>
      </div>
    </div>
  )
}

export function ApiKeysMutateDrawer({
  open,
  onOpenChange,
  currentRow,
}: ApiKeyMutateDrawerProps) {
  const { t } = useTranslation()
  const isUpdate = !!currentRow
  const currentRowId = currentRow?.id
  const { triggerRefresh } = useApiKeys()
  const { status, loading: statusLoading } = useStatus()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [monitorOpen, setMonitorOpen] = useState(false)
  const [initializedTarget, setInitializedTarget] = useState<string | null>(
    null
  )
  const defaultUseAutoGroup = status?.default_use_auto_group === true

  // Fetch models
  const { data: modelsData } = useQuery({
    queryKey: ['user-models'],
    queryFn: async () => requireServerSuccess(await getUserModels()),
    enabled: open,
    staleTime: 0,
  })

  // Fetch groups
  const {
    data: groupsData,
    isFetched: groupsFetched,
    isFetching: groupsFetching,
  } = useQuery({
    queryKey: ['user-groups'],
    queryFn: async () => requireServerSuccess(await getUserGroups()),
    enabled: open,
    staleTime: 0,
  })

  const {
    data: apiKeyData,
    isFetched: apiKeyFetched,
    isFetching: apiKeyFetching,
  } = useQuery({
    queryKey: ['api-key', currentRowId],
    queryFn: async () =>
      requireServerSuccess(await getApiKey(currentRowId ?? 0)),
    enabled: open && isUpdate && currentRowId !== undefined,
    staleTime: 0,
  })

  const {
    data: autoGroupsData,
    isFetched: autoGroupsFetched,
    isFetching: autoGroupsFetching,
  } = useQuery({
    queryKey: ['token-auto-groups'],
    queryFn: async () => requireServerSuccess(await getTokenAutoGroups()),
    enabled: open,
    staleTime: 0,
  })

  const models = modelsData?.data || []
  const groups = useMemo<ApiKeyGroupOption[]>(
    () =>
      Object.entries(groupsData?.data || {}).map(([key, info]) => ({
        value: key,
        label: key,
        desc: info.desc ? translateServerText(t, info.desc) : key,
        ratio: info.ratio,
      })),
    [groupsData, t]
  )
  const groupCategories = useMemo(
    () =>
      parseGroupCategorySetting(
        groupsData?.group_categories ?? defaultGroupCategorySetting()
      ),
    [groupsData]
  )
  const hasConfiguredGroupCategories = useMemo(() => {
    const selectableGroups = groups
      .filter((group) => group.value !== 'auto')
      .map((group) => group.value)
    return buildGroupCategorySections(
      selectableGroups,
      groupCategories,
      t('Uncategorized')
    ).some((section) => section.id !== UNCATEGORIZED_SECTION_ID)
  }, [groupCategories, groups, t])
  const backendHasAuto = groups.some((g) => g.value === 'auto')
  const availableAutoGroupNames = useMemo(
    () => groups.filter((group) => group.value !== 'auto').map((g) => g.value),
    [groups]
  )
  const maxAutoGroups =
    Number.isInteger(autoGroupsData?.data?.max_count) &&
    Number(autoGroupsData?.data?.max_count) > 0
      ? Number(autoGroupsData?.data?.max_count)
      : 5
  const schema = useMemo(
    () => getApiKeyFormSchema(t, maxAutoGroups),
    [t, maxAutoGroups]
  )

  const form = useForm<ApiKeyFormValues>({
    resolver: zodResolver(schema),
    defaultValues: getApiKeyFormDefaultValues(defaultUseAutoGroup),
  })

  // Load existing data when updating
  useEffect(() => {
    if (!open) {
      setMonitorOpen(false)
      form.reset(
        getApiKeyFormDefaultValues(defaultUseAutoGroup && backendHasAuto)
      )
      setInitializedTarget(null)
      return
    }
    if (
      !groupsFetched ||
      groupsFetching ||
      !autoGroupsFetched ||
      autoGroupsFetching
    ) {
      return
    }
    if (isUpdate && (!apiKeyFetched || apiKeyFetching)) return
    if (!isUpdate && statusLoading) return

    const target = isUpdate && currentRow ? `update:${currentRow.id}` : 'create'
    if (initializedTarget === target) return
    if (isUpdate && currentRow) {
      if (apiKeyData?.success && apiKeyData.data) {
        form.reset(
          transformApiKeyToFormDefaults(
            apiKeyData.data,
            availableAutoGroupNames,
            maxAutoGroups
          )
        )
        setInitializedTarget(target)
      }
    } else {
      form.reset(
        getApiKeyFormDefaultValues(defaultUseAutoGroup && backendHasAuto)
      )
      setInitializedTarget(target)
    }
  }, [
    open,
    isUpdate,
    currentRow,
    form,
    defaultUseAutoGroup,
    statusLoading,
    backendHasAuto,
    groupsFetched,
    groupsFetching,
    autoGroupsFetched,
    autoGroupsFetching,
    apiKeyData,
    apiKeyFetched,
    apiKeyFetching,
    availableAutoGroupNames,
    maxAutoGroups,
    initializedTarget,
  ])

  const formTarget =
    isUpdate && currentRow ? `update:${currentRow.id}` : 'create'
  const isFormInitialized = initializedTarget === formTarget
  const selectedGroup = form.watch('group')
  const autoGroupsMode = form.watch('auto_groups_mode')
  const autoGroups = form.watch('auto_groups')

  // Correct group after groups load: if the form value is not in available groups, fall back
  useEffect(() => {
    if (groups.length === 0) return
    const currentGroup = selectedGroup
    // spec236：多分组令牌内部用 'auto' + auto_groups 表达（见 applySelectedGroups），
    // 'auto' 不是真实分组名，不能在这里被当成非法值回退掉，否则会清空已选分组。
    if (currentGroup === 'auto') return
    if (currentGroup && !groups.some((g) => g.value === currentGroup)) {
      const fallback =
        groups.find((g) => g.value === 'default')?.value ??
        groups[0]?.value ??
        ''
      form.setValue('group', fallback)
      if (currentGroup === 'auto') {
        form.setValue('auto_groups', [])
        form.setValue('auto_groups_mode', 'inherit')
        form.setValue('cross_group_retry', false)
      }
    }
  }, [groups, form, selectedGroup])

  const selectedGroups = useMemo(() => {
    if (!selectedGroup) return []
    if (selectedGroup === 'auto') {
      return autoGroupsMode === 'custom' ? autoGroups : []
    }
    return [selectedGroup]
  }, [selectedGroup, autoGroupsMode, autoGroups])

  // spec234：多分组令牌在存储层复用「auto + auto_groups」机制，
  // 单分组保持原样，多分组时开启跨分组回退。
  const applySelectedGroups = (groups: string[]) => {
    const limit = maxAutoGroups
    const next = groups
      .filter((group) => group && group !== 'auto')
      .slice(0, limit)
    if (next.length === 0) {
      form.setValue('group', '', { shouldDirty: true, shouldValidate: true })
      form.setValue('auto_groups', [], { shouldDirty: true })
      form.setValue('auto_groups_mode', 'inherit', { shouldDirty: true })
      form.setValue('cross_group_retry', false, { shouldDirty: true })
      return
    }
    if (next.length === 1) {
      form.setValue('group', next[0], {
        shouldDirty: true,
        shouldValidate: true,
      })
      form.setValue('auto_groups', [], { shouldDirty: true })
      form.setValue('auto_groups_mode', 'inherit', { shouldDirty: true })
      form.setValue('cross_group_retry', false, { shouldDirty: true })
      return
    }
    form.setValue('group', 'auto', { shouldDirty: true, shouldValidate: true })
    form.setValue('auto_groups', next, {
      shouldDirty: true,
      shouldValidate: true,
    })
    form.setValue('auto_groups_mode', 'custom', { shouldDirty: true })
    form.setValue('cross_group_retry', true, { shouldDirty: true })
  }

  const onSubmit = async (data: ApiKeyFormValues) => {
    setIsSubmitting(true)
    try {
      const basePayload = transformFormDataToPayload(data)

      if (isUpdate && currentRow) {
        const result = await updateApiKey({
          ...basePayload,
          id: currentRow.id,
        })
        if (result.success) {
          toast.success(t(SUCCESS_MESSAGES.API_KEY_UPDATED))
          onOpenChange(false)
          triggerRefresh()
        } else {
          handleServerError(result, t(ERROR_MESSAGES.UPDATE_FAILED))
        }
      } else {
        // Create mode - handle batch creation
        const count = data.tokenCount || 1
        let successCount = 0

        for (let i = 0; i < count; i++) {
          const result = await createApiKey({
            ...basePayload,
            name:
              i === 0 && data.name
                ? data.name
                : `${data.name || 'default'}-${Math.random().toString(36).slice(2, 8)}`,
          })
          if (result.success) {
            successCount++
          } else {
            handleServerError(result, t(ERROR_MESSAGES.CREATE_FAILED))
            break
          }
        }

        if (successCount > 0) {
          toast.success(
            t('Successfully created {{count}} API Key(s)', {
              count: successCount,
            })
          )
          onOpenChange(false)
          triggerRefresh()
        }
      }
    } catch (error) {
      handleServerError(error, t(ERROR_MESSAGES.UNEXPECTED))
    } finally {
      setIsSubmitting(false)
    }
  }

  const onInvalid: SubmitErrorHandler<ApiKeyFormValues> = (errors) => {
    if (errors.monitor_config) setMonitorOpen(true)
    toast.error(t('Please fix the highlighted fields before saving'))
  }

  const handleSetExpiry = (months: number, days: number, hours: number) => {
    if (months === 0 && days === 0 && hours === 0) {
      form.setValue('expired_time', null)
      return
    }

    const now = new Date()
    now.setMonth(now.getMonth() + months)
    now.setDate(now.getDate() + days)
    now.setHours(now.getHours() + hours)

    form.setValue('expired_time', now)
  }

  const { meta: currencyMeta } = getCurrencyDisplay()
  const currencyLabel = getCurrencyLabel()
  const tokensOnly = currencyMeta.kind === 'tokens'
  const quotaLabel = t('Quota ({{currency}})', { currency: currencyLabel })
  const quotaPlaceholder = tokensOnly
    ? t('Enter quota in tokens')
    : t('Enter quota in {{currency}}', { currency: currencyLabel })
  const unlimitedQuota = form.watch('unlimited_quota')

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className={sideDrawerContentClassName('max-w-none sm:!max-w-[620px]')}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isUpdate ? t('Update API Key') : t('Create API Key')}
          </SheetTitle>
          <SheetDescription>
            {isUpdate
              ? t('Update the API key by providing necessary info.')
              : t('Add a new API key by providing necessary info.')}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            id='api-key-form'
            onSubmit={form.handleSubmit(onSubmit, onInvalid)}
            aria-busy={!isFormInitialized}
            inert={!isFormInitialized || isSubmitting ? true : undefined}
            className={sideDrawerFormClassName('gap-5')}
          >
            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Basic Information')}
                description={t('Set API key basic information')}
                icon={<KeyRound className='size-4' />}
                iconTone='info'
              />
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Name')}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder={t('Enter a name')} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {!isUpdate && open && <CreateKeyApiAddressPicker />}

              <FormField
                control={form.control}
                name='group'
                render={() => (
                  <FormItem className='gap-2.5'>
                    <FormLabel>
                      {hasConfiguredGroupCategories ? t('Vendor') : t('Groups')}
                    </FormLabel>
                    <FormControl>
                      <ApiKeyGroupsSelector
                        options={groups}
                        value={selectedGroups}
                        maxCount={maxAutoGroups}
                        groupCategories={groupCategories}
                        onChange={applySelectedGroups}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {selectedGroup === 'auto' ? (
                <>
                  <FormField
                    control={form.control}
                    name='cross_group_retry'
                    render={({ field }) => (
                      <FormItem className={sideDrawerSwitchItemClassName()}>
                        <div className='flex flex-col gap-0.5'>
                          <FormLabel className='text-sm'>
                            {t('Cross-group retry')}
                          </FormLabel>
                          <FormDescription className='text-xs'>
                            {t(
                              'If no channel is available before an upstream request, continue to the next group. After an upstream request fails, groups change only when this is enabled.'
                            )}
                          </FormDescription>
                        </div>
                        <FormControl>
                          <Switch
                            checked={field.value ?? false}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='allow_rice_fallback'
                    render={({ field }) => (
                      <FormItem className={sideDrawerSwitchItemClassName()}>
                        <div className='flex flex-col gap-0.5'>
                          <FormLabel className='text-sm'>
                            {t('Allow wallet billing after Rice retries')}
                          </FormLabel>
                          <FormDescription className='text-xs'>
                            {t(
                              'When routing leaves a Rice group for a paid group after an upstream failure, this key may use account quota. Disabled by default.'
                            )}
                          </FormDescription>
                        </div>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </>
              ) : null}

              <FormField
                control={form.control}
                name='expired_time'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Expiration Time')}</FormLabel>
                    <div className='grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center'>
                      <FormControl>
                        <DateTimePicker
                          value={field.value ?? undefined}
                          onChange={(date) => field.onChange(date ?? null)}
                          placeholder={t('Never expires')}
                          className='min-w-0 [&_input[type=time]]:w-24 sm:[&_input[type=time]]:w-32'
                        />
                      </FormControl>
                      <div className='grid grid-cols-4 gap-2 sm:flex'>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 0, 0)}
                        >
                          {t('Never')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(1, 0, 0)}
                        >
                          {t('1 Month')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 1, 0)}
                        >
                          {t('1 Day')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 0, 1)}
                        >
                          {t('1 Hour')}
                        </Button>
                      </div>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {!isUpdate && (
                <FormField
                  control={form.control}
                  name='tokenCount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Quantity')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          min='1'
                          placeholder={t('Number of keys to create')}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseInt(e.target.value, 10) || 1
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Create multiple API keys at once (random suffix will be added to names)'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </SideDrawerSection>

            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Quota Settings')}
                description={t('Set quota amount and limits')}
                icon={<WalletCards className='size-4' />}
                iconTone='success'
              />
              {!unlimitedQuota && (
                <FormField
                  control={form.control}
                  name='remain_quota_dollars'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{quotaLabel}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          step={tokensOnly ? 1 : 0.01}
                          placeholder={quotaPlaceholder}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseFloat(e.target.value) || 0
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {tokensOnly
                          ? t('Enter the quota amount in tokens')
                          : t('Enter the quota amount in {{currency}}', {
                              currency: currencyLabel,
                            })}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              <FormField
                control={form.control}
                name='unlimited_quota'
                render={({ field }) => (
                  <FormItem className={sideDrawerSwitchItemClassName()}>
                    <div className='flex flex-col gap-0.5'>
                      <FormLabel className='text-sm'>
                        {t('Unlimited Quota')}
                      </FormLabel>
                      <FormDescription className='text-xs'>
                        {t('Enable unlimited quota for this API key')}
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            </SideDrawerSection>

            <ApiKeyMonitorSection
              open={monitorOpen}
              onOpenChange={setMonitorOpen}
              triggeredRule={
                isUpdate
                  ? (apiKeyData?.data?.monitor_triggered_rule ??
                    currentRow?.monitor_triggered_rule ??
                    '')
                  : ''
              }
              monitorStartedAt={
                isUpdate
                  ? (apiKeyData?.data?.monitor_started_at ??
                    currentRow?.monitor_started_at)
                  : undefined
              }
              cacheSamples={
                isUpdate
                  ? (apiKeyData?.data?.monitor_runtime?.cache_samples ??
                    currentRow?.monitor_runtime?.cache_samples)
                  : undefined
              }
            />

            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Protocol Conversion')}
                description={t(
                  'Unify request protocol to improve prompt cache hit rate'
                )}
                icon={<ArrowLeftRight className='size-4' />}
                iconTone='info'
              />
              <FormField
                control={form.control}
                name='protocol_conversion_rules'
                render={({ field }) => (
                  <FormItem>
                    <div className='bg-primary/5 border-primary/20 rounded-lg border px-3 py-2.5'>
                      <p className='text-xs font-medium'>
                        {t('Recommended configuration')}
                      </p>
                      <p className='text-muted-foreground mt-1 text-xs leading-relaxed'>
                        {t(
                          'Recommended: convert GPT requests to Responses and Claude requests to Messages. A unified protocol can significantly improve prompt cache hit rates.'
                        )}
                      </p>
                    </div>
                    <FormControl>
                      <ProtocolConversionRulesField
                        value={field.value}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Convert matching requests to another protocol for this key only. Only requests already in the source protocol are converted; other protocols are left untouched.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SideDrawerSection>

            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
              <SideDrawerSection>
                <CollapsibleTrigger
                  render={
                    <button
                      type='button'
                      className='hover:bg-muted/40 flex w-full items-center gap-3 rounded-md py-1.5 text-left transition-colors'
                    />
                  }
                >
                  <SideDrawerSectionHeader
                    className='flex-1'
                    title={t('Advanced Settings')}
                    description={t('Set API key access restrictions')}
                    icon={<Settings2 className='size-4' />}
                  />
                  <ChevronDown
                    className={cn(
                      'text-muted-foreground size-4 shrink-0 transition-transform',
                      advancedOpen && 'rotate-180'
                    )}
                  />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className='flex flex-col gap-4 pt-2'>
                    <FormField
                      control={form.control}
                      name='model_limits'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Model Limits')}</FormLabel>
                          <FormControl>
                            <MultiSelect
                              options={models.map((m) => ({
                                label: m,
                                value: m,
                              }))}
                              selected={field.value}
                              onChange={field.onChange}
                              placeholder={t(
                                'Select models (empty for allow all)'
                              )}
                            />
                          </FormControl>
                          <FormDescription>
                            {t('Limit which models can be used with this key')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name='allow_ips'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t('IP Whitelist (supports CIDR)')}
                          </FormLabel>
                          <FormControl>
                            <Textarea
                              {...field}
                              className='min-h-20 resize-none'
                              placeholder={t(
                                'One IP per line (empty for no restriction)'
                              )}
                              rows={3}
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Do not over-trust this feature. IP may be spoofed. Please use with nginx, CDN and other gateways.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name='allow_user_quota_query'
                      render={({ field }) => (
                        <FormItem className={sideDrawerSwitchItemClassName()}>
                          <div className='flex flex-col gap-0.5'>
                            <FormLabel className='text-sm'>
                              {t('Allow querying user quota')}
                            </FormLabel>
                            <FormDescription className='text-xs'>
                              {t(
                                "When enabled, this API key can be used to check your account's remaining and used quota."
                              )}
                            </FormDescription>
                          </div>
                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                  </div>
                </CollapsibleContent>
              </SideDrawerSection>
            </Collapsible>
          </form>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose
            render={<Button variant='outline' className='w-full sm:w-auto' />}
          >
            {t('Close')}
          </SheetClose>
          <Button
            type='button'
            onClick={form.handleSubmit(onSubmit, onInvalid)}
            disabled={!isFormInitialized || isSubmitting}
            className='w-full sm:w-auto'
          >
            {isSubmitting ? t('Saving...') : t('Save changes')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
