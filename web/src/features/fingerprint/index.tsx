import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronRight,
  Fingerprint as FingerprintIcon,
  RefreshCw,
  SquareTerminal,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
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
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  createFingerprintJob,
  deleteFingerprintJob,
  getFingerprintCatalog,
  getFingerprintJob,
  listFingerprintJobs,
  type FingerprintAnalysis,
  type FingerprintDecision,
  type FingerprintJobSummary,
  type FingerprintSampleState,
  type FingerprintUsage,
} from './api'
import { FingerprintDetailDialog } from './components/fingerprint-detail-dialog'
import { ProbeGallery } from './components/probe-gallery'
import { ProbeTestPanel } from './components/probe-test-panel'
import { FingerprintPalette } from './components/fingerprint-palette'
import { FingerprintResult } from './components/fingerprint-result'
import { useModelMatchCelebration } from './lib/use-model-match-celebration'
import { generateChallenges } from './vendor/shared/challenge-browser'

import './fingerprint.css'

const PAGE_SIZE = 20
const POLL_INTERVAL = 700
const ALL = '__all__'

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return '—'
  return `${(value * 100).toFixed(2)}%`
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

function sampleRatio(sample: FingerprintSampleState): number {
  if (sample.status === 'done' || sample.status === 'failed') return 100
  if (!sample.expected_count || sample.expected_count <= 0) return 0
  return Math.min(
    100,
    Math.round((sample.parsed_numbers / sample.expected_count) * 100)
  )
}

