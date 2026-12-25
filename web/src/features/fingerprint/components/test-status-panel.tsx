import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  CircleX,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import {
  isActiveShowcaseJob,
  listShowcaseJobs,
  PERSONAL_STATUS_LIMIT,
  PERSONAL_STATUS_QUERY_KEY,
  type ShowcaseJob,
} from '../showcase-api'
import { COMPREHENSIVE_TEST_META, testTypeTitle } from './test-meta'

function jobKey(job: ShowcaseJob): string {
  return `${job.source}-${job.id}`
}

function statusPill(job: ShowcaseJob, t: (key: string) => string) {
  if (job.status === 'failed') {
    return (
      <Badge variant='destructive'>
        <CircleX />
        {t('Failed')}
      </Badge>
    )
  }
  if (job.status === 'done') {
    return (
      <Badge
        variant='secondary'
        className='border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
      >
        <CheckCircle2 />
        {t('Test completed')}
      </Badge>
    )
  }
  return (
    <Badge variant='secondary'>
      <Loader2 className='animate-spin' />
      {job.status === 'queued' ? t('Queued') : t('Testing')}
    </Badge>
  )
}

export function TestStatusPanel({
  onOpenShowcase,
}: {
  onOpenShowcase?: () => void
}) {
  const { t } = useTranslation()
  const seenStatusesRef = useRef<Map<string, ShowcaseJob['status']> | null>(
    null
  )

  const statusQuery = useQuery({
    queryKey: PERSONAL_STATUS_QUERY_KEY,
    queryFn: () =>
      listShowcaseJobs({
        scope: 'personal',
        limit: PERSONAL_STATUS_LIMIT,
        offset: 0,
      }),
    staleTime: 2_000,
    refetchInterval: (query) => {
      const jobs = query.state.data?.jobs ?? []
      return jobs.some(isActiveShowcaseJob) ? 2_500 : false
    },
  })

  useEffect(() => {
    const jobs = statusQuery.data?.jobs
    if (!jobs) return
    const previous = seenStatusesRef.current
    const next = new Map<string, ShowcaseJob['status']>()
    for (const job of jobs) {
      const key = jobKey(job)
      next.set(key, job.status)
      const before = previous?.get(key)
      if (
        before &&
        before !== job.status &&
        (before === 'queued' || before === 'running')
      ) {
        const testName = testTypeTitle(t, job.test_type)
        const modelName = job.model_display || job.model
        if (job.status === 'done') {
          toast.success(t('{{test}} · test completed', { test: testName }), {
            description: `${modelName} · ${job.group}`,
          })
        } else if (job.status === 'failed') {
          toast.error(t('{{test}} · test failed', { test: testName }), {
            description: `${modelName} · ${job.group}`,
          })
        }
      }
    }
    seenStatusesRef.current = next
  }, [statusQuery.data, t])

  const jobs = statusQuery.data?.jobs ?? []
  const activeCount = jobs.filter(isActiveShowcaseJob).length

  return (
    <section className='bg-card overflow-hidden rounded-lg border'>
      <div className='flex items-center justify-between gap-3 px-4 py-3'>
        <div className='flex min-w-0 items-center gap-2'>
          <Activity className='text-muted-foreground size-4 shrink-0' />
          <h2 className='text-sm font-semibold'>{t('Test status')}</h2>
          {activeCount > 0 ? (
            <span className='text-muted-foreground inline-flex items-center gap-1 text-xs'>
              <Loader2 className='size-3 animate-spin' />
              {t('{{count}} in progress', { count: activeCount })}
            </span>
          ) : null}
        </div>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label={t('Refresh')}
          disabled={statusQuery.isFetching}
          onClick={() => void statusQuery.refetch()}
        >
          <RefreshCw
            className={cn('size-4', statusQuery.isFetching && 'animate-spin')}
          />
        </Button>
      </div>

      {statusQuery.isLoading ? (
        <div className='divide-y border-t'>
          <div className='px-4 py-3'>
            <Skeleton className='h-4 w-32' />
            <Skeleton className='mt-2 h-3 w-48' />
          </div>
          <div className='px-4 py-3'>
            <Skeleton className='h-4 w-32' />
            <Skeleton className='mt-2 h-3 w-48' />
          </div>
        </div>
      ) : statusQuery.isError ? (
        <div className='border-t px-4 py-3'>
          <div className='text-destructive flex flex-wrap items-center justify-between gap-2 text-xs'>
            <span>
              {statusQuery.error instanceof Error
                ? statusQuery.error.message
                : t('Failed to load test status')}
            </span>
            <Button
              variant='outline'
              size='sm'
              onClick={() => void statusQuery.refetch()}
            >
              {t('Retry')}
            </Button>
          </div>
        </div>
      ) : jobs.length === 0 ? (
        <div className='text-muted-foreground border-t px-4 py-5 text-center text-xs'>
          {t('No tests queued yet.')}
        </div>
      ) : (
        <ul className='divide-y border-t'>
          {jobs.map((job) => {
            const meta = COMPREHENSIVE_TEST_META[job.test_type]
            const Icon = meta?.icon ?? Activity
            const active = isActiveShowcaseJob(job)
            const progressValue =
              job.source === 'fingerprint' && job.progress > 0
                ? job.progress
                : null
            return (
              <li
                key={jobKey(job)}
                className='flex items-start gap-2.5 px-4 py-3'
              >
                <span
                  className={cn(
                    'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md',
                    meta?.tone ?? 'bg-muted text-muted-foreground'
                  )}
                >
                  <Icon className='size-3.5' />
                </span>
                <div className='min-w-0 flex-1 space-y-1'>
                  <div className='flex flex-wrap items-center gap-x-2 gap-y-1'>
                    <span className='text-sm font-medium'>
                      {testTypeTitle(t, job.test_type)}
                    </span>
                    <span className='text-muted-foreground truncate text-xs'>
                      {job.model_display || job.model}
                    </span>
                    <span className='text-muted-foreground ml-auto shrink-0 text-[11px]'>
                      {new Date(job.created_at * 1000).toLocaleString()}
                    </span>
                  </div>
                  <div className='text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-xs'>
                    <span>{job.group}</span>
                    <span>·</span>
                    <span className='truncate'>{job.model}</span>
                    {job.source === 'fingerprint' && active ? (
                      <span>· {job.progress}%</span>
                    ) : null}
                  </div>
                  {active ? (
                    <Progress value={progressValue} className='pt-1' />
                  ) : null}
                  {job.status === 'failed' && job.error ? (
                    <p className='text-destructive line-clamp-2 text-xs'>
                      {job.error}
                    </p>
                  ) : null}
                </div>
                <div className='flex shrink-0 flex-col items-end gap-1'>
                  {statusPill(job, t)}
                  {job.status === 'done' && onOpenShowcase ? (
                    <Button
                      variant='ghost'
                      size='sm'
                      className='h-6 px-1.5 text-[11px]'
                      onClick={onOpenShowcase}
                    >
                      {t('View in showcase')}
                      <ArrowRight className='size-3' />
                    </Button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
