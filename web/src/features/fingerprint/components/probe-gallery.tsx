import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  CircleMinus,
  CircleX,
  GalleryHorizontalEnd,
  Globe2,
  Info,
  Loader2,
  Mail,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UserRound,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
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
import type { ComprehensiveTestType } from '../probe-api'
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
import {
  COMPREHENSIVE_TEST_META,
  COMPREHENSIVE_TEST_ORDER,
  testTypeTitle,
} from './test-meta'

const PAGE_SIZE = 10
const ALL = '__all__'

type Translate = (key: string, options?: Record<string, unknown>) => string

type PendingDelete = {
  source: ShowcaseJob['source']
  id: number
}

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
  if (job.source === 'fingerprint') {
    return {
      label: t(decisionLabel(job.decision)),
      variant: decisionVariant(job.decision),
      Icon: decisionIcon(job.decision),
      spin: false,
    }
  }
  return job.result?.passed
    ? {
        label: t('Passed'),
        variant: 'default' as const,
        Icon: CheckCircle2,
        spin: false,
      }
    : {
        label: t('Not passed'),
        variant: 'outline' as const,
        Icon: CircleMinus,
        spin: false,
      }
}

export function ProbeGallery() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const isAdmin = (currentUser?.role ?? 0) >= ROLE.ADMIN

  const [scope, setScope] = useState<ShowcaseScope>('personal')
  const [testType, setTestType] = useState(ALL)
  const [group, setGroup] = useState(ALL)
  const [model, setModel] = useState(ALL)
  const [offset, setOffset] = useState(0)
  const [detailJob, setDetailJob] = useState<ShowcaseJob | null>(null)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)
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
  }, [groups, group])
  const modelOptions = [
    { value: ALL, label: t('All models') },
    ...modelNames.map((item) => ({ value: item, label: item })),
  ]
  const typeOptions = [
    { value: ALL, label: t('All types') },
    ...COMPREHENSIVE_TEST_ORDER.map((item) => ({
      value: item,
      label: t(COMPREHENSIVE_TEST_META[item].title),
    })),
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
    queryKey: [
      ...SHOWCASE_QUERY_KEY,
      'list',
      scope,
      testType,
      group,
      model,
      offset,
    ],
    queryFn: () =>
      listShowcaseJobs({
        scope,
        test_type:
          testType === ALL ? undefined : (testType as ComprehensiveTestType),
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
  const hasFilters = testType !== ALL || group !== ALL || model !== ALL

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
      await deleteShowcaseJob(pendingDelete)
      toast.success(t('Record deleted'))
      if (
        detailJob &&
        detailJob.source === pendingDelete.source &&
        detailJob.id === pendingDelete.id
      ) {
        setDetailJob(null)
      }
      setPendingDelete(null)
      await queryClient.invalidateQueries({ queryKey: SHOWCASE_QUERY_KEY })
      if (pendingDelete.source === 'fingerprint') {
        void queryClient.invalidateQueries({
          queryKey: ['fingerprint', 'job'],
        })
      }
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setDeleting(false)
    }
  }

  const detailFingerprintId =
    detailJob?.source === 'fingerprint' ? detailJob.id : null
  const detailProbe = detailJob?.source === 'probe' ? detailJob : null
  const detailProbeStatus = detailProbe ? statusInfo(detailProbe, t) : null
  let emptyDescription = t(
    'Submit a test in the test area; its record will appear here.'
  )
  if (hasFilters) {
    emptyDescription = t('No records match the current filters.')
  } else if (scope === 'all') {
    emptyDescription = t(
      'No public results yet. Completed tests will appear here.'
    )
  }

  return (
    <>
      <Card className='overflow-hidden'>
        <CardHeader className='bg-muted/20 space-y-4 border-b'>
          <div className='flex flex-wrap items-start justify-between gap-3'>
            <div className='space-y-1'>
              <CardTitle className='flex items-center gap-2'>
                <span className='bg-primary/10 text-primary flex size-8 items-center justify-center rounded-lg'>
                  <GalleryHorizontalEnd className='size-4' />
                </span>
                {t('Showcase')}
              </CardTitle>
              <CardDescription>
                {scope === 'all'
                  ? t(
                      'All-site results only show completed tests and do not represent every test result. The user who ran a test is never shown.'
                    )
                  : t(
                      'Tests you submit are queued and executed on the server; refresh or come back later to see results.'
                    )}
              </CardDescription>
            </div>
            <Button
              variant='outline'
              size='sm'
              onClick={() => void listQuery.refetch()}
              disabled={listQuery.isFetching}
            >
              <RefreshCw
                className={cn(
                  'mr-1 size-4',
                  listQuery.isFetching && 'animate-spin'
                )}
              />
              {t('Refresh')}
            </Button>
          </div>

          <div className='flex flex-col gap-3'>
            <Tabs
              value={scope}
              onValueChange={(value) => switchScope(value as ShowcaseScope)}
            >
              <TabsList className='grid w-full grid-cols-2 sm:w-fit'>
                <TabsTrigger value='personal' className='px-3'>
                  <UserRound />
                  {t('My tests')}
                </TabsTrigger>
                <TabsTrigger value='all' className='px-3'>
                  <Globe2 />
                  {t('All-site tests')}
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div className='flex flex-wrap items-center gap-2'>
              <Combobox
                options={typeOptions}
                aria-label={t('Test type')}
                placeholder={t('Test type')}
                className='h-8 w-full text-sm sm:w-44'
                value={testType}
                onValueChange={(value) => {
                  setTestType(value ?? ALL)
                  setOffset(0)
                }}
              />
              <Combobox
                options={groupOptions}
                aria-label={t('Group')}
                placeholder={t('Group')}
                className='h-8 w-full text-sm sm:w-44'
                value={group}
                onValueChange={(value) => {
                  setGroup(value ?? ALL)
                  setModel(ALL)
                  setOffset(0)
                }}
              />
              <Combobox
                options={modelOptions}
                aria-label={t('Model')}
                placeholder={t('Model')}
                className='h-8 w-full text-sm sm:w-56'
                value={model}
                onValueChange={(value) => {
                  setModel(value ?? ALL)
                  setOffset(0)
                }}
              />
              {hasFilters ? (
                <Button
                  variant='ghost'
                  size='sm'
                  onClick={() => {
                    setTestType(ALL)
                    setGroup(ALL)
                    setModel(ALL)
                    setOffset(0)
                  }}
                >
                  {t('Clear filters')}
                </Button>
              ) : null}
            </div>

            {scope === 'all' ? (
              <div className='text-muted-foreground bg-background/70 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs'>
                <Info className='mt-0.5 size-3.5 shrink-0' />
                <span>
                  {t(
                    'Only completed tests are listed. Tests run in a server-side queue, so new results may take a moment to appear.'
                  )}
                </span>
              </div>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className='space-y-4'>
          {listQuery.isLoading ? (
            <div className='grid gap-3 lg:grid-cols-2'>
              <Skeleton className='h-44 w-full rounded-xl' />
              <Skeleton className='h-44 w-full rounded-xl' />
              <Skeleton className='h-44 w-full rounded-xl' />
              <Skeleton className='h-44 w-full rounded-xl' />
            </div>
          ) : listQuery.isError ? (
            <div className='border-destructive/30 bg-destructive/5 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm'>
              <span className='text-destructive'>
                {listQuery.error instanceof Error
                  ? listQuery.error.message
                  : t('Failed to load records')}
              </span>
              <Button
                variant='outline'
                size='sm'
                onClick={() => void listQuery.refetch()}
              >
                {t('Retry')}
              </Button>
            </div>
          ) : jobs.length === 0 ? (
            <Empty className='bg-muted/10 min-h-[220px] border'>
              <EmptyMedia variant='icon'>
                <GalleryHorizontalEnd />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>{t('No records yet')}</EmptyTitle>
                <EmptyDescription>{emptyDescription}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className='grid gap-3 lg:grid-cols-2'>
              {jobs.map((job) => {
                const meta = COMPREHENSIVE_TEST_META[job.test_type]
                const TypeIcon = meta?.icon ?? GalleryHorizontalEnd
                const status = statusInfo(job, t)
                const StatusIcon = status.Icon
                const active = isActiveShowcaseJob(job)
                const progressValue =
                  job.source === 'fingerprint' && job.progress > 0
                    ? job.progress
                    : null
                return (
                  <article
                    key={`${job.source}-${job.id}`}
                    className='bg-background flex flex-col rounded-xl border p-4 transition-shadow hover:shadow-xs'
                  >
                    <div className='flex items-start gap-3'>
                      <span
                        className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-lg',
                          meta?.tone ?? 'bg-muted text-muted-foreground'
                        )}
                      >
                        <TypeIcon className='size-4' />
                      </span>
                      <div className='min-w-0 flex-1 space-y-1'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='text-sm font-semibold'>
                            {testTypeTitle(t, job.test_type)}
                          </span>
                          <Badge variant={status.variant}>
                            <StatusIcon
                              className={status.spin ? 'animate-spin' : ''}
                            />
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

                    {active ? (
                      <Progress value={progressValue} className='mt-3' />
                    ) : null}

                    {job.source === 'fingerprint' ? (
                      <div className='bg-muted/20 mt-3 flex items-center gap-3 rounded-lg border p-2.5'>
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
                            {job.used_outputs >= 3
                              ? formatPercent(job.probability)
                              : '—'}{' '}
                            · {t('Valid answers')}: {job.used_outputs}/3
                            {active && job.progress > 0
                              ? ` · ${job.progress}%`
                              : ''}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        {job.test_type === 'iq' &&
                        job.status === 'done' &&
                        job.render_url ? (
                          <div className='mt-3 max-w-md overflow-hidden rounded-lg border bg-white'>
                            <iframe
                              title={`${t('IQ test')} #${job.id}`}
                              src={job.render_url}
                              sandbox=''
                              loading='lazy'
                              className='pointer-events-none h-48 w-full'
                            />
                          </div>
                        ) : null}
                        <div className='mt-3 space-y-1.5 text-sm'>
                          {job.result?.summary ? (
                            <p className='text-foreground/90 line-clamp-3 leading-relaxed'>
                              {job.result.summary}
                            </p>
                          ) : null}
                          {job.error ? (
                            <p className='text-destructive text-xs break-words'>
                              {job.error}
                            </p>
                          ) : null}
                          {scope === 'personal' && job.email ? (
                            <p className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                              <Mail className='size-3.5' />
                              {t('Report email')}: {job.email}
                            </p>
                          ) : null}
                        </div>
                      </>
                    )}

                    {job.source === 'fingerprint' && job.error ? (
                      <p className='text-destructive mt-2 text-xs break-words'>
                        {job.error}
                      </p>
                    ) : null}

                    <div className='mt-auto flex flex-wrap items-center gap-1 border-t pt-3'>
                      <Button
                        size='sm'
                        variant='secondary'
                        className='h-8'
                        onClick={() => setDetailJob(job)}
                      >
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
                              onClick={() =>
                                setPendingDelete({
                                  source: job.source,
                                  id: job.id,
                                })
                              }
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
              {total === 0 ? 0 : offset + 1}-
              {Math.min(offset + PAGE_SIZE, total)} / {total}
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
        </CardContent>
      </Card>

      <Dialog
        open={detailProbe !== null}
        onOpenChange={(open) => {
          if (!open) setDetailJob(null)
        }}
        title={
          detailProbe
            ? `${testTypeTitle(t, detailProbe.test_type)} · ${detailProbe.model_display || detailProbe.model}`
            : ''
        }
        description={
          detailProbe ? `${detailProbe.group} · ${detailProbe.model}` : ''
        }
        contentClassName='sm:max-w-3xl'
        footer={
          <Button variant='outline' onClick={() => setDetailJob(null)}>
            {t('Close')}
          </Button>
        }
      >
        {detailProbe && detailProbeStatus ? (
          <div className='space-y-3 text-sm'>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge variant={detailProbeStatus.variant}>
                <detailProbeStatus.Icon
                  className={
                    detailProbeStatus.spin ? 'animate-spin' : undefined
                  }
                />
                {detailProbeStatus.label}
              </Badge>
              <span className='text-muted-foreground text-xs'>
                {t('Cost')}: {detailProbe.cost_display || '—'}
              </span>
              {detailProbe.result?.duration_ms ? (
                <span className='text-muted-foreground text-xs'>
                  {t('Duration')}: {detailProbe.result.duration_ms} ms
                </span>
              ) : null}
            </div>
            {detailProbe.error ? (
              <p className='text-destructive break-words'>
                {detailProbe.error}
              </p>
            ) : null}
            {detailProbe.result?.summary ? (
              <p className='leading-relaxed'>{detailProbe.result.summary}</p>
            ) : null}
            {detailProbe.result?.code_checks?.length ? (
              <ul className='list-disc pl-5 text-xs'>
                {detailProbe.result.code_checks.map((check) => (
                  <li key={check.label}>
                    {t(check.label)}: {check.found ? t('found') : t('missing')}
                  </li>
                ))}
              </ul>
            ) : null}
            {detailProbe.result?.tool_name ? (
              <p className='text-xs'>
                {t('Tool call')}: {detailProbe.result.tool_name}{' '}
                {detailProbe.result.tool_args}
              </p>
            ) : null}
            {detailProbe.result?.code ? (
              <p className='text-muted-foreground font-mono text-xs break-all'>
                {t('Verification code')}: {detailProbe.result.code}
              </p>
            ) : null}
            {detailProbe.result?.reply_preview ? (
              <pre className='bg-muted max-h-48 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap'>
                {detailProbe.result.reply_preview}
              </pre>
            ) : null}
            {detailProbe.test_type === 'iq' && detailProbe.render_url ? (
              <div className='overflow-hidden rounded-md border bg-white'>
                <iframe
                  title={`${t('IQ test')} #${detailProbe.id}`}
                  src={detailProbe.render_url}
                  sandbox=''
                  className='h-[480px] w-full'
                />
              </div>
            ) : null}
            {detailProbe.result?.usage ? (
              <p className='text-muted-foreground text-xs'>
                {t('Token usage')}: {t('Input')}{' '}
                {detailProbe.result.usage.prompt_tokens} · {t('Output')}{' '}
                {detailProbe.result.usage.completion_tokens} · {t('Total')}{' '}
                {detailProbe.result.usage.total_tokens}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      <FingerprintDetailDialog
        jobId={detailFingerprintId}
        onClose={() => setDetailJob(null)}
        canDelete={scope === 'all' && isAdmin}
        onDelete={(id) => {
          setDetailJob(null)
          setPendingDelete({ source: 'fingerprint', id })
        }}
      />

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Delete this record?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.source === 'fingerprint'
                ? t(
                    'The record and the public conclusion it wrote are removed permanently. This cannot be undone.'
                  )
                : t(
                    'The test result and its votes are removed permanently. This cannot be undone.'
                  )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>
              {t('Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant='destructive'
              disabled={deleting}
              onClick={() => void handleDelete()}
            >
              {deleting ? t('Deleting...') : t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
