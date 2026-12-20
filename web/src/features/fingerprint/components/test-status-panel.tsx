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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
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
    <Card className='bg-card/80 backdrop-blur-sm'>
      <CardHeader className='pb-3'>
        <div className='flex items-start justify-between gap-3'>
          <div className='space-y-1'>
            <CardTitle className='flex flex-wrap items-center gap-2 text-base'>
              <span className='bg-primary/10 text-primary flex size-7 items-center justify-center rounded-lg'>
                <Activity className='size-4' />
              </span>
              {t('Test status')}
              {activeCount > 0 ? (
                <Badge variant='secondary'>
                  <Loader2 className='animate-spin' />
                  {t('{{count}} in progress', { count: activeCount })}
                </Badge>
              ) : null}
            </CardTitle>
            <CardDescription>
              {t(
                'Tests run in the server queue. You can leave this page — status updates here and a notice appears when a test finishes.'
              )}
            </CardDescription>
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
      </CardHeader>
      <CardContent>
        {statusQuery.isLoading ? (
          <div className='space-y-2'>
            <Skeleton className='h-16 w-full rounded-lg' />
            <Skeleton className='h-16 w-full rounded-lg' />
          </div>
        ) : statusQuery.isError ? (
          <div className='border-destructive/30 bg-destructive/5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-sm'>
            <span className='text-destructive'>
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
        ) : jobs.length === 0 ? (
          <div className='bg-muted/30 text-muted-foreground flex items-center gap-2 rounded-lg border border-dashed px-3 py-4 text-sm'>
            <Activity className='size-4 shrink-0' />
            {t(
              'No tests submitted yet. After you start a test, its queued, testing and completed status will appear here.'
            )}
          </div>
        ) : (
          <ul className='space-y-2'>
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
                  className='bg-background/80 rounded-lg border p-3'
                >
                  <div className='flex items-start gap-3'>
                    <span
                      className={cn(
                        'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg',
                        meta?.tone ?? 'bg-muted text-muted-foreground'
                      )}
                    >
                      <Icon className='size-4' />
                    </span>
                    <div className='min-w-0 flex-1 space-y-1'>
                      <div className='flex flex-wrap items-center gap-x-2 gap-y-1'>
                        <span className='text-sm font-medium'>
                          {testTypeTitle(t, job.test_type)}
                        </span>
                        <span className='text-muted-foreground truncate text-xs'>
                          {job.model_display || job.model}
                        </span>
                        <span className='text-muted-foreground ml-auto text-xs'>
                          {new Date(job.created_at * 1000).toLocaleString()}
                        </span>
                      </div>
                      <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs'>
                        <span>{job.group}</span>
                        <span>·</span>
                        <span>{job.model}</span>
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
                    <div className='flex shrink-0 flex-col items-end gap-1.5'>
                      {statusPill(job, t)}
                      {job.status === 'done' && onOpenShowcase ? (
                        <Button
                          variant='ghost'
                          size='sm'
                          className='h-7 px-2 text-xs'
                          onClick={onOpenShowcase}
                        >
                          {t('View in showcase')}
                          <ArrowRight className='size-3.5' />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
