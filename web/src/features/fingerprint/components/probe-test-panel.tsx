import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FlaskConical, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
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

import { createFingerprintJob, getFingerprintCatalog } from '../api'
import {
  createProbeJob,
  getProbePricing,
  type ComprehensiveTestType,
} from '../probe-api'
import { generateChallenges } from '../vendor/shared/challenge-browser'

const TEST_ORDER: ComprehensiveTestType[] = [
  'connectivity',
  'tool_call',
  'context',
  'iq',
  'fingerprint',
]

const TEST_META: Record<
  ComprehensiveTestType,
  { title: string; description: string }
> = {
  connectivity: {
    title: 'Connectivity test',
    description: 'Sends "Hi!" and checks whether the upstream returns a reply.',
  },
  tool_call: {
    title: 'Tool call test',
    description:
      'Sends a native tool-calling request and checks whether the model returns a tool call.',
  },
  context: {
    title: 'Context test',
    description:
      'Sends a ~1 MB (~250k token) request with one passcode at the beginning and one in the middle, checking whether the channel accepts it and reads it to the end.',
  },
  iq: {
    title: 'IQ test',
    description:
      'Asks the model to draw a "pelican riding a bicycle" SVG poster with a random verification code, then verifies whether the code matches.',
  },
  fingerprint: {
    title: 'Fingerprint detection',
    description:
      'Sends 3 real numeric challenges upstream and scores the replies against the model fingerprint bank. The detection record appears in the showcase.',
  },
}

export function ProbeTestPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [group, setGroup] = useState('')
  const [model, setModel] = useState('')
  const [email, setEmail] = useState('')
  const [selected, setSelected] = useState<ComprehensiveTestType[]>([
    ...TEST_ORDER,
  ])
  const [pendingQueue, setPendingQueue] = useState<ComprehensiveTestType[]>([])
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
  const currentCost = currentTest ? costs?.[currentTest] : undefined
  const currentCostText = currentTest
    ? (currentCost?.text ?? t('Loading cost estimate...'))
    : ''
  const canConfirm = Boolean(currentTest && currentCost?.text)

  const toggleTest = (testType: ComprehensiveTestType) => {
    setSelected((previous) =>
      previous.includes(testType)
        ? previous.filter((item) => item !== testType)
        : TEST_ORDER.filter(
            (item) => item === testType || previous.includes(item)
          )
    )
  }

  const startQueue = (queue: ComprehensiveTestType[]) => {
    if (!group || !model || queue.length === 0) return
    setErrorText('')
    setPendingQueue(queue)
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
        toast.success(
          `${t(TEST_META.fingerprint.title)} ${t('submitted to the server queue')} · #${job.id}`
        )
        void queryClient.invalidateQueries({
          queryKey: ['fingerprint', 'jobs'],
        })
      } else {
        const job = await createProbeJob({
          group,
          model,
          model_display: model,
          test_type: currentTest,
          email: email.trim() || undefined,
        })
        toast.success(
          `${t(TEST_META[currentTest].title)} ${t('submitted to the server queue')} · #${job.id}`
        )
        void queryClient.invalidateQueries({
          queryKey: ['fingerprint', 'probe', 'list'],
        })
      }
      setPendingQueue((previous) => previous.slice(1))
    } catch (error: unknown) {
      setErrorText(error instanceof Error ? error.message : String(error))
      setPendingQueue([])
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className='flex items-center gap-2'>
          <FlaskConical className='size-4' />
          {t('Comprehensive tests')}
        </CardTitle>
        <CardDescription>
          {t(
            'Choose a group and model, then pick one or more tests. Tests run one at a time in a server-side queue: you do not need to wait on this page — check the showcase later or watch your email for the report.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-6'>
        <div className='flex flex-wrap items-start gap-3'>
          <div className='flex flex-col gap-1 text-sm'>
            <span className='text-muted-foreground'>{t('Group')}</span>
            <Combobox
              options={groupOptions}
              aria-label={t('Group')}
              placeholder={t('Group')}
              emptyText={t('No group found.')}
              className='h-9 w-52 text-sm'
              value={group}
              onValueChange={(value) => setGroup(value ?? '')}
            />
          </div>
          <div className='flex flex-col gap-1 text-sm'>
            <span className='text-muted-foreground'>{t('Model')}</span>
            <Combobox
              options={modelOptions}
              aria-label={t('Model')}
              placeholder={t('Model')}
              emptyText={t('No model found.')}
              className='h-9 w-64 text-sm'
              value={model}
              onValueChange={(value) => setModel(value ?? '')}
            />
          </div>
          <div className='flex flex-col gap-1 text-sm'>
            <span className='text-muted-foreground'>
              {t('Email for report (optional)')}
            </span>
            <Input
              type='email'
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t('Leave empty to skip the report email')}
              className='h-9 w-64 text-sm'
            />
          </div>
        </div>

        <div className='flex flex-col gap-5'>
          {TEST_ORDER.map((testType, index) => {
            const meta = TEST_META[testType]
            const checked = selected.includes(testType)
            return (
              <div
                key={testType}
                className={`rounded-xl border p-4 transition-colors sm:p-5 ${checked ? 'border-primary/60 bg-primary/5' : 'bg-card'}`}
              >
                <div className='flex items-start gap-3'>
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggleTest(testType)}
                    aria-label={t(meta.title)}
                    className='mt-0.5'
                  />
                  <div className='min-w-0 flex-1 space-y-2'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='text-muted-foreground text-xs'>
                        {index + 1}.
                      </span>
                      <span className='font-medium'>{t(meta.title)}</span>
                    </div>
                    <p className='text-muted-foreground text-sm leading-relaxed'>
                      {t(meta.description)}
                    </p>
                    <div className='flex flex-wrap items-center gap-3 pt-1'>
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

        <div className='flex flex-wrap items-center gap-3'>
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
          <p className='text-destructive text-sm'>{errorText}</p>
        ) : null}

        <Dialog
          open={currentTest !== undefined}
          onOpenChange={(open) => {
            if (!open && !submitting) setPendingQueue([])
          }}
          title={
            currentTest
              ? `${t('Test cost confirmation')} · ${t(TEST_META[currentTest].title)}`
              : t('Test cost confirmation')
          }
          description={currentTest ? `${group} · ${model}` : ''}
          contentClassName='sm:max-w-lg'
          footer={
            <>
              <Button
                variant='outline'
                disabled={submitting}
                onClick={() => setPendingQueue([])}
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
          <div className='space-y-2 text-sm'>
            <p>{currentCostText}</p>
            <p className='text-muted-foreground text-xs'>
              {t(
                'The test will be queued on the server; no need to stay on this page. You can check the results in the showcase or wait for the email report.'
              )}
            </p>
          </div>
        </Dialog>
      </CardContent>
    </Card>
  )
}