import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Plus, Play, Save, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'

import { getFingerprintCatalog } from '../api'
import {
  getPelicanSettings,
  runPelicanGeneration,
  savePelicanSettings,
  type PelicanSettings,
} from '../pelican-api'

const EFFORT_OPTIONS = [
  { value: 'default', label: 'Default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
]

const EMPTY_SETTINGS: PelicanSettings = {
  enabled: false,
  interval_minutes: 60,
  max_tokens: 0,
  effort: 'default',
  targets: [],
}

export function PelicanAdminSettings() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<PelicanSettings>(EMPTY_SETTINGS)
  const [intervalInput, setIntervalInput] = useState('60')
  const [maxTokensInput, setMaxTokensInput] = useState('0')
  const [group, setGroup] = useState('')
  const [model, setModel] = useState('')
  const [confirmRunOpen, setConfirmRunOpen] = useState(false)

  const settingsQuery = useQuery({
    queryKey: ['pelican', 'admin', 'settings'],
    queryFn: getPelicanSettings,
    staleTime: 30_000,
  })
  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })

  useEffect(() => {
    if (settingsQuery.data) {
      setDraft({ ...EMPTY_SETTINGS, ...settingsQuery.data })
      setIntervalInput(String(settingsQuery.data.interval_minutes ?? 0))
      setMaxTokensInput(String(settingsQuery.data.max_tokens ?? 0))
    }
  }, [settingsQuery.data])

  const groups = catalogQuery.data ?? []
  const models = useMemo(
    () => groups.find((item) => item.group === group)?.models ?? [],
    [group, groups]
  )
  useEffect(() => {
    if (!group && groups.length > 0) setGroup(groups[0].group)
  }, [group, groups])
  useEffect(() => {
    if (models.length === 0) {
      setModel('')
      return
    }
    if (!models.includes(model)) setModel(models[0])
  }, [model, models])

  const groupOptions = groups.map((item) => ({
    value: item.group,
    label: item.group,
  }))
  const modelOptions = models.map((item) => ({ value: item, label: item }))

  const saveMutation = useMutation({
    mutationFn: () => savePelicanSettings(draft),
    onSuccess: (saved) => {
      setDraft({ ...EMPTY_SETTINGS, ...saved })
      setIntervalInput(String(saved.interval_minutes ?? 0))
      setMaxTokensInput(String(saved.max_tokens ?? 0))
      toast.success(t('Generation settings saved'))
      void queryClient.invalidateQueries({
        queryKey: ['pelican', 'admin', 'settings'],
      })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to save settings')
      )
    },
  })

  const runMutation = useMutation({
    mutationFn: async () => {
      await savePelicanSettings(draft)
      return runPelicanGeneration()
    },
    onSuccess: (queued) => {
      toast.success(
        queued > 0
          ? t('Queued {{count}} generation tasks', { count: queued })
          : t(
              'No new tasks were queued. Tasks for these targets may still be running.'
            )
      )
      void queryClient.invalidateQueries({
        queryKey: ['pelican', 'admin', 'drawings'],
      })
      void queryClient.invalidateQueries({ queryKey: ['pelican', 'groups'] })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to start generation')
      )
    },
  })

  const addTarget = () => {
    if (!group || !model) return
    if (
      draft.targets.some((item) => item.group === group && item.model === model)
    ) {
      toast.message(t('This target is already in the list'))
      return
    }
    setDraft((previous) => ({
      ...previous,
      targets: [...previous.targets, { group, model, model_display: model }],
    }))
  }

  const removeTarget = (index: number) => {
    setDraft((previous) => ({
      ...previous,
      targets: previous.targets.filter((_, current) => current !== index),
    }))
  }

  if (settingsQuery.isLoading) {
    return (
      <div className='flex justify-center py-10'>
        <Spinner />
      </div>
    )
  }
  if (settingsQuery.isError) {
    return (
      <p className='text-destructive text-sm'>{t('Failed to load settings')}</p>
    )
  }

  const busy = saveMutation.isPending || runMutation.isPending

  return (
    <div className='space-y-4'>
      <div className='flex items-start gap-2.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-300'>
        <AlertTriangle className='mt-0.5 size-4 shrink-0' />
        <p>
          {t('Running generation calls upstream models and consumes quota.')}
        </p>
      </div>

      <div className='grid gap-3 rounded-lg border p-3.5 sm:grid-cols-2 lg:grid-cols-4'>
        <div className='bg-background flex items-center justify-between gap-2 rounded-md border px-3 py-2'>
          <Label htmlFor='pelican-schedule-enabled'>
            {t('Auto generation')}
          </Label>
          <Switch
            id='pelican-schedule-enabled'
            checked={draft.enabled}
            onCheckedChange={(checked) =>
              setDraft((previous) => ({
                ...previous,
                enabled: Boolean(checked),
              }))
            }
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='pelican-interval'>{t('Interval (minutes)')}</Label>
          <Input
            id='pelican-interval'
            type='number'
            min={0}
            inputMode='numeric'
            value={intervalInput}
            onChange={(event) => {
              const value = event.target.value.replace(/[^\d]/g, '')
              setIntervalInput(value)
              setDraft((previous) => ({
                ...previous,
                interval_minutes: value === '' ? 0 : Number(value),
              }))
            }}
          />
          <p className='text-muted-foreground text-[11px] leading-tight'>
            {t('0 pauses automatic generation')}
          </p>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='pelican-max-tokens'>{t('Max Tokens')}</Label>
          <Input
            id='pelican-max-tokens'
            type='number'
            min={0}
            inputMode='numeric'
            value={maxTokensInput}
            placeholder={t('0 means unlimited')}
            onChange={(event) => {
              const value = event.target.value.replace(/[^\d]/g, '')
              setMaxTokensInput(value)
              setDraft((previous) => ({
                ...previous,
                max_tokens: value === '' ? 0 : Number(value),
              }))
            }}
          />
          <p className='text-muted-foreground text-[11px] leading-tight'>
            {t('0 means unlimited')}
          </p>
        </div>
        <div className='space-y-1.5'>
          <Label>{t('Reasoning effort')}</Label>
          <Combobox
            options={EFFORT_OPTIONS.map((item) => ({
              value: item.value,
              label: t(item.label),
            }))}
            value={draft.effort}
            onValueChange={(value) =>
              setDraft((previous) => ({
                ...previous,
                effort: value ?? 'default',
              }))
            }
            className='h-9 w-full'
          />
        </div>
      </div>

      <div className='rounded-lg border p-3.5'>
        <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
          <div>
            <h3 className='text-sm font-semibold'>{t('Generation targets')}</h3>
            <p className='text-muted-foreground mt-0.5 text-xs'>
              {t('Each target receives one drawing per generation round.')}
            </p>
          </div>
          <Badge variant='secondary'>
            {draft.targets.length} {t('targets')}
          </Badge>
        </div>
        <div className='grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]'>
          <Combobox
            options={groupOptions}
            value={group}
            onValueChange={(value) => setGroup(value ?? '')}
            placeholder={t('Group')}
            emptyText={t('No group found.')}
            className='h-9 w-full'
          />
          <Combobox
            options={modelOptions}
            value={model}
            onValueChange={(value) => setModel(value ?? '')}
            placeholder={t('Model')}
            emptyText={t('No model found.')}
            className='h-9 w-full'
          />
          <Button
            type='button'
            variant='outline'
            onClick={addTarget}
            disabled={!group || !model}
          >
            <Plus className='size-4' />
            {t('Add target')}
          </Button>
        </div>
        <div className='mt-3 flex flex-wrap gap-2'>
          {draft.targets.length === 0 ? (
            <div className='text-muted-foreground w-full rounded-md border border-dashed px-3 py-4 text-center text-xs'>
              {t(
                'No targets configured. Add a group and model to start generating.'
              )}
            </div>
          ) : (
            draft.targets.map((target, index) => (
              <div
                key={`${target.group}-${target.model}`}
                className='bg-muted/20 flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs'
              >
                <span className='max-w-[260px] truncate'>
                  {target.group} · {target.model}
                </span>
                <button
                  type='button'
                  className='text-muted-foreground hover:text-destructive'
                  onClick={() => removeTarget(index)}
                  aria-label={`${t('Remove')} ${target.model}`}
                >
                  <Trash2 className='size-3.5' />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <div className='flex flex-wrap items-center justify-end gap-2 border-t pt-3'>
        <Button
          type='button'
          variant='outline'
          disabled={busy || draft.targets.length === 0}
          onClick={() => setConfirmRunOpen(true)}
        >
          {runMutation.isPending ? (
            <Spinner className='size-4' />
          ) : (
            <Play className='size-4' />
          )}
          {t('Generate now')}
        </Button>
        <Button
          type='button'
          disabled={busy}
          onClick={() => saveMutation.mutate()}
        >
          {saveMutation.isPending ? (
            <Spinner className='size-4' />
          ) : (
            <Save className='size-4' />
          )}
          {t('Save settings')}
        </Button>
      </div>

      <ConfirmDialog
        open={confirmRunOpen}
        onOpenChange={(open) => {
          if (!runMutation.isPending) setConfirmRunOpen(open)
        }}
        title={t('Generate now')}
        desc={t('Running generation calls upstream models and consumes quota.')}
        destructive
        isLoading={runMutation.isPending}
        confirmText={t('Confirm')}
        handleConfirm={() => {
          setConfirmRunOpen(false)
          runMutation.mutate()
        }}
      />
    </div>
  )
}
