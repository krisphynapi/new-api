import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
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
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'

import { SettingsCard } from '../components/settings-card'
import {
  SettingsSwitchField,
} from '../components/settings-form-layout'
import {
  SettingsPageFormActions,
  useSettingsCanWrite,
} from '../components/settings-page-context'
import { safeNumberFieldProps } from '../utils/numeric-field'
import { getPolicyConfig, type PolicyConfig } from './api'
import {
  createSmartRoutingSchema,
  smartRoutingFormValues,
  smartRoutingOptions,
  smartStrategyLabel,
  SMART_STRATEGIES,
  type SmartRoutingFormValues,
} from './smart-routing-form'
import { useSavePolicy } from './use-save-policy'

export function SmartRoutingSection() {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['request-policy'],
    queryFn: getPolicyConfig,
    staleTime: Infinity,
  })
  if (query.isPending) return <LoadingState />
  if (query.isError) {
    return (
      <ErrorState
        title={t('Failed to load settings')}
        onRetry={() => void query.refetch()}
      />
    )
  }
  return <SmartRoutingEditor config={query.data} />
}

function SmartRoutingEditor(props: { config: PolicyConfig }) {
  const { t } = useTranslation()
  const canWrite = useSettingsCanWrite()
  const mutation = useSavePolicy()
  const schema = useMemo(() => createSmartRoutingSchema(t), [t])
  const defaults = useMemo(
    () => smartRoutingFormValues(props.config.options),
    [props.config.options]
  )
  const form = useForm<SmartRoutingFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaults,
  })
  useEffect(() => {
    form.reset(defaults, { keepDirtyValues: true })
  }, [defaults, form])
  const values = useWatch({
    control: form.control,
    compute: (current) => current,
  })

  const save = async (submitted: SmartRoutingFormValues) => {
    if (!canWrite) return

    const next = smartRoutingOptions(submitted)
    const delta = Object.fromEntries(
      Object.entries(next).filter(
        ([key, value]) => value !== (props.config.options[key] ?? '')
      )
    )
    if (Object.keys(delta).length === 0) {
      toast.info(t('No changes to save'))
      return
    }
    try {
      const data = await mutation.mutateAsync(delta)
      form.reset(smartRoutingFormValues(data.options))
    } catch (error) {
      handleServerError(error)
    }
  }
  const submit = form.handleSubmit(save)

  const numericFields = [
    {
      name: 'smart_top_n',
      label: t('Top N candidates'),
      description: t('Candidates kept for weighted random selection.'),
      min: 1,
      max: 64,
      step: 1,
    },
    {
      name: 'smart_explore_percent',
      label: t('Exploration percent'),
      description: t('Requests routed to any healthy candidate for discovery.'),
      min: 0,
      max: 50,
      step: 1,
    },
    {
      name: 'smart_fail_cooldown_seconds',
      label: t('Failure cooldown (seconds)'),
      description: t('Score multiplier after a failed attempt.'),
      min: 0,
      max: 600,
      step: 1,
    },
    {
      name: 'smart_min_samples',
      label: t('Minimum samples'),
      description: t('Samples needed before a channel health score is trusted.'),
      min: 1,
      max: 1000,
      step: 1,
    },
    {
      name: 'smart_load_penalty',
      label: t('Load penalty'),
      description: t('How strongly active concurrency lowers the score.'),
      min: 0,
      max: 100,
      step: 0.1,
    },
    {
      name: 'smart_latency_half_life_minutes',
      label: t('Latency half-life (minutes)'),
      description: t('Older latency samples fade out over this half-life.'),
      min: 0.5,
      max: 1440,
      step: 1,
    },
  ] as const

  return (
    <Form {...form}>
      <div className='min-w-0 space-y-5'>
        <SettingsPageFormActions
          onSave={submit}
          isSaving={mutation.isPending}
        />
        <div className='min-w-0 space-y-4'>
          <SettingsCard
            title={t('Automatic group routing')}
            description={t(
              'Groups with a lower priority are tried first. Groups at the same priority split requests by weight. A weight of 0 disables automatic routing for that group. Groups without a rule keep their current order.'
            )}
            className='shadow-none'
          >
            <FormField
              control={form.control}
              name='group_routing'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Group priority and weight')}</FormLabel>
                  <FormControl>
                    <Textarea
                      rows={6}
                      placeholder={'primary=0,3\nbackup=1,1\ndisabled=2,0'}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'Enter one "group=priority,weight" entry per line. Weight is a relative share among groups at the same priority.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </SettingsCard>

          <SettingsCard
            title={t('Smart channel scoring')}
            description={t(
              'Only groups listed below use smart scoring. Other groups keep the existing weighted-random routing.'
            )}
            className='shadow-none'
          >
            <div className='space-y-4'>
              <FormField
                control={form.control}
                name='groups'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Smart groups')}</FormLabel>
                    <FormControl>
                      <Textarea
                        rows={7}
                        placeholder={
                          'Free=smart\nCN Model=smart\nClaude Cyber!=smart'
                        }
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'One entry per line as group=strategy. Available strategies: {{strategies}}.',
                        { strategies: SMART_STRATEGIES.join(', ') }
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className='grid gap-4 sm:grid-cols-2'>
                {numericFields.map((item) => (
                  <FormField
                    key={item.name}
                    control={form.control}
                    name={item.name}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{item.label}</FormLabel>
                        <FormControl>
                          <Input
                            type='number'
                            min={item.min}
                            max={item.max}
                            step={item.step}
                            {...safeNumberFieldProps(field)}
                          />
                        </FormControl>
                        <FormDescription>{item.description}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ))}
              </div>
              <p className='text-muted-foreground text-xs'>
                {t('Strategies:')}{' '}
                {SMART_STRATEGIES.map((strategy) => (
                  <span key={strategy} className='mr-3 inline-block'>
                    {smartStrategyLabel(t, strategy)}
                  </span>
                ))}
              </p>
            </div>
          </SettingsCard>

          <SettingsCard
            title={t('Auto smart model')}
            description={t(
              'Rewrite requests for the auto and auto-fast model names to a real model in the same group, then bill against the auto price.'
            )}
            className='shadow-none'
          >
            <div className='space-y-4'>
              <FormField
                control={form.control}
                name='auto_enabled'
                render={({ field }) => (
                  <SettingsSwitchField
                    controlId='auto_model_setting.enabled'
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    label={t('Enable auto model routing')}
                    description={t(
                      'When disabled, requests for auto keep the original routing behavior.'
                    )}
                  />
                )}
              />
              <FormField
                control={form.control}
                name='auto_pool'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Auto model pool')}</FormLabel>
                    <FormControl>
                      <Textarea
                        rows={10}
                        disabled={!values.auto_enabled}
                        placeholder={
                          'claude-opus-4.8\nclaude-sonnet-5\ngpt-6.1-sol'
                        }
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'One real model name per line. Only models with an enabled channel in the target group are eligible; unavailable models are ignored.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </SettingsCard>

          {mutation.isError ? (
            <Alert>
              <AlertDescription>{mutation.error.message}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      </div>
    </Form>
  )
}
