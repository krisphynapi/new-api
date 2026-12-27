import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FlaskConical, Play, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'

import { getFingerprintCatalog } from '../api'
import {
  getPelicanSettings,
  listPelicanAdminDrawings,
  runPelicanGeneration,
  type PelicanDrawing,
} from '../pelican-api'
import { PelicanAdminDrawingCard } from './pelican-admin-drawing-card'

function isManualDrawing(item: PelicanDrawing): boolean {
  if (item.trigger === 'manual') return true
  return item.trigger === 'retry' && item.review_status !== 'auto'
}

export function PelicanAdminManualTest() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [group, setGroup] = useState('')
  const [model, setModel] = useState('')

  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })
  const settingsQuery = useQuery({
    queryKey: ['pelican', 'admin', 'settings'],
    queryFn: getPelicanSettings,
    staleTime: 30_000,
  })
  const drawingsQuery = useQuery({
    queryKey: ['pelican', 'admin', 'drawings'],
    queryFn: () => listPelicanAdminDrawings(100),
    refetchInterval: (query) => {
      const rows = query.state.data as PelicanDrawing[] | undefined
      return rows?.some(
        (item) => item.status === 'queued' || item.status === 'running'
      )
        ? 1_000
        : 10_000
    },
  })

  const groups = catalogQuery.data ?? []
  const models = useMemo(
    () => groups.find((item) => item.group === group)?.models ?? [],
    [group, groups]
  )

  useEffect(() => {
    if (group || groups.length === 0) return
    const preferred = settingsQuery.data?.targets?.[0]
    if (preferred && groups.some((item) => item.group === preferred.group)) {
      setGroup(preferred.group)
      return
    }
    setGroup(groups[0].group)
  }, [group, groups, settingsQuery.data])

  useEffect(() => {
    if (!group) return
    if (models.length === 0) {
      setModel('')
      return
    }
    if (model && models.includes(model)) return
    const preferred = settingsQuery.data?.targets?.find(
      (item) => item.group === group
    )?.model
    if (preferred && models.includes(preferred)) {
      setModel(preferred)
      return
    }
    setModel(models[0])
  }, [group, model, models, settingsQuery.data])

  const drawings = drawingsQuery.data ?? []
  const hasActiveTask = drawings.some(
    (item) => item.status === 'queued' || item.status === 'running'
  )
  const manualDrawings = useMemo(
    () => drawings.filter(isManualDrawing),
    [drawings]
  )
  const currentActive = useMemo(
    () =>
      drawings.some(
        (item) =>
          item.group === group &&
          item.model === model &&
          (item.status === 'queued' || item.status === 'running')
      ),
    [drawings, group, model]
  )

  const runMutation = useMutation({
    mutationFn: () => runPelicanGeneration({ group, model }),
    onSuccess: () => {
      toast.success(t('Manual test queued'), {
        description: t(
          'The task runs in the background. You can leave this page.'
        ),
      })
      void queryClient.invalidateQueries({
        queryKey: ['pelican', 'admin', 'drawings'],
      })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to start generation')
      )
    },
  })

  const groupOptions = groups.map((item) => ({
    value: item.group,
    label: item.group,
  }))
  const modelOptions = models.map((item) => ({ value: item, label: item }))
  const refresh = () => {
    void drawingsQuery.refetch()
  }

  return (
    <div className='space-y-4'>
      <div className='rounded-xl border p-3.5'>
        <div className='mb-3 flex items-start gap-2.5'>
          <span className='bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-lg'>
            <FlaskConical className='size-4' />
          </span>
          <div className='min-w-0'>
            <h3 className='text-sm font-semibold'>{t('Manual test')}</h3>
            <p className='text-muted-foreground mt-0.5 text-xs leading-relaxed'>
              {t(
                'Choose a group and model to run a single test. It continues in the server queue even if you leave this page; results stay private until you approve them.'
              )}
            </p>
          </div>
        </div>

        <div className='grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end'>
          <div className='space-y-1.5'>
            <Label>{t('Group')}</Label>
            <Combobox
              options={groupOptions}
              value={group}
              onValueChange={(value) => setGroup(value ?? '')}
              placeholder={t('Group')}
              emptyText={t('No group found.')}
              className='h-9 w-full'
            />
          </div>
          <div className='space-y-1.5'>
            <Label>{t('Model')}</Label>
            <Combobox
              options={modelOptions}
              value={model}
              onValueChange={(value) => setModel(value ?? '')}
              placeholder={t('Model')}
              emptyText={t('No model found.')}
              className='h-9 w-full'
            />
          </div>
          <Button
            type='button'
            className='sm:min-w-32'
            disabled={
              !group || !model || currentActive || runMutation.isPending
            }
            onClick={() => runMutation.mutate()}
          >
            {runMutation.isPending ? (
              <Spinner className='size-4' />
            ) : (
              <Play className='size-4' />
            )}
            {currentActive ? t('Test in progress') : t('Run manual test')}
          </Button>
        </div>

        <div className='text-muted-foreground mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] leading-relaxed'>
          <span>
            {t('Prompt is randomly combined from the enabled prompt pools.')}
          </span>
          <span>
            {t('Running a manual test calls upstream and consumes quota.')}
          </span>
        </div>
      </div>

      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='min-w-0'>
          <div className='flex items-center gap-2'>
            <p className='text-sm font-semibold'>{t('Manual test history')}</p>
            <Badge variant='secondary'>{manualDrawings.length}</Badge>
          </div>
          <p className='text-muted-foreground mt-0.5 text-xs'>
            {t(
              'Review results here. Approve to publish to the gallery, or reject to keep it hidden.'
            )}
          </p>
        </div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={refresh}
          disabled={drawingsQuery.isFetching}
        >
          <RefreshCw
            className={`size-3.5 ${drawingsQuery.isFetching && !hasActiveTask ? 'animate-spin' : ''}`}
          />
          {t('Refresh')}
        </Button>
      </div>

      {drawingsQuery.isLoading ? (
        <div className='flex justify-center py-10'>
          <Spinner />
        </div>
      ) : drawingsQuery.isError ? (
        <div className='border-destructive/30 bg-destructive/5 rounded-md border p-3 text-sm'>
          <p className='text-destructive'>{t('Failed to load drawings')}</p>
        </div>
      ) : manualDrawings.length ? (
        <div className='space-y-2.5'>
          {manualDrawings.map((item) => (
            <PelicanAdminDrawingCard key={item.id} drawing={item} />
          ))}
        </div>
      ) : (
        <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed px-3 py-10 text-center text-sm'>
          <FlaskConical className='size-5 opacity-60' />
          {t('No manual tests yet')}
        </div>
      )}
    </div>
  )
}
