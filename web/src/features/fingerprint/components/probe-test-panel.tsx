import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FlaskConical, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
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
import { formatTestCost, formatTestCostBrief } from '../test-cost'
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
  const [pendingTests, setPendingTests] = useState<ComprehensiveTestType[]>([])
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
  const canConfirm =
    pendingTests.length > 0 &&
    pendingTests.every((testType) => Boolean(costs?.[testType]))
  const detailedCost = pendingTests
    .map((testType) =>
      typeof costs?.[testType]?.cost_clover === 'number'
        ? formatTestCost(t, testType, costs[testType])
        : null
    )
    .find(Boolean)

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
    setPendingTests(queue)
  }

  const cancelQueue = () => {
    if (submitting) return
    setPendingTests([])
  }

  const confirmQueue = async () => {
    if (!canConfirm || submitting) return
    const queue = pendingTests
    setSubmitting(true)
    setErrorText('')
    let createdCount = 0
    try {
      for (const testType of queue) {
        if (testType === 'fingerprint') {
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
          createdCount += 1
        } else {
          const job = await createProbeJob({
            group,
            model,
            model_display: model,
            test_type: testType,
            email: email.trim() || undefined,
          })
          queryClient.setQueryData<ShowcaseListData>(
            PERSONAL_STATUS_QUERY_KEY,
            (previous) => prependStatusJob(previous, asProbeShowcaseJob(job))
          )
          createdCount += 1
        }
      }

      if (queue.length === 1) {
        toast.success(
          `${testTypeTitle(t, queue[0])} ${t('submitted to the server queue')}`,
          {
            description: t(
              'Follow its progress in Test status; a notice will appear when it finishes.'
            ),
          }
        )
      } else {
        toast.success(
          t('{{count}} tests submitted to the server queue', {
            count: queue.length,
          }),
          {
            description: t(
              'Follow their progress in Test status; a notice will appear when each finishes.'
            ),
          }
        )
      }

      setPendingTests([])
      window.setTimeout(() => {
        statusRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        })
      }, 80)
    } catch (error: unknown) {
      setErrorText(error instanceof Error ? error.message : String(error))
      setPendingTests([])
    } finally {
      if (createdCount > 0) {
        void queryClient.invalidateQueries({ queryKey: SHOWCASE_QUERY_KEY })
      }
      setSubmitting(false)
    }
  }

  return (
    <div className='grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]'>
      <section className='bg-card overflow-hidden rounded-lg border'>
        <div className='space-y-4 p-4 sm:p-5'>
          <div className='flex items-start gap-2.5'>
            <span className='bg-primary/10 text-primary mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md'>
              <FlaskConical className='size-3.5' />
            </span>
            <div className='min-w-0'>
              <h2 className='text-sm font-semibold'>
                {t('Comprehensive tests')}
              </h2>
              <p className='text-muted-foreground mt-0.5 text-xs leading-relaxed'>
                {t(
                  'Pick one or more tests; they run one at a time in the server queue. You can leave and check the showcase later.'
                )}
              </p>
            </div>
          </div>

          <div className='grid gap-3 border-y py-3.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)]'>
            <div className='flex flex-col gap-1.5'>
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
            <div className='flex flex-col gap-1.5'>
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
            <div className='flex flex-col gap-1.5 sm:col-span-2 lg:col-span-1'>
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

          <div className='divide-y overflow-hidden rounded-md border'>
            {COMPREHENSIVE_TEST_ORDER.map((testType, index) => {
              const meta = COMPREHENSIVE_TEST_META[testType]
              const Icon = meta.icon
              const checked = selected.includes(testType)
              const description = t(meta.description)
              return (
                <div
                  key={testType}
                  className={cn(
                    'flex items-center gap-3 px-3 py-2.5 transition-colors',
                    checked ? 'bg-primary/[0.04]' : 'hover:bg-muted/30'
                  )}
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggleTest(testType)}
                    aria-label={t(meta.title)}
                  />
                  <span
                    className={cn(
                      'flex size-7 shrink-0 items-center justify-center rounded-md',
                      meta.tone
                    )}
                  >
                    <Icon className='size-3.5' />
                  </span>
                  <div
                    className='min-w-0 flex-1'
                    title={`${index + 1}. ${t(meta.title)} — ${description}`}
                  >
                    <div className='flex min-w-0 items-center gap-2'>
                      <span className='shrink-0 text-sm font-medium'>
                        {t(meta.title)}
                      </span>
                      <span className='text-muted-foreground hidden truncate text-xs min-[480px]:inline'>
                        {t(meta.shortDescription)}
                      </span>
                    </div>
                    <span className='text-muted-foreground mt-0.5 block truncate text-xs min-[480px]:hidden'>
                      {t(meta.shortDescription)}
                    </span>
                  </div>
                  {testType === 'context' ? (
                    <span className='text-muted-foreground hidden shrink-0 text-[11px] xl:inline'>
                      {t('Input:output = 40:1, 95% cached')}
                    </span>
                  ) : null}
                  <Button
                    size='sm'
                    variant='ghost'
                    className='text-muted-foreground hover:text-foreground h-7 shrink-0 px-2 text-xs'
                    aria-label={`${t('Run this test')} · ${t(meta.title)}`}
                    disabled={!group || !model || submitting}
                    onClick={() => startQueue([testType])}
                  >
                    {t('Run')}
                  </Button>
                </div>
              )
            })}
          </div>

          <div className='flex flex-wrap items-center gap-3'>
            <Button
              onClick={() => startQueue(selected)}
              disabled={!group || !model || submitting || selected.length === 0}
            >
              <CheckCircle2 className='mr-1 size-4' />
              {t('Start selected tests')} ({selected.length})
            </Button>
            <span className='text-muted-foreground text-xs'>
              {t('Tests run sequentially on the server')}
            </span>
          </div>

          {errorText ? (
            <p className='bg-destructive/10 text-destructive rounded-md px-3 py-2 text-sm'>
              {errorText}
            </p>
          ) : null}
        </div>
      </section>

      <div ref={statusRef} className='lg:sticky lg:top-20'>
        <TestStatusPanel onOpenShowcase={onOpenShowcase} />
      </div>

      <Dialog
        open={pendingTests.length > 0}
        onOpenChange={(open) => {
          if (!open) cancelQueue()
        }}
        title={t('Test cost confirmation')}
        description={`${group} · ${model}`}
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
              onClick={() => void confirmQueue()}
            >
              {submitting ? (
                <Loader2 className='mr-1 size-4 animate-spin' />
              ) : null}
              {t('Confirm and start')}
            </Button>
          </>
        }
      >
        <div className='space-y-3 text-sm'>
          <div className='divide-y overflow-hidden rounded-md border'>
            {pendingTests.map((testType) => {
              const meta = COMPREHENSIVE_TEST_META[testType]
              const Icon = meta.icon
              return (
                <div
                  key={testType}
                  className='flex items-center gap-2.5 px-3 py-2.5'
                >
                  <span
                    className={cn(
                      'flex size-7 shrink-0 items-center justify-center rounded-md',
                      meta.tone
                    )}
                  >
                    <Icon className='size-3.5' />
                  </span>
                  <div className='min-w-0 flex-1'>
                    <div className='text-sm font-medium'>{t(meta.title)}</div>
                    <div className='text-muted-foreground truncate text-xs'>
                      {t(meta.shortDescription)}
                    </div>
                  </div>
                  <span className='text-muted-foreground shrink-0 text-right text-xs tabular-nums'>
                    {formatTestCostBrief(t, testType, costs?.[testType])}
                  </span>
                </div>
              )
            })}
          </div>
          <p className='text-muted-foreground text-xs leading-relaxed'>
            {t(
              'The tests will be queued on the server; no need to stay on this page. Check the showcase or wait for the email report.'
            )}
          </p>
          {detailedCost ? (
            <p className='text-muted-foreground text-[11px] leading-relaxed'>
              {detailedCost}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  )
}
