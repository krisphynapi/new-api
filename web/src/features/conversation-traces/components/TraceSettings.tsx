import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Settings2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { MultiSelect } from '@/components/multi-select'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { getEnabledModels } from '@/features/channels/api'
import { RequestPluginConfigUsers } from '@/features/task-plugins/components/request-plugin-config-users'
import { handleServerError } from '@/lib/handle-server-error'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import {
  getTraceGroups,
  getTraceSettings,
  saveTraceSettings,
  traceSettingsQueryKey,
  type ConversationTraceSettings,
  type TraceMode,
} from '../api'

export function TraceSettings() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const settingsQuery = useQuery({
    queryKey: traceSettingsQueryKey,
    queryFn: getTraceSettings,
    retry: false,
    meta: { errorToast: false },
  })
  const groupsQuery = useQuery({
    queryKey: ['conversation-trace-groups'],
    queryFn: getTraceGroups,
    staleTime: 60_000,
  })
  const modelsQuery = useQuery({
    queryKey: ['enabled-models'],
    queryFn: async () => requireServerSuccess(await getEnabledModels()),
    meta: { errorToast: false },
  })
  const saveMutation = useMutation({
    mutationFn: saveTraceSettings,
    onSuccess: (settings) => {
      queryClient.setQueryData(traceSettingsQueryKey, settings)
      toast.success(t('Conversation trace settings saved'))
    },
    onError: (error) =>
      handleServerError(error, t('Failed to save conversation trace settings')),
  })
  const settings = settingsQuery.data
  const updateSettings = (patch: Partial<ConversationTraceSettings>) => {
    if (!settings || saveMutation.isPending) return
    saveMutation.mutate({ ...settings, ...patch })
  }

  let content = <LoadingState />
  if (settings) {
    const modes: {
      value: TraceMode
      label: string
      description: string
    }[] = [
      {
        value: 'conversation',
        label: t('Conversation traces'),
        description: t(
          'Save each conversation as a merged, readable JSON trace.'
        ),
      },
      {
        value: 'rawdata',
        label: t('Raw gateway logs'),
        description: t(
          'Save every upstream API call as a separate raw JSON record.'
        ),
      },
      {
        value: 'both',
        label: t('Both'),
        description: t(
          'Save conversation traces and raw gateway logs in separate storage.'
        ),
      },
    ]
    const modelOptions = [
      ...new Set([...(modelsQuery.data?.data ?? []), ...settings.models]),
    ]
    const groupOptions = [
      ...new Set([...(groupsQuery.data ?? []), ...settings.groups]),
    ]
    content = (
      <>
        <section className='space-y-3 rounded-lg border p-4'>
          <div className='space-y-1'>
            <Label>{t('Save mode')}</Label>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Conversation traces and raw gateway logs are stored separately.'
              )}
            </p>
          </div>
          <RadioGroup
            value={settings.mode}
            onValueChange={(value) => {
              if (
                value === 'conversation' ||
                value === 'rawdata' ||
                value === 'both'
              ) {
                updateSettings({ mode: value })
              }
            }}
            disabled={saveMutation.isPending}
            className='grid gap-3 sm:grid-cols-3'
          >
            {modes.map((mode) => (
              <Label
                key={mode.value}
                htmlFor={`trace-mode-${mode.value}`}
                className='hover:border-primary/40 has-data-[checked]:border-primary has-data-[checked]:ring-primary/20 flex cursor-pointer flex-col gap-2 rounded-lg border p-3 font-normal has-data-[checked]:ring-2'
              >
                <span className='flex items-center gap-2'>
                  <RadioGroupItem
                    id={`trace-mode-${mode.value}`}
                    value={mode.value}
                  />
                  <span className='font-medium'>{mode.label}</span>
                </span>
                <span className='text-muted-foreground text-xs'>
                  {mode.description}
                </span>
              </Label>
            ))}
          </RadioGroup>
        </section>
        <div className='flex items-start gap-3 rounded-lg border p-4'>
          <Checkbox
            id='trace-enabled'
            checked={settings.enabled}
            onCheckedChange={(enabled) => updateSettings({ enabled })}
            disabled={saveMutation.isPending}
          />
          <div className='space-y-1'>
            <Label htmlFor='trace-enabled'>
              {t('Enable conversation trace collection')}
            </Label>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Traces contain user prompts, tool arguments, tool results and model responses. Keep access restricted.'
              )}
            </p>
          </div>
        </div>
        <div className='grid gap-5 lg:grid-cols-2'>
          <section className='space-y-3'>
            <div>
              <h3 className='font-medium'>{t('Groups')}</h3>
              <p className='text-muted-foreground text-sm'>
                {t(
                  'Choose which groups are collected when collection is enabled.'
                )}
              </p>
            </div>
            <div className='flex items-center gap-3'>
              <Checkbox
                id='trace-all-groups'
                checked={settings.all_groups}
                onCheckedChange={(all_groups) =>
                  updateSettings(
                    all_groups ? { all_groups, groups: [] } : { all_groups }
                  )
                }
                disabled={saveMutation.isPending}
              />
              <Label htmlFor='trace-all-groups'>
                {t('Collect all groups')}
              </Label>
            </div>
            {!settings.all_groups && (
              <MultiSelect
                ariaLabel={t('Groups to collect')}
                options={groupOptions.map((value) => ({ label: value, value }))}
                selected={settings.groups}
                onChange={(groups) => updateSettings({ groups })}
                placeholder={t('Select groups...')}
                disabled={saveMutation.isPending}
              />
            )}
            <Label htmlFor='trace-models'>{t('Models to collect')}</Label>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Leave empty to collect all models. The model filter also applies to allowed users.'
              )}
            </p>
            <MultiSelect
              id='trace-models'
              ariaLabel={t('Models to collect')}
              options={modelOptions.map((value) => ({ label: value, value }))}
              selected={settings.models}
              onChange={(models) => updateSettings({ models })}
              placeholder={t('Select models')}
              disabled={saveMutation.isPending}
              allowCreate
            />
          </section>
          <section className='space-y-3'>
            <div>
              <h3 className='font-medium'>{t('User exceptions')}</h3>
            </div>
            <div className='space-y-2'>
              <Label htmlFor='trace-allowed-users'>{t('Always collect')}</Label>
              <RequestPluginConfigUsers
                id='trace-allowed-users'
                ariaLabel={t('Always collect')}
                value={settings.allowed_users.map(String)}
                disabled={saveMutation.isPending}
                onChange={(users) =>
                  updateSettings({ allowed_users: users.map(Number) })
                }
              />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='trace-excluded-users'>{t('Never collect')}</Label>
              <RequestPluginConfigUsers
                id='trace-excluded-users'
                ariaLabel={t('Never collect')}
                value={settings.excluded_users.map(String)}
                disabled={saveMutation.isPending}
                onChange={(users) =>
                  updateSettings({ excluded_users: users.map(Number) })
                }
              />
            </div>
          </section>
        </div>
        <section className='grid gap-4 sm:grid-cols-2'>
          <div className='space-y-2'>
            <Label htmlFor='trace-retention'>{t('Retention days')}</Label>
            <Input
              id='trace-retention'
              type='number'
              min={1}
              max={3650}
              value={settings.retention_days}
              disabled={saveMutation.isPending}
              onChange={(event) =>
                updateSettings({ retention_days: Number(event.target.value) })
              }
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='trace-max-size'>{t('Maximum storage (MB)')}</Label>
            <Input
              id='trace-max-size'
              type='number'
              min={64}
              max={1048576}
              value={settings.max_size_mb}
              disabled={saveMutation.isPending}
              onChange={(event) =>
                updateSettings({ max_size_mb: Number(event.target.value) })
              }
            />
          </div>
        </section>
      </>
    )
  } else if (settingsQuery.isError) {
    content = (
      <ErrorState
        description={getServerErrorMessage(settingsQuery.error)}
        onRetry={() => void settingsQuery.refetch()}
      />
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className='flex items-center gap-2 text-lg'>
          <Settings2 className='size-5' aria-hidden='true' />
          {t('Collection settings')}
        </CardTitle>
        <CardDescription>
          {t(
            'Allowed users bypass group selection. Excluded users are never collected.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-6'>{content}</CardContent>
    </Card>
  )
}
