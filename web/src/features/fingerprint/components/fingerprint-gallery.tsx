import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  CircleX,
  Fingerprint,
  GalleryHorizontalEnd,
  Loader2,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getFingerprintCatalog, type FingerprintDecision } from '../api'
import {
  deleteShowcaseJob,
  isActiveShowcaseJob,
  listShowcaseJobs,
  SHOWCASE_QUERY_KEY,
  voteShowcaseJob,
  type ShowcaseJob,
  type ShowcaseScope,
} from '../showcase-api'
import { FingerprintDetailDialog } from './fingerprint-detail-dialog'
import { FingerprintPalette } from './fingerprint-palette'
import { testTypeTitle } from './test-meta'

const PAGE_SIZE = 10
const ALL = '__all__'

type Translate = (key: string, options?: Record<string, unknown>) => string

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return '—'
  return `${(value * 100).toFixed(2)}%`
}

function decisionLabel(decision: FingerprintDecision | '' | undefined): string {
  switch (decision) {
    case 'scored':
      return 'Scored'
    case 'partial':
      return 'Partial'
    case 'not_model':
      return 'Not a language model'
    case 'unscorable':
      return 'Not scorable'
    default:
      return 'Pending'
  }
}

function decisionVariant(decision: FingerprintDecision | '' | undefined) {
  switch (decision) {
    case 'scored':
      return 'default' as const
    case 'partial':
      return 'secondary' as const
    case 'not_model':
      return 'destructive' as const
    default:
      return 'outline' as const
  }
}

function decisionIcon(decision: FingerprintDecision | '' | undefined) {
  if (decision === 'scored') return CheckCircle2
  if (decision === 'not_model') return CircleX
  return CircleHelp
}

function statusInfo(job: ShowcaseJob, t: Translate) {
  if (job.status === 'failed') {
    return {
      label: t('Failed'),
      variant: 'destructive' as const,
      Icon: CircleX,
      spin: false,
    }
  }
  if (isActiveShowcaseJob(job)) {
    return {
      label: job.status === 'queued' ? t('Queued') : t('Testing'),
      variant: 'secondary' as const,
      Icon: Loader2,
      spin: true,
    }
  }
  return {
    label: t(decisionLabel(job.decision)),
    variant: decisionVariant(job.decision),
    Icon: decisionIcon(job.decision),
    spin: false,
  }
}

