import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FlaskConical, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import { createFingerprintJob, getFingerprintCatalog } from '../api'
import {
  createProbeJob,
  getProbePricing,
  type ComprehensiveTestType,
} from '../probe-api'
import {
  asFingerprintShowcaseJob,
  asProbeShowcaseJob,
  PERSONAL_STATUS_QUERY_KEY,
  prependStatusJob,
  SHOWCASE_QUERY_KEY,
  type ShowcaseListData,
} from '../showcase-api'
import { formatTestCost } from '../test-cost'
import { generateChallenges } from '../vendor/shared/challenge-browser'
import {
  COMPREHENSIVE_TEST_META,
  COMPREHENSIVE_TEST_ORDER,
  testTypeTitle,
} from './test-meta'
import { TestStatusPanel } from './test-status-panel'

export function ProbeTestPanel({
  onOpenShowcase,
}: {
  onOpenShowcase?: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const statusRef = useRef<HTMLDivElement | null>(null)
  const [group, setGroup] = useState('')
  const [model, setModel] = useState('')
  const [email, setEmail] = useState('')
  const [selected, setSelected] = useState<ComprehensiveTestType[]>([
    ...COMPREHENSIVE_TEST_ORDER,
  ])
  const [pendingQueue, setPendingQueue] = useState<ComprehensiveTestType[]>([])
  const [queueTotal, setQueueTotal] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [errorText, setErrorText] = useState('')

  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })
  const groups = catalogQuery.data ?? []
  const models = useMemo(
    () => groups.find((item) => item.group === group)?.models ?? [],
    [groups, group]
  )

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

  const pricingQuery = useQuery({
    queryKey: ['fingerprint', 'probe', 'pricing', group, model],
    queryFn: () => getProbePricing(group, model),
    enabled: Boolean(group && model),
    staleTime: 30_000,
  })
  const costs = pricingQuery.data

  const groupOptions = groups.map((item) => ({
    value: item.group,
    label: item.group,
  }))
  const modelOptions = models.map((item) => ({ value: item, label: item }))
  const currentTest = pendingQueue[0]
  const currentMeta = currentTest
    ? COMPREHENSIVE_TEST_META[currentTest]
    : undefined
  const currentCost = currentTest ? costs?.[currentTest] : undefined
  const currentCostText = currentTest
    ? formatTestCost(t, currentTest, currentCost)
    : ''
  const canConfirm = Boolean(currentTest && currentCost)

  const toggleTest = (testType: ComprehensiveTestType) => {
    setSelected((previous) =>
      previous.includes(testType)
        ? previous.filter((item) => item !== testType)
        : COMPREHENSIVE_TEST_ORDER.filter(
            (item) => item === testType || previous.includes(item)
          )
    )
  }

  const startQueue = (queue: ComprehensiveTestType[]) => {
    if (!group || !model || queue.length === 0) return
    setErrorText('')
    setQueueTotal(queue.length)
    setPendingQueue(queue)
  }

  const cancelQueue = () => {
    if (submitting) return
    setPendingQueue([])
    setQueueTotal(0)
  }

  const confirmCurrent = async () => {
    if (!currentTest || !canConfirm || submitting) return
    setSubmitting(true)
    setErrorText('')
    try {
      if (currentTest === 'fingerprint') {
        const challenges = generateChallenges(3).map((item) => ({
          id: item.id,
          prompt: item.prompt,
          expected_count: item.expected_count,
        }))
        const job = await createFingerprintJob({
          group,
          model,
          model_display: model,
          challenges,
        })
        queryClient.setQueryData<ShowcaseListData>(
          PERSONAL_STATUS_QUERY_KEY,
          (previous) =>
            prependStatusJob(previous, asFingerprintShowcaseJob(job))
        )
        toast.success(
          `${testTypeTitle(t, 'fingerprint')} ${t('submitted to the server queue')} · #${job.id}`,
          {
            description: t(
              'Follow its progress in Test status; a notice will appear when it finishes.'
            ),
          }
        )
      } else {
        const job = await createProbeJob({
          group,
          model,
          model_display: model,
          test_type: currentTest,
          email: email.trim() || undefined,
        })
        queryClient.setQueryData<ShowcaseListData>(
          PERSONAL_STATUS_QUERY_KEY,
          (previous) => prependStatusJob(previous, asProbeShowcaseJob(job))
        )
        toast.success(
          `${testTypeTitle(t, currentTest)} ${t('submitted to the server queue')} · #${job.id}`,
          {
            description: t(
              'Follow its progress in Test status; a notice will appear when it finishes.'
            ),
          }
        )
      }
      void queryClient.invalidateQueries({ queryKey: SHOWCASE_QUERY_KEY })
      const wasLast = pendingQueue.length <= 1
      setPendingQueue((previous) => previous.slice(1))
      if (wasLast) {
        setQueueTotal(0)
        window.setTimeout(() => {
          statusRef.current?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
          })
        }, 80)
      }
    } catch (error: unknown) {
      setErrorText(error instanceof Error ? error.message : String(error))
      setPendingQueue([])
      setQueueTotal(0)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className='grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]'>
      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2'>
            <span className='bg-primary/10 text-primary flex size-8 items-center justify-center rounded-lg'>
              <FlaskConical className='size-4' />
            </span>
            {t('Comprehensive tests')}
          </CardTitle>
          <CardDescription>
            {t(
              'Choose a group and model, then pick one or more tests. Tests run one at a time in a server-side queue: you do not need to wait on this page — check the showcase later or watch your email for the report.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-5'>
          <div className='bg-muted/25 grid gap-3 rounded-xl border p-4 sm:grid-cols-2'>
            <div className='flex flex-col gap-1.5 text-sm'>
              <span className='text-muted-foreground text-xs font-medium'>
                {t('Group')}
              </span>
              <Combobox
                options={groupOptions}
                aria-label={t('Group')}
                placeholder={t('Group')}
                emptyText={t('No group found.')}
                className='h-9 w-full text-sm'
                value={group}
                onValueChange={(value) => setGroup(value ?? '')}
              />
            </div>
            <div className='flex flex-col gap-1.5 text-sm'>
              <span className='text-muted-foreground text-xs font-medium'>
                {t('Model')}
              </span>
              <Combobox
                options={modelOptions}
                aria-label={t('Model')}
                placeholder={t('Model')}
                emptyText={t('No model found.')}
                className='h-9 w-full text-sm'
                value={model}
                onValueChange={(value) => setModel(value ?? '')}
              />
            </div>
            <div className='flex flex-col gap-1.5 text-sm sm:col-span-2'>
              <span className='text-muted-foreground text-xs font-medium'>
                {t('Email for report (optional)')}
              </span>
              <Input
                type='email'
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t('Leave empty to skip the report email')}
                className='h-9 w-full text-sm'
              />
            </div>
          </div>

          <div className='space-y-3'>
            {COMPREHENSIVE_TEST_ORDER.map((testType, index) => {
              const meta = COMPREHENSIVE_TEST_META[testType]
              const Icon = meta.icon
              const checked = selected.includes(testType)
              return (
                <div
                  key={testType}
                  className={cn(
                    'rounded-xl border p-4 transition-colors sm:p-5',
                    checked
                      ? 'border-primary/50 bg-primary/[0.035]'
                      : 'bg-card hover:border-border/80'
                  )}
                >
                  <div className='flex items-start gap-3'>
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleTest(testType)}
                      aria-label={t(meta.title)}
                      className='mt-1'
                    />
                    <span
                      className={cn(
                        'flex size-9 shrink-0 items-center justify-center rounded-lg',
                        meta.tone
                      )}
                    >
                      <Icon className='size-4' />
                    </span>
                    <div className='min-w-0 flex-1 space-y-1.5'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <span className='text-muted-foreground text-xs tabular-nums'>
                          {index + 1}.
                        </span>
                        <span className='font-medium'>{t(meta.title)}</span>
                      </div>
                      <p className='text-muted-foreground text-sm leading-relaxed'>
                        {t(meta.description)}
                      </p>
                      <div className='flex flex-wrap items-center gap-3 pt-1.5'>
                        <Button
                          size='sm'
                          variant='outline'
                          disabled={!group || !model || submitting}
                          onClick={() => startQueue([testType])}
                        >
                          {t('Run this test')}
                        </Button>
                        {testType === 'context' ? (
                          <span className='text-muted-foreground text-xs'>
                            {t('Input:output = 40:1, 95% cached')}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          <div className='flex flex-wrap items-center gap-3 border-t pt-4'>
            <Button
              onClick={() => startQueue(selected)}
              disabled={!group || !model || submitting || selected.length === 0}
            >
              <CheckCircle2 className='mr-1 size-4' />
              {t('Start selected tests')} ({selected.length})
            </Button>
            <span className='text-muted-foreground text-xs'>
              {t(
                'Tests are executed sequentially on the server and never run in parallel.'
              )}
            </span>
          </div>

          {errorText ? (
            <p className='bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-sm'>
              {errorText}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <div ref={statusRef} className='lg:sticky lg:top-20'>
        <TestStatusPanel onOpenShowcase={onOpenShowcase} />
      </div>

      <Dialog
        open={currentTest !== undefined}
        onOpenChange={(open) => {
          if (!open) cancelQueue()
        }}
        title={
          currentTest
            ? `${t('Test cost confirmation')} · ${testTypeTitle(t, currentTest)}`
            : t('Test cost confirmation')
        }
        description={currentTest ? `${group} · ${model}` : ''}
        contentClassName='sm:max-w-lg'
        footer={
          <>
            <Button
              variant='outline'
              disabled={submitting}
              onClick={cancelQueue}
            >
              {t('Cancel')}
            </Button>
            <Button
              disabled={!canConfirm || submitting}
              onClick={() => void confirmCurrent()}
            >
              {submitting ? (
                <Loader2 className='mr-1 size-4 animate-spin' />
              ) : null}
              {t('Confirm and start')}
            </Button>
          </>
        }
      >
        {currentTest && currentMeta ? (
          <div className='space-y-3 text-sm'>
            <div className='bg-muted/40 flex items-start gap-3 rounded-xl border p-3.5'>
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-lg',
                  currentMeta.tone
                )}
              >
                <currentMeta.icon className='size-4' />
              </span>
              <div className='min-w-0 flex-1 space-y-1'>
                <div className='flex flex-wrap items-center gap-2'>
                  <span className='font-medium'>{t(currentMeta.title)}</span>
                  {queueTotal > 1 ? (
                    <Badge variant='secondary'>
                      {t('Test {{current}} of {{total}}', {
                        current: queueTotal - pendingQueue.length + 1,
                        total: queueTotal,
                      })}
                    </Badge>
                  ) : null}
                </div>
                <p className='leading-relaxed'>{currentCostText}</p>
              </div>
            </div>
            <p className='text-muted-foreground text-xs leading-relaxed'>
              {t(
                'The test will be queued on the server; no need to stay on this page. You can check the results in the showcase or wait for the email report.'
              )}
            </p>
          </div>
        ) : null}
      </Dialog>
    </div>
  )
}
