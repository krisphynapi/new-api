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
  CheckCircle2,
  Layers,
  RefreshCw,
  Save,
  Timer,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import {
  getAdminConcurrencyPassPools,
  setAdminConcurrencyPassPool,
} from './api'

function Metric(props: {
  label: string
  value: React.ReactNode
  tone?: 'emerald' | 'amber' | 'sky' | 'violet' | 'muted'
}) {
  const toneClass =
    {
      emerald: 'text-emerald-600 dark:text-emerald-400',
      amber: 'text-amber-600 dark:text-amber-400',
      sky: 'text-sky-600 dark:text-sky-400',
      violet: 'text-violet-600 dark:text-violet-400',
      muted: 'text-foreground',
    }[props.tone || 'muted'] ?? 'text-foreground'
  return (
    <div className='bg-muted/40 rounded-md border px-3 py-2'>
      <div className='text-muted-foreground text-[11px]'>{props.label}</div>
      <div className={cn('mt-0.5 text-lg font-semibold', toneClass)}>
        {props.value}
      </div>
    </div>
  )
}

export function ConcurrencyPassPoolsPanel() {
  const { t } = useTranslation()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [savingGroup, setSavingGroup] = useState('')

  const query = useQuery({
    queryKey: ['concurrency-pass', 'admin-pools'],
    queryFn: getAdminConcurrencyPassPools,
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  })

  const pools = useMemo(
    () => query.data?.data?.pools ?? [],
    [query.data?.data?.pools]
  )

  useEffect(() => {
    if (pools.length === 0) return
    setDrafts((prev) => {
      let changed = false
      const next = { ...prev }
      for (const pool of pools) {
        if (next[pool.group] === undefined) {
          next[pool.group] = pool.pool_size > 0 ? String(pool.pool_size) : ''
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [pools])

  let error = ''
  if (query.isError) {
    error =
      query.error instanceof Error ? query.error.message : t('Failed to load')
  } else if (query.data && query.data.success === false) {
    error = query.data.message || t('Failed to load')
  }

  const handleSave = async (group: string) => {
    const parsed = Number.parseInt(drafts[group] || '', 10)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast.error(t('Pool capacity must be greater than 0'))
      return
    }
    setSavingGroup(group)
    try {
      const res = await setAdminConcurrencyPassPool({
        group,
        pool_size: parsed,
      })
      if (res.success) {
        toast.success(t('Pool updated'))
        if (res.data) {
          setDrafts((prev) => ({
            ...prev,
            [group]: String(res.data?.pool_size || parsed),
          }))
        }
        void query.refetch()
      } else {
        handleServerError(res)
      }
    } catch (err) {
      handleServerError(err, t('Request failed'))
    } finally {
      setSavingGroup('')
    }
  }

  if (error) {
    return (
      <Alert variant='destructive'>
        <AlertTriangle className='size-4' />
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    )
  }

  if (query.isLoading) {
    return (
      <div className='grid gap-3 md:grid-cols-2'>
        <Skeleton className='h-44 rounded-lg' />
        <Skeleton className='h-44 rounded-lg' />
      </div>
    )
  }

  if (pools.length === 0) return null

  return (
    <section className='bg-card mb-3 rounded-lg border'>
      <div className='flex flex-wrap items-start justify-between gap-2 border-b p-4'>
        <div>
          <div className='flex items-center gap-2 text-sm font-semibold'>
            <Layers className='size-4 text-violet-600 dark:text-violet-400' />
            {t('Concurrency day pass pools')}
          </div>
          <div className='text-muted-foreground mt-1 text-xs'>
            {t('Live pool capacity for concurrency day-pass groups.')}
          </div>
        </div>
        <div className='flex items-center gap-2'>
          <Badge variant='outline' className='gap-1'>
            <Activity className='size-3' />
            {t('Updates every 5s')}
          </Badge>
          <Button
            variant='outline'
            size='sm'
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw
              className={cn(
                'me-1.5 size-3.5',
                query.isFetching && 'animate-spin'
              )}
            />
            {t('Refresh')}
          </Button>
        </div>
      </div>
      <div className='grid gap-3 p-4 md:grid-cols-2'>
        {pools.map((pool) => {
          const committedPct =
            pool.pool_size > 0
              ? Math.min(100, (pool.committed_slots / pool.pool_size) * 100)
              : 0
          return (
            <div key={pool.group} className='space-y-3 rounded-lg border p-3'>
              <div className='flex flex-wrap items-start justify-between gap-2'>
                <div className='min-w-0'>
                  <div className='truncate text-sm font-semibold'>
                    {pool.group}
                  </div>
                  {pool.desc && pool.desc !== pool.group ? (
                    <div className='text-muted-foreground mt-0.5 text-xs'>
                      {pool.desc}
                    </div>
                  ) : null}
                </div>
                <Badge variant={pool.configured ? 'default' : 'destructive'}>
                  {pool.configured ? t('Configured') : t('Not configured')}
                </Badge>
              </div>

              <div className='grid grid-cols-2 gap-2 sm:grid-cols-3'>
                <Metric
                  label={t('Pool total')}
                  value={pool.configured ? pool.pool_size : '—'}
                  tone='violet'
                />
                <Metric
                  label={t('Sold (active passes)')}
                  value={pool.active_slots}
                  tone='sky'
                />
                <Metric
                  label={t('Reserved (pending payment)')}
                  value={pool.pending_slots}
                  tone='amber'
                />
                <Metric
                  label={t('Remaining to sell')}
                  value={pool.configured ? pool.remaining_slots : 0}
                  tone='emerald'
                />
                <Metric
                  label={t('In use (all users)')}
                  value={pool.in_use_slots < 0 ? '—' : pool.in_use_slots}
                />
                <Metric
                  label={t('Idle active slots')}
                  value={
                    pool.idle_active_slots < 0 ? '—' : pool.idle_active_slots
                  }
                />
              </div>

              <div className='space-y-1.5'>
                <div className='text-muted-foreground flex items-center justify-between text-xs'>
                  <span>{t('Committed')}</span>
                  <span>
                    {pool.committed_slots} / {pool.pool_size || '—'}
                  </span>
                </div>
                <Progress value={committedPct} className='h-2' />
              </div>

              <div className='flex items-center gap-2'>
                <Input
                  type='number'
                  min={1}
                  max={1000000}
                  value={drafts[pool.group] ?? ''}
                  onChange={(e) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [pool.group]: e.target.value,
                    }))
                  }
                  placeholder={t('Pool capacity')}
                  className='h-8 w-32'
                />
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => void handleSave(pool.group)}
                  disabled={
                    savingGroup === pool.group ||
                    (drafts[pool.group] ?? '') === '' ||
                    Number.parseInt(drafts[pool.group] || '', 10) ===
                      pool.pool_size
                  }
                >
                  {savingGroup === pool.group ? (
                    <Timer className='me-1.5 size-3.5 animate-pulse' />
                  ) : (
                    <Save className='me-1.5 size-3.5' />
                  )}
                  {t('Save pool')}
                </Button>
                {pool.configured && pool.remaining_slots === 0 ? (
                  <span className='text-destructive flex items-center gap-1 text-xs'>
                    <CheckCircle2 className='size-3.5' />
                    {t('Sold out')}
                  </span>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