export function Fingerprint() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  // 记录本身人人可看，删除只给管理员；服务端还有 AdminAuth 兜底。
  const canDelete = (currentUser?.role ?? 0) >= ROLE.ADMIN

  const [pageTab, setPageTab] = useState<'test' | 'gallery'>('test')
  const [fpTab, setFpTab] = useState<'probe' | 'detect' | 'records'>('probe')
  const [group, setGroup] = useState('')
  const [model, setModel] = useState('')
  const [jobId, setJobId] = useState<number | null>(null)
  const [jobStatus, setJobStatus] = useState<string>('')
  const [stage, setStage] = useState<string>('')
  const [progress, setProgress] = useState(0)
  const [samples, setSamples] = useState<FingerprintSampleState[]>([])
  const [analysis, setAnalysis] = useState<FingerprintAnalysis | null>(null)
  const [usageTotal, setUsageTotal] = useState<FingerprintUsage | null>(null)
  const [errorText, setErrorText] = useState('')
  const [showRaw, setShowRaw] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [offset, setOffset] = useState(0)
  const [filterGroup, setFilterGroup] = useState(ALL)
  const [filterModel, setFilterModel] = useState(ALL)
  const [detailId, setDetailId] = useState<number | null>(null)
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)
  const liveRef = useRef<HTMLDivElement | null>(null)
  const timerRef = useRef<number | null>(null)

  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })

  const groups = useMemo(() => catalogQuery.data ?? [], [catalogQuery.data])
  const models = useMemo(
    () => groups.find((item) => item.group === group)?.models ?? [],
    [groups, group]
  )
  const filterModels = useMemo(() => {
    if (filterGroup === ALL) {
      return Array.from(new Set(groups.flatMap((item) => item.models))).sort()
    }
    return groups.find((item) => item.group === filterGroup)?.models ?? []
  }, [groups, filterGroup])

  const jobsQuery = useQuery({
    queryKey: ['fingerprint', 'jobs', offset, filterGroup, filterModel],
    queryFn: () =>
      listFingerprintJobs({
        limit: PAGE_SIZE,
        offset,
        group: filterGroup === ALL ? undefined : filterGroup,
        model: filterModel === ALL ? undefined : filterModel,
      }),
    staleTime: 10_000,
  })

  useEffect(() => {
    if (filterModel !== ALL && !filterModels.includes(filterModel)) {
      setFilterModel(ALL)
    }
  }, [filterModel, filterModels])

  useEffect(() => {
    if (!group && groups.length > 0) setGroup(groups[0].group)
  }, [group, groups])

  useEffect(() => {
    if (models.length === 0) {
      if (model) setModel('')
      return
    }
    if (!models.includes(model)) setModel(models[0])
  }, [models, model])

  const stopPolling = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
  }

  useEffect(() => stopPolling, [])

  const pollJob = (id: number) => {
    stopPolling()
    timerRef.current = window.setInterval(async () => {
      try {
        const detail = await getFingerprintJob(id)
        setJobStatus(detail.job.status)
        setStage(detail.job.stage)
        setProgress(detail.job.progress)
        if (Array.isArray(detail.samples)) setSamples(detail.samples)
        if (detail.usage_total) setUsageTotal(detail.usage_total)
        // 任务没跑完时后端可能给空对象，别让空壳把结果区渲染崩。
        if (detail.analysis && detail.analysis.decision) {
          setAnalysis(detail.analysis)
        }
        if (detail.job.error) setErrorText(detail.job.error)
        if (detail.job.status === 'done' || detail.job.status === 'failed') {
          stopPolling()
          setProgress(100)
          if (detail.job.status === 'failed' && !detail.job.error) {
            setErrorText(t('Detection failed'))
          }
          void jobsQuery.refetch()
        }
      } catch (error: unknown) {
        stopPolling()
        setErrorText(error instanceof Error ? error.message : String(error))
      }
    }, POLL_INTERVAL)
  }

  const running = jobStatus === 'queued' || jobStatus === 'running'

  // 实时输出窗口跟随正在跑的那一条；都跑完了就停在最后一条。
  const activeIndex = useMemo(() => {
    const index = samples.findIndex((item) => item.status === 'running')
    if (index >= 0) return index
    for (let cursor = samples.length - 1; cursor >= 0; cursor -= 1) {
      if (samples[cursor]?.text) return cursor
    }
    return -1
  }, [samples])

  const activeSample = activeIndex >= 0 ? samples[activeIndex] : null
  const liveText = activeSample?.text ?? ''

  useEffect(() => {
    const element = liveRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [liveText])

  const runDetection = async () => {
    if (!group || !model || submitting) return
    setSubmitting(true)
    setErrorText('')
    setAnalysis(null)
    setUsageTotal(null)
    setShowRaw(false)
    setProgress(0)
    setJobStatus('queued')
    setStage('queued')
    const challenges = generateChallenges(3).map((item) => ({
      id: item.id,
      prompt: item.prompt,
      expected_count: item.expected_count,
    }))
    setSamples(
      challenges.map((item, index) => ({
        index,
        prompt: item.prompt,
        expected_count: item.expected_count,
        status: 'pending' as const,
        parsed_numbers: 0,
      }))
    )
    try {
      const job = await createFingerprintJob({
        group,
        model,
        model_display: model,
        challenges,
      })
      setJobId(job.id)
      pollJob(job.id)
      void jobsQuery.refetch()
    } catch (error: unknown) {
      setErrorText(error instanceof Error ? error.message : String(error))
      setJobStatus('failed')
    } finally {
      setSubmitting(false)
    }
  }

  const jobs = jobsQuery.data?.jobs ?? []
  const total = jobsQuery.data?.total ?? 0

  const handleDeleteRecord = async () => {
    if (pendingDeleteId === null || deleting) return
    setDeleting(true)
    try {
      await deleteFingerprintJob(pendingDeleteId)
      toast.success(t('Record deleted'))
      if (detailId === pendingDeleteId) setDetailId(null)
      setPendingDeleteId(null)
      await jobsQuery.refetch()
      void queryClient.invalidateQueries({ queryKey: ['fingerprint', 'job'] })
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setDeleting(false)
    }
  }

  // 命中所测模型且置信度达标时，和上游结果页一样撒彩带。
  useModelMatchCelebration(analysis, model, true)
  const groupOptions = groups.map((item) => ({
    value: item.group,
    label: item.group,
  }))
  const modelOptions = models.map((item) => ({ value: item, label: item }))

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='flex items-center gap-2'>
          <FingerprintIcon className='size-5' />
          {t('Detection Center')}
        </span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Badge
          variant={
            running
              ? 'secondary'
              : jobStatus === 'failed'
                ? 'destructive'
                : 'outline'
          }
        >
          {running ? t('Running on the server') : t('Idle')}
        </Badge>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        <div className='space-y-4'>
          <div className='flex flex-wrap items-center gap-2'>
            <Button
              variant={pageTab === 'test' ? 'default' : 'outline'}
              size='sm'
              onClick={() => setPageTab('test')}
            >
              {t('Test area')}
            </Button>
            <Button
              variant={pageTab === 'gallery' ? 'default' : 'outline'}
              size='sm'
              onClick={() => setPageTab('gallery')}
            >
              {t('Showcase')}
            </Button>
          </div>

          {pageTab === 'gallery' ? (
            <ProbeGallery />
          ) : (
            <>
              <div className='flex flex-wrap items-center gap-2 border-b pb-2'>
                <Button
                  variant={fpTab === 'probe' ? 'secondary' : 'ghost'}
                  size='sm'
                  onClick={() => setFpTab('probe')}
                >
                  {t('Comprehensive tests')}
                </Button>
                <Button
                  variant={fpTab === 'detect' ? 'secondary' : 'ghost'}
                  size='sm'
                  onClick={() => setFpTab('detect')}
                >
                  {t('Fingerprint detection')}
                </Button>
                <Button
                  variant={fpTab === 'records' ? 'secondary' : 'ghost'}
                  size='sm'
                  onClick={() => setFpTab('records')}
                >
                  {t('Detection records')}
                </Button>
              </div>

              {fpTab === 'probe' ? <ProbeTestPanel /> : null}

              {fpTab === 'detect' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('Detect a model')}</CardTitle>
              <CardDescription>
                {t(
                  'The task is queued and executed by our server: three numeric challenges go upstream, then the fingerprint is scored against the reference bank. You can close this page and come back later.'
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className='space-y-4'>
              <div className='flex flex-wrap items-end gap-3'>
                <div className='flex flex-col gap-1 text-sm'>
                  <span className='text-muted-foreground'>{t('Group')}</span>
                  <Select
                    items={groupOptions}
                    value={group}
                    onValueChange={(value) => setGroup(value as string)}
                  >
                    <SelectTrigger className='w-52'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {groupOptions.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <div className='flex flex-col gap-1 text-sm'>
                  <span className='text-muted-foreground'>{t('Model')}</span>
                  <Select
                    items={modelOptions}
                    value={model}
                    onValueChange={(value) => setModel(value as string)}
                  >
                    <SelectTrigger className='w-64'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {modelOptions.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  onClick={() => void runDetection()}
                  disabled={!group || !model || submitting || running}
                >
                  {running ? t('Detecting...') : t('Start detection')}
                </Button>
                {jobId ? (
                  <span className='text-muted-foreground text-xs'>
                    {t('Task')} #{jobId}
                  </span>
                ) : null}
              </div>

              <p className='text-muted-foreground text-xs'>
                {t(
                  'Each run sends three real requests upstream and consumes the channel quota: about 300 numbers per challenge, plus prompts.'
                )}
              </p>

              {running || progress > 0 ? (
                <div className='space-y-1'>
                  <Progress value={progress} />
                  <div className='text-muted-foreground flex justify-between text-xs'>
                    <span>
                      {stage === 'queued'
                        ? t('Queued')
                        : stage === 'sampling'
                          ? t('Sampling upstream')
                          : stage === 'scoring'
                            ? t('Scoring against the reference bank')
                            : t('Finished')}
                    </span>
                    <span>{progress}%</span>
                  </div>
                </div>
              ) : null}

              {samples.length > 0 ? (
                <div className='space-y-2'>
                  <div className='flex items-center gap-2 text-sm font-medium'>
                    <SquareTerminal className='text-muted-foreground size-4' />
                    {t('Live output')}
                    {activeSample && activeSample.status === 'running' ? (
                      <Badge variant='secondary' className='gap-1'>
                        <Spinner className='size-3' />
                        {t('Streaming from upstream')}
                      </Badge>
                    ) : null}
                    {activeIndex >= 0 ? (
                      <span className='text-muted-foreground ml-auto text-xs'>
                        {t('Sample')} {activeIndex + 1} · {t('Numbers so far')}{' '}
                        {activeSample?.parsed_numbers ?? 0}/
                        {activeSample?.expected_count ?? 0}
                      </span>
                    ) : null}
                  </div>
                  <div
                    ref={liveRef}
                    className='bg-muted/40 max-h-72 min-h-24 overflow-auto rounded-md border p-3 font-mono text-xs whitespace-pre-wrap'
                  >
                    {liveText ||
                      (running ? (
                        <span className='text-muted-foreground'>
                          {t('Waiting for the first token')}
                        </span>
                      ) : (
                        <span className='text-muted-foreground'>
                          {t('No live output yet')}
                        </span>
                      ))}
                  </div>
                  <div className='space-y-2'>
                    {samples.map((sample, index) => (
                      <div
                        key={index}
                        className='rounded-md border p-2 text-sm'
                      >
                        <div className='flex flex-wrap items-center gap-2'>
                          <Badge
                            variant={
                              sample.status === 'done'
                                ? 'default'
                                : sample.status === 'failed'
                                  ? 'destructive'
                                  : 'secondary'
                            }
                          >
                            {t('Sample')} {index + 1}
                          </Badge>
                          <span className='text-muted-foreground'>
                            {t('Requested')} {sample.expected_count} ·{' '}
                            {t('Parsed')} {sample.parsed_numbers}
                          </span>
                          {sample.status === 'failed' ? (
                            <span className='text-destructive'>
                              {sample.error || t('Sampling failed')}
                            </span>
                          ) : null}
                          {sample.model ? (
                            <span className='text-muted-foreground ml-auto text-xs'>
                              {sample.model}
                            </span>
                          ) : null}
                        </div>
                        <div className='mt-2 flex items-center gap-2'>
                          <Progress
                            value={sampleRatio(sample)}
                            className='h-1.5'
                          />
                          <span className='text-muted-foreground w-10 text-right text-xs'>
                            {sampleRatio(sample)}%
                          </span>
                        </div>
                        <details className='mt-1'>
                          <summary className='text-muted-foreground cursor-pointer text-xs'>
                            {t('Show prompt')}
                          </summary>
                          <p className='text-muted-foreground mt-1 text-xs break-words'>
                            {sample.prompt}
                          </p>
                        </details>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {errorText ? (
                <p className='text-destructive text-sm'>{errorText}</p>
              ) : null}

              {analysis ? (
                <div className='space-y-4 border-t pt-4'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Badge variant={decisionVariant(analysis.decision)}>
                      {t(decisionLabel(analysis.decision))}
                    </Badge>
                    <span className='text-muted-foreground text-sm'>
                      {t('Valid answers')}: {analysis.used_outputs}/3
                    </span>
                    {analysis.sequence ? (
                      <span className='text-muted-foreground text-xs'>
                        {t('Sequence shape')}:{' '}
                        {analysis.sequence.model_like
                          ? t('language-like')
                          : t('program-like')}
                      </span>
                    ) : null}
                  </div>
                  <p className='text-muted-foreground text-sm'>
                    {analysis.evidence?.reason}
                  </p>

                  <FingerprintResult analysis={analysis} />

                  {usageTotal ? (
                    <p className='text-muted-foreground text-xs'>
                      {t('Token usage')}: {t('Input')}{' '}
                      {usageTotal.prompt_tokens} · {t('Output')}{' '}
                      {usageTotal.completion_tokens} · {t('Total')}{' '}
                      {usageTotal.total_tokens}
                    </p>
                  ) : null}

                  {Array.isArray(analysis.diagnostics) &&
                  analysis.diagnostics.length > 0 ? (
                    <div className='space-y-1'>
                      <div className='text-sm font-medium'>
                        {t('Number parsing')}
                      </div>
                      {analysis.diagnostics.map((item) => (
                        <div
                          key={item.index}
                          className='text-muted-foreground flex flex-wrap gap-2 text-xs'
                        >
                          <span>
                            {t('Sample')} {item.index + 1}
                          </span>
                          <span>
                            {item.parsed_numbers}/{item.minimum_numbers}
                          </span>
                          <span>
                            {item.accepted ? t('accepted') : t('rejected')}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <div>
                    <Button
                      variant='outline'
                      size='sm'
                      onClick={() => setShowRaw((previous) => !previous)}
                    >
                      {showRaw ? t('Hide raw replies') : t('Show raw replies')}
                    </Button>
                    {showRaw ? (
                      <div className='mt-2 space-y-2'>
                        {samples.map((sample, index) =>
                          sample.text ? (
                            <pre
                              key={index}
                              className='bg-muted max-h-48 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap'
                            >
                              {sample.text}
                            </pre>
                          ) : null
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
              ) : null}

              {fpTab === 'records' ? (
          <Card>
            <CardHeader>
              <CardTitle>{t('Detection records')}</CardTitle>
              <CardDescription>
                {t(
                  'Every finished task is public: which group and model was tested, what the bank said and how each candidate scored. Who ran it stays private. Click a record to open its details.'
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className='space-y-3'>
              <div className='flex flex-wrap items-center gap-2'>
                <Select
                  items={[
                    { value: ALL, label: t('All groups') },
                    ...groupOptions,
                  ]}
                  value={filterGroup}
                  onValueChange={(value) => {
                    setFilterGroup(value as string)
                    setOffset(0)
                  }}
                >
                  <SelectTrigger size='sm' className='w-44'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      <SelectItem value={ALL}>{t('All groups')}</SelectItem>
                      {groupOptions.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Select
                  items={[
                    { value: ALL, label: t('All models') },
                    ...filterModels.map((item) => ({
                      value: item,
                      label: item,
                    })),
                  ]}
                  value={filterModel}
                  onValueChange={(value) => {
                    setFilterModel(value as string)
                    setOffset(0)
                  }}
                >
                  <SelectTrigger size='sm' className='w-52'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      <SelectItem value={ALL}>{t('All models')}</SelectItem>
                      {filterModels.map((item) => (
                        <SelectItem key={item} value={item}>
                          {item}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Button
                  variant='ghost'
                  size='sm'
                  className='ml-auto'
                  onClick={() => void jobsQuery.refetch()}
                >
                  <RefreshCw className='mr-1 size-4' />
                  {t('Refresh')}
                </Button>
              </div>
              {jobs.length === 0 ? (
                <p className='text-muted-foreground text-sm'>
                  {t('No records yet')}
                </p>
              ) : (
                <div className='divide-y rounded-md border text-sm'>
                  {jobs.map((job: FingerprintJobSummary) => (
                    <div
                      key={job.id}
                      role='button'
                      tabIndex={0}
                      aria-label={`${t('Detection record')} #${job.id}`}
                      className='hover:bg-muted/40 focus-visible:bg-muted/40 px-3 py-2 transition-colors'
                      onClick={() => setDetailId(job.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          setDetailId(job.id)
                        }
                      }}
                    >
                      <div className='flex flex-wrap items-center gap-2'>
                        {job.palette && job.palette.length > 0 ? (
                          <FingerprintPalette
                            cells={job.palette}
                            label={job.prediction_name || job.model}
                            className='fp-record-palette size-9 shrink-0'
                          />
                        ) : null}
                        <Badge variant={decisionVariant(job.decision)}>
                          {job.decision
                            ? t(decisionLabel(job.decision))
                            : job.status === 'failed'
                              ? t('Failed')
                              : t('Pending')}
                        </Badge>
                        <span className='font-medium'>
                          {job.prediction_name || job.model_display}
                        </span>
                        <span className='text-muted-foreground'>
                          {job.group} · {job.model}
                        </span>
                        {job.status === 'running' || job.status === 'queued' ? (
                          <span className='text-muted-foreground text-xs'>
                            {job.progress}%
                          </span>
                        ) : null}
                        <span className='text-muted-foreground ml-auto text-xs'>
                          {new Date(job.created_at * 1000).toLocaleString()}
                        </span>
                        {canDelete ? (
                          <Button
                            variant='ghost'
                            size='icon-sm'
                            className='text-muted-foreground hover:text-destructive'
                            aria-label={t('Delete this record')}
                            onClick={(event) => {
                              event.stopPropagation()
                              setPendingDeleteId(job.id)
                            }}
                          >
                            <Trash2 className='size-4' />
                          </Button>
                        ) : null}
                        <ChevronRight className='text-muted-foreground size-4 shrink-0' />
                      </div>
                      <div className='text-muted-foreground mt-1 text-xs'>
                        {job.used_outputs >= 3
                          ? formatPercent(job.probability)
                          : '—'}{' '}
                        · {t('Valid answers')}: {job.used_outputs}/3
                        {job.error ? ` · ${job.error}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className='flex items-center justify-between'>
                <span className='text-muted-foreground text-xs'>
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
              ) : null}
            </>
          )}

          <FingerprintDetailDialog
            jobId={detailId}
            onClose={() => setDetailId(null)}
            canDelete={canDelete}
            onDelete={(id) => {
              setDetailId(null)
              setPendingDeleteId(id)
            }}
          />

          <AlertDialog
            open={pendingDeleteId !== null}
            onOpenChange={(open) => {
              if (!open && !deleting) setPendingDeleteId(null)
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('Delete this record?')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t(
                    'The record and the public conclusion it wrote are removed permanently. This cannot be undone.'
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
                  onClick={() => void handleDeleteRecord()}
                >
                  {deleting ? t('Deleting...') : t('Delete')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