export function FingerprintGallery() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const isAdmin = (currentUser?.role ?? 0) >= ROLE.ADMIN

  const [scope, setScope] = useState<ShowcaseScope>('personal')
  const [group, setGroup] = useState(ALL)
  const [model, setModel] = useState(ALL)
  const [offset, setOffset] = useState(0)
  const [detailJob, setDetailJob] = useState<ShowcaseJob | null>(null)
  const [pendingDelete, setPendingDelete] = useState<ShowcaseJob | null>(null)
  const [deleting, setDeleting] = useState(false)

  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })
  const groups = catalogQuery.data ?? []
  const groupOptions = [
    { value: ALL, label: t('All groups') },
    ...groups.map((item) => ({ value: item.group, label: item.group })),
  ]
  const modelNames = useMemo(() => {
    const source =
      group === ALL
        ? groups.flatMap((item) => item.models)
        : (groups.find((item) => item.group === group)?.models ?? [])
    return Array.from(new Set(source)).sort()
  }, [group, groups])
  const modelOptions = [
    { value: ALL, label: t('All models') },
    ...modelNames.map((item) => ({ value: item, label: item })),
  ]

  useEffect(() => {
    if (group !== ALL && !groups.some((item) => item.group === group)) {
      setGroup(ALL)
      setModel(ALL)
    }
  }, [group, groups])
  useEffect(() => {
    if (model !== ALL && !modelNames.includes(model)) setModel(ALL)
  }, [model, modelNames])

  const listQuery = useQuery({
    queryKey: [...SHOWCASE_QUERY_KEY, 'list', scope, group, model, offset],
    queryFn: () =>
      listShowcaseJobs({
        scope,
        group: group === ALL ? undefined : group,
        model: model === ALL ? undefined : model,
        limit: PAGE_SIZE,
        offset,
      }),
    staleTime: 8_000,
    refetchInterval: (query) => {
      const jobs = query.state.data?.jobs ?? []
      return jobs.some(isActiveShowcaseJob) ? 5_000 : false
    },
  })
  const jobs = listQuery.data?.jobs ?? []
  const total = listQuery.data?.total ?? 0
  const hasFilters = group !== ALL || model !== ALL

  const switchScope = (next: ShowcaseScope) => {
    setScope(next)
    setOffset(0)
    setDetailJob(null)
    setPendingDelete(null)
  }

  const handleVote = async (job: ShowcaseJob, value: 1 | -1) => {
    try {
      await voteShowcaseJob(job, value)
      await queryClient.invalidateQueries({ queryKey: SHOWCASE_QUERY_KEY })
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const handleDelete = async () => {
    if (!pendingDelete || deleting) return
    setDeleting(true)
    try {
      await deleteShowcaseJob({ source: pendingDelete.source, id: pendingDelete.id })
      toast.success(t('Record deleted'))
      if (detailJob?.id === pendingDelete.id) setDetailJob(null)
      setPendingDelete(null)
      await queryClient.invalidateQueries({ queryKey: SHOWCASE_QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: ['fingerprint', 'job'] })
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <section className='bg-card overflow-hidden rounded-lg border'>
        <div className='space-y-4 p-4 sm:p-5'>
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <Tabs value={scope} onValueChange={(value) => switchScope(value as ShowcaseScope)}>
              <TabsList className='h-8'>
                <TabsTrigger value='personal'>{t('My tests')}</TabsTrigger>
                <TabsTrigger value='all'>{t('All results')}</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button
              variant='outline'
              size='sm'
              disabled={listQuery.isFetching}
              onClick={() => void listQuery.refetch()}
            >
              <RefreshCw className={cn('size-3.5', listQuery.isFetching && 'animate-spin')} />
              {t('Refresh')}
            </Button>
          </div>

          <div className='grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]'>
            <Combobox
              options={groupOptions}
              value={group}
              onValueChange={(value) => {
                setGroup(value ?? ALL)
                setOffset(0)
              }}
              aria-label={t('Group')}
              placeholder={t('All groups')}
              emptyText={t('No group found.')}
              className='h-9 w-full'
            />
            <Combobox
              options={modelOptions}
              value={model}
              onValueChange={(value) => {
                setModel(value ?? ALL)
                setOffset(0)
              }}
              aria-label={t('Model')}
              placeholder={t('All models')}
              emptyText={t('No model found.')}
              className='h-9 w-full'
            />
            {hasFilters ? (
              <Button
                variant='ghost'
                onClick={() => {
                  setGroup(ALL)
                  setModel(ALL)
                  setOffset(0)
                }}
              >
                {t('Clear filters')}
              </Button>
            ) : null}
          </div>

          {listQuery.isLoading ? (
            <div className='grid gap-3 lg:grid-cols-2'>
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className='h-40 w-full rounded-md' />
              ))}
            </div>
          ) : listQuery.isError ? (
            <div className='border-destructive/30 bg-destructive/5 flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm'>
              <span className='text-destructive'>
                {listQuery.error instanceof Error
                  ? listQuery.error.message
                  : t('Failed to load records')}
              </span>
              <Button variant='outline' size='sm' onClick={() => void listQuery.refetch()}>
                {t('Retry')}
              </Button>
            </div>
          ) : jobs.length === 0 ? (
            <Empty className='bg-muted/10 min-h-[200px] rounded-md border'>
              <EmptyMedia variant='icon'>
                <GalleryHorizontalEnd />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>{t('No records yet')}</EmptyTitle>
                <EmptyDescription>
                  {scope === 'all'
                    ? t('No public fingerprint results yet.')
                    : t('Run a fingerprint test to see your results here.')}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className='grid gap-3 lg:grid-cols-2'>
              {jobs.map((job) => {
                const status = statusInfo(job, t)
                const StatusIcon = status.Icon
                const active = isActiveShowcaseJob(job)
                return (
                  <article
                    key={`${job.source}-${job.id}`}
                    className='bg-background flex flex-col rounded-md border p-4'
                  >
                    <div className='flex items-start gap-3'>
                      <span className='bg-rose-500/10 text-rose-600 dark:text-rose-400 flex size-7 shrink-0 items-center justify-center rounded-md'>
                        <Fingerprint className='size-4' />
                      </span>
                      <div className='min-w-0 flex-1 space-y-1'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='text-sm font-semibold'>
                            {testTypeTitle(t, job.test_type)}
                          </span>
                          <Badge variant={status.variant}>
                            <StatusIcon className={status.spin ? 'animate-spin' : undefined} />
                            {status.label}
                          </Badge>
                          <span className='text-muted-foreground ml-auto text-xs'>
                            {new Date(job.created_at * 1000).toLocaleString()}
                          </span>
                        </div>
                        <div className='text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs'>
                          <span className='text-foreground/80 font-medium'>
                            {job.model_display || job.model}
                          </span>
                          <span>·</span>
                          <span>{job.group}</span>
                          <span>·</span>
                          <span className='font-mono'>{job.model}</span>
                        </div>
                      </div>
                    </div>

                    {active ? <Progress value={job.progress} className='mt-3' /> : null}

                    <div className='bg-muted/20 mt-3 flex items-center gap-3 rounded-md border p-2.5'>
                      {job.palette && job.palette.length > 0 ? (
                        <FingerprintPalette
                          cells={job.palette}
                          label={job.prediction_name || job.model}
                          className='fp-record-palette size-11 shrink-0'
                        />
                      ) : null}
                      <div className='min-w-0 flex-1'>
                        <div className='truncate text-sm font-medium'>
                          {job.prediction_name || job.model_display}
                        </div>
                        <div className='text-muted-foreground mt-0.5 text-xs'>
                          {job.used_outputs >= 3 ? formatPercent(job.probability) : '—'}
                          {' · '}
                          {t('Valid answers')}: {job.used_outputs}/3
                          {active && job.progress > 0 ? ` · ${job.progress}%` : ''}
                        </div>
                      </div>
                    </div>

                    {job.error ? (
                      <p className='text-destructive mt-2 text-xs break-words'>{job.error}</p>
                    ) : null}

                    <div className='mt-auto flex flex-wrap items-center gap-1 border-t pt-3'>
                      <Button size='sm' variant='secondary' className='h-8' onClick={() => setDetailJob(job)}>
                        {t('View details')}
                        <ChevronRight className='size-3.5' />
                      </Button>
                      {scope === 'all' ? (
                        <>
                          <Button
                            size='sm'
                            variant='ghost'
                            className='h-8'
                            aria-label={t('Like')}
                            onClick={() => void handleVote(job, 1)}
                          >
                            <ThumbsUp className='size-3.5' />
                            {job.like_count}
                          </Button>
                          <Button
                            size='sm'
                            variant='ghost'
                            className='h-8'
                            aria-label={t('Dislike')}
                            onClick={() => void handleVote(job, -1)}
                          >
                            <ThumbsDown className='size-3.5' />
                            {typeof job.dislike_count === 'number'
                              ? job.dislike_count
                              : t('Dislike')}
                          </Button>
                          {isAdmin ? (
                            <Button
                              size='icon-sm'
                              variant='ghost'
                              className='text-muted-foreground hover:text-destructive ml-auto'
                              aria-label={t('Delete this record')}
                              onClick={() => setPendingDelete(job)}
                            >
                              <Trash2 className='size-4' />
                            </Button>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </article>
                )
              })}
            </div>
          )}

          <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-3'>
            <span className='text-muted-foreground text-xs tabular-nums'>
              {total === 0 ? 0 : offset + 1}-{Math.min(offset + PAGE_SIZE, total)} / {total}
            </span>
            <div className='flex gap-2'>
              <Button
                variant='outline'
                size='sm'
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                {t('Previous')}
              </Button>
              <Button
                variant='outline'
                size='sm'
                disabled={offset + PAGE_SIZE >= total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                {t('Next')}
              </Button>
            </div>
          </div>
        </div>
      </section>

      <FingerprintDetailDialog
        jobId={detailJob?.id ?? null}
        onClose={() => setDetailJob(null)}
        canDelete={scope === 'all' && isAdmin}
        onDelete={(id) => {
          const target = jobs.find((item) => item.id === id) ?? detailJob
          setDetailJob(null)
          if (target) setPendingDelete(target)
        }}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null)
        }}
        title={t('Delete this record?')}
        desc={t(
          'The record and the public conclusion it wrote are removed permanently. This cannot be undone.'
        )}
        destructive
        isLoading={deleting}
        confirmText={t('Delete')}
        handleConfirm={() => void handleDelete()}
      />
    </>
  )
}
