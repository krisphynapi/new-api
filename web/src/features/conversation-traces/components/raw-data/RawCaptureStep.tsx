import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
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
import { Switch } from '@/components/ui/switch'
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
} from '../../api'

const RETENTION_MIN = 1
const RETENTION_MAX = 3650
const SIZE_MIN = 64
const SIZE_MAX = 1048576

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function sameSettings(
  a: ConversationTraceSettings,
  b: ConversationTraceSettings
): boolean {
  return (
    a.enabled === b.enabled &&
    a.all_groups === b.all_groups &&
    a.retention_days === b.retention_days &&
    a.max_size_mb === b.max_size_mb &&
    sameList(a.groups, b.groups) &&
    sameList(a.models, b.models) &&
    sameList(a.allowed_users.map(String), b.allowed_users.map(String)) &&
    sameList(a.excluded_users.map(String), b.excluded_users.map(String))
  )
}

function isValidNumber(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max
}

/**
 * Capture scope step: draft-first editor for which groups, models and users
 * are collected as raw gateway records. The stored mode is always `rawdata`.
 */
export function RawCaptureStep() {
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

  const [draft, setDraft] = useState<ConversationTraceSettings | null>(null)
  const [saved, setSaved] = useState<ConversationTraceSettings | null>(null)
  const [resetOpen, setResetOpen] = useState(false)

  useEffect(() => {
    if (settingsQuery.data && saved === null) {
      setDraft(settingsQuery.data)
      setSaved(settingsQuery.data)
    }
  }, [settingsQuery.data, saved])

  const saveMutation = useMutation({
    mutationFn: saveTraceSettings,
    onSuccess: (settings) => {
      queryClient.setQueryData(traceSettingsQueryKey, settings)
      setDraft(settings)
      setSaved(settings)
      toast.success(t('Capture settings saved'))
    },
    onError: (error) =>
      handleServerError(error, t('Failed to save capture settings')),
  })

  const update = (patch: Partial<ConversationTraceSettings>) => {
    setDraft((previous) => (previous ? { ...previous, ...patch } : previous))
  }

  const dirty = draft !== null && saved !== null && !sameSettings(draft, saved)

  const retentionValid =
    draft !== null &&
    isValidNumber(draft.retention_days, RETENTION_MIN, RETENTION_MAX)
  const sizeValid =
    draft !== null && isValidNumber(draft.max_size_mb, SIZE_MIN, SIZE_MAX)
  const canSave =
    draft !== null &&
    dirty &&
    retentionValid &&
    sizeValid &&
    !saveMutation.isPending

  const updateNumber = (
    field: 'retention_days' | 'max_size_mb',
    raw: string
  ) => {
    if (raw.trim() === '') return
    const next = Number(raw)
    if (!Number.isFinite(next)) return
    update({ [field]: Math.round(next) })
  }

  const clampField = (
    field: 'retention_days' | 'max_size_mb',
    min: number,
    max: number
  ) => {
    if (!draft) return
    const clamped = Math.min(max, Math.max(min, draft[field]))
    if (clamped !== draft[field]) update({ [field]: clamped })
  }

  const resetDraft = () => {
    if (saved) setDraft(saved)
    setResetOpen(false)
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!draft || !canSave) return
    const payload: ConversationTraceSettings = {
      ...draft,
      mode: 'rawdata',
      groups: draft.all_groups ? [] : draft.groups,
    }
    saveMutation.mutate(payload)
  }

  let content: ReactNode
  if (settingsQuery.isPending) {
    content = <LoadingState />
  } else if (settingsQuery.isError) {
    content = (
      <ErrorState
        description={getServerErrorMessage(settingsQuery.error)}
        onRetry={() => void settingsQuery.refetch()}
      />
    )
  } else if (draft) {
    const groupOptions = [
      ...new Set([...(groupsQuery.data ?? []), ...draft.groups]),
    ]
    const modelOptions = [
      ...new Set([...(modelsQuery.data?.data ?? []), ...draft.models]),
    ]
    content = (
      <form className='space-y-6' onSubmit={handleSubmit}>
        <div className='flex items-start justify-between gap-4 rounded-lg border p-4'>
          <div className='space-y-1'>
            <Label htmlFor='raw-capture-enabled'>
              {t('Enable raw capture')}
            </Label>
            <p className='text-muted-foreground text-sm'>
              {t(
                'Collect raw gateway requests and responses only. Conversation traces are not recorded.'
              )}
            </p>
          </div>
          <Switch
            id='raw-capture-enabled'
            checked={draft.enabled}
            disabled={saveMutation.isPending}
            onCheckedChange={(checked) => update({ enabled: Boolean(checked) })}
          />
        </div>

        <section className='space-y-3'>
          <div className='flex items-center gap-3'>
            <Checkbox
              id='raw-capture-all-groups'
              aria-label={t('Collect all groups')}
              checked={draft.all_groups}
              disabled={saveMutation.isPending}
              onCheckedChange={(checked) =>
                update(
                  checked
                    ? { all_groups: true, groups: [] }
                    : { all_groups: false }
                )
              }
            />
            <Label htmlFor='raw-capture-all-groups'>
              {t('Collect all groups')}
            </Label>
          </div>
          {!draft.all_groups && (
            <div className='space-y-2'>
              <Label htmlFor='raw-capture-groups'>
                {t('Groups to collect')}
              </Label>
              <MultiSelect
                id='raw-capture-groups'
                ariaLabel={t('Groups to collect')}
                options={groupOptions.map((value) => ({ label: value, value }))}
                selected={draft.groups}
                onChange={(groups) => update({ groups })}
                placeholder={t('Select groups...')}
                disabled={saveMutation.isPending}
              />
            </div>
          )}
        </section>

        <section className='space-y-2'>
          <Label htmlFor='raw-capture-models'>{t('Models to collect')}</Label>
          <p className='text-muted-foreground text-sm'>
            {t('Leave empty to collect all models.')}
          </p>
          <MultiSelect
            id='raw-capture-models'
            ariaLabel={t('Models to collect')}
            options={modelOptions.map((value) => ({ label: value, value }))}
            selected={draft.models}
            onChange={(models) => update({ models })}
            placeholder={t('Select models')}
            disabled={saveMutation.isPending}
            allowCreate
          />
        </section>

        <section className='grid gap-5 lg:grid-cols-2'>
          <div className='space-y-2'>
            <Label htmlFor='raw-capture-allowed-users'>
              {t('Always collect')}
            </Label>
            <RequestPluginConfigUsers
              id='raw-capture-allowed-users'
              ariaLabel={t('Always collect')}
              value={draft.allowed_users.map(String)}
              disabled={saveMutation.isPending}
              onChange={(users) => update({ allowed_users: users.map(Number) })}
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='raw-capture-excluded-users'>
              {t('Never collect')}
            </Label>
            <RequestPluginConfigUsers
              id='raw-capture-excluded-users'
              ariaLabel={t('Never collect')}
              value={draft.excluded_users.map(String)}
              disabled={saveMutation.isPending}
              onChange={(users) =>
                update({ excluded_users: users.map(Number) })
              }
            />
          </div>
        </section>

        <section className='grid gap-4 sm:grid-cols-2'>
          <div className='space-y-2'>
            <Label htmlFor='raw-capture-retention'>{t('Retention days')}</Label>
            <Input
              id='raw-capture-retention'
              type='number'
              min={RETENTION_MIN}
              max={RETENTION_MAX}
              value={draft.retention_days}
              disabled={saveMutation.isPending}
              onChange={(event) =>
                updateNumber('retention_days', event.target.value)
              }
              onBlur={() =>
                clampField('retention_days', RETENTION_MIN, RETENTION_MAX)
              }
            />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='raw-capture-max-size'>
              {t('Maximum local storage (MB)')}
            </Label>
            <Input
              id='raw-capture-max-size'
              type='number'
              min={SIZE_MIN}
              max={SIZE_MAX}
              value={draft.max_size_mb}
              disabled={saveMutation.isPending}
              onChange={(event) =>
                updateNumber('max_size_mb', event.target.value)
              }
              onBlur={() => clampField('max_size_mb', SIZE_MIN, SIZE_MAX)}
            />
          </div>
        </section>

        <div className='flex items-center gap-3 border-t pt-4'>
          {dirty && (
            <p className='text-muted-foreground text-sm'>
              {t('Unsaved changes')}
            </p>
          )}
          <div className='ml-auto flex items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={!dirty || saveMutation.isPending}
              onClick={() => setResetOpen(true)}
            >
              {t('Reset changes')}
            </Button>
            <Button type='submit' disabled={!canSave}>
              {saveMutation.isPending
                ? t('Saving...')
                : t('Save capture settings')}
            </Button>
          </div>
        </div>
      </form>
    )
  } else {
    content = <LoadingState />
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-lg'>{t('Capture scope')}</CardTitle>
        <CardDescription>
          {t(
            'Collect raw gateway records only. Conversation traces are not recorded.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-6'>{content}</CardContent>
      <ConfirmDialog
        open={resetOpen}
        onOpenChange={(open) => {
          if (!saveMutation.isPending) setResetOpen(open)
        }}
        title={t('Discard unsaved changes?')}
        desc={t(
          'Revert the capture settings to the last saved values. Your changes will be lost.'
        )}
        confirmText={t('Reset changes')}
        handleConfirm={resetDraft}
      />
    </Card>
  )
}
