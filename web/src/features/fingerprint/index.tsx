import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select'

import {
  listFingerprintRecords,
  getFingerprintCatalog,
  saveFingerprintRecord,
  sampleFingerprint,
} from './api'
import { loadFingerprintDetector } from './lib/detector'
import { scoreFingerprintOutputs } from './lib/score'
import { generateChallenges } from './vendor/shared/challenge-browser'
import type { Analysis, Output } from './vendor/shared/types'

type SampleState = {
  status: 'pending' | 'running' | 'done' | 'failed'
  expected: number
  prompt: string
  text?: string
  error?: string
}

type Phase = 'idle' | 'running' | 'done' | 'error'

const PAGE_SIZE = 20

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${(value * 100).toFixed(2)}%`
}

function decisionVariant(
  decision: string | undefined,
): 'default' | 'secondary' | 'destructive' | 'outline' {
  switch (decision) {
    case 'scored':
      return 'default'
    case 'partial':
      return 'secondary'
    case 'not_model':
      return 'destructive'
    default:
      return 'outline'
  }
}

export function Fingerprint() {
  const { t } = useTranslation()

  const [group, setGroup] = useState('')
  const [model, setModel] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [samples, setSamples] = useState<SampleState[]>([])
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [errorText, setErrorText] = useState('')
  const [detectorState, setDetectorState] = useState<
    'loading' | 'ready' | 'failed'
  >('loading')
  const [detectorError, setDetectorError] = useState('')
  const [offset, setOffset] = useState(0)
  const [showRaw, setShowRaw] = useState(false)

  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })

  const recordsQuery = useQuery({
    queryKey: ['fingerprint', 'records', offset],
    queryFn: () => listFingerprintRecords({ limit: PAGE_SIZE, offset }),
    staleTime: 30_000,
  })

  useEffect(() => {
    let cancelled = false
    loadFingerprintDetector()
      .then(() => {
        if (!cancelled) setDetectorState('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setDetectorState('failed')
        setDetectorError(
          error instanceof Error ? error.message : String(error),
        )
      })
    return () => {
      cancelled = true
    }
  }, [])

  const groups = catalogQuery.data?.groups ?? []
  const currentGroup = groups.find((item) => item.group === group)
  const models = useMemo(() => currentGroup?.models ?? [], [currentGroup])

  useEffect(() => {
    if (!group && groups.length > 0) setGroup(groups[0].group)
  }, [group, groups])

  useEffect(() => {
    if (models.length === 0) {
      setModel('')
      return
    }
    if (!models.includes(model)) setModel(models[0])
  }, [models, model])

  const updateSample = (index: number, patch: Partial<SampleState>) => {
    setSamples((previous) =>
      previous.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    )
  }

  const reloadDetector = () => {
    setDetectorState('loading')
    setDetectorError('')
    loadFingerprintDetector()
      .then(() => setDetectorState('ready'))
      .catch((error: unknown) => {
        setDetectorState('failed')
        setDetectorError(error instanceof Error ? error.message : String(error))
      })
  }

  const runDetection = async () => {
    if (!group || !model || phase === 'running') return
    if (detectorState !== 'ready') {
      setPhase('error')
      setErrorText(detectorError || t('fingerprint_detectorLoading'))
      return
    }
    setPhase('running')
    setAnalysis(null)
    setErrorText('')
    setShowRaw(false)

    const challenges = generateChallenges(3)
    setSamples(
      challenges.map((challenge) => ({
        status: 'pending',
        expected: challenge.expected_count,
        prompt: challenge.prompt,
      })),
    )

    const collected = await Promise.all(
      challenges.map(async (challenge, index) => {
        updateSample(index, { status: 'running' })
        try {
          const sample = await sampleFingerprint({
            group,
            model,
            prompt: challenge.prompt,
            expected_count: challenge.expected_count,
          })
          updateSample(index, { status: 'done', text: sample.text })
          return { text: sample.text, expected_count: challenge.expected_count }
        } catch (error: unknown) {
          updateSample(index, {
            status: 'failed',
            error: error instanceof Error ? error.message : String(error),
          })
          return null
        }
      }),
    )

    const outputs = collected.filter(
      (item): item is Output => item !== null && item.text.trim() !== '',
    )
    if (outputs.length === 0) {
      setPhase('error')
      setErrorText(t('fingerprint_sampleFailed'))
      return
    }

    try {
      const { bank, detector } = await loadFingerprintDetector()
      const result = scoreFingerprintOutputs(outputs, bank, detector)
      setAnalysis(result)
      setPhase('done')

      const candidates = result.results.slice(0, 10).map((item) => ({
        model: item.model,
        display_name: item.display_name,
        family: item.family,
        family_name: item.family_name,
        score: item.score,
        probability: item.probability,
      }))
      void saveFingerprintRecord({
        group,
        model,
        model_display: result.prediction_name || model,
        decision: result.decision ?? 'unscorable',
        prediction: result.prediction,
        prediction_name: result.prediction_name,
        probability: result.probability ?? 0,
        used_outputs: result.used_outputs,
        candidates,
      })
        .then(() => recordsQuery.refetch())
        .catch(() => undefined)
    } catch (error: unknown) {
      setPhase('error')
      setErrorText(error instanceof Error ? error.message : String(error))
    }
  }

  const retrySample = async (index: number) => {
    const current = samples[index]
    if (!current || !group || !model) return
    updateSample(index, { status: 'running', error: undefined })
    try {
      const sample = await sampleFingerprint({
        group,
        model,
        prompt: current.prompt,
        expected_count: current.expected,
      })
      updateSample(index, { status: 'done', text: sample.text })
    } catch (error: unknown) {
      updateSample(index, {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const records = recordsQuery.data?.records ?? []
  const totalRecords = recordsQuery.data?.total ?? 0

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span>{t('fingerprint_title')}</span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Badge variant={detectorState === 'ready' ? 'default' : 'secondary'}>
          {detectorState === 'ready'
            ? t('fingerprint_detectorReady')
            : detectorState === 'loading'
              ? t('fingerprint_detectorLoading')
              : t('fingerprint_detectorError')}
        </Badge>
      </SectionPageLayout.Actions>

      <div className='space-y-4'>
        <Card>
          <CardHeader>
            <CardTitle>{t('fingerprint_title')}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-4'>
            <p className='text-muted-foreground text-sm'>
              {t('fingerprint_subtitle')}
            </p>
            <div className='flex flex-wrap items-end gap-3'>
              <label className='flex flex-col gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('fingerprint_group')}
                </span>
                <NativeSelect
                  value={group}
                  onChange={(event) => setGroup(event.target.value)}
                  aria-label={t('fingerprint_group')}
                >
                  {groups.length === 0 ? (
                    <NativeSelectOption value=''>
                      {t('fingerprint_selectGroup')}
                    </NativeSelectOption>
                  ) : (
                    groups.map((item) => (
                      <NativeSelectOption
                        key={item.group}
                        value={item.group}
                      >
                        {item.group}
                      </NativeSelectOption>
                    ))
                  )}
                </NativeSelect>
              </label>
              <label className='flex flex-col gap-1 text-sm'>
                <span className='text-muted-foreground'>
                  {t('fingerprint_model')}
                </span>
                <NativeSelect
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  aria-label={t('fingerprint_model')}
                >
                  {models.length === 0 ? (
                    <NativeSelectOption value=''>
                      {t('fingerprint_selectModel')}
                    </NativeSelectOption>
                  ) : (
                    models.map((item) => (
                      <NativeSelectOption key={item} value={item}>
                        {item}
                      </NativeSelectOption>
                    ))
                  )}
                </NativeSelect>
              </label>
              <Button
                onClick={() => void runDetection()}
                disabled={
                  !group ||
                  !model ||
                  phase === 'running' ||
                  detectorState !== 'ready'
                }
              >
                {phase === 'running'
                  ? t('fingerprint_running')
                  : t('fingerprint_start')}
              </Button>
              {detectorState === 'failed' ? (
                <Button variant='outline' onClick={reloadDetector}>
                  {t('fingerprint_retry')}
                </Button>
              ) : null}
            </div>
            {detectorState === 'failed' ? (
              <p className='text-destructive text-sm'>{detectorError}</p>
            ) : null}

            {samples.length > 0 ? (
              <div className='space-y-2'>
                {samples.map((sample, index) => (
                  <div
                    key={index}
                    className='flex flex-wrap items-center gap-2 text-sm'
                  >
                    <Badge
                      variant={
                        sample.status === 'done'
                          ? 'default'
                          : sample.status === 'failed'
                            ? 'destructive'
                            : 'secondary'
                      }
                    >
                      {t('fingerprint_sampleNumber', { n: index + 1 })}
                    </Badge>
                    <span className='text-muted-foreground'>
                      {sample.status === 'done'
                        ? t('fingerprint_sampleDone', {
                            n: sample.expected,
                          })
                        : sample.status === 'failed'
                          ? sample.error || t('fingerprint_sampleFailed')
                          : sample.status === 'running'
                            ? t('fingerprint_running')
                            : t('fingerprint_pending')}
                    </span>
                    {sample.status === 'failed' ? (
                      <Button
                        variant='link'
                        size='sm'
                        onClick={() => void retrySample(index)}
                      >
                        {t('fingerprint_retrySample')}
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {errorText ? (
              <p className='text-destructive text-sm'>{errorText}</p>
            ) : null}

            {analysis ? (
              <div className='space-y-4 border-t pt-4'>
                <div className='flex flex-wrap items-center gap-2'>
                  <Badge variant={decisionVariant(analysis.decision)}>
                    {t(`fingerprint_decision_${analysis.decision ?? 'unscorable'}`)}
                  </Badge>
                  <span className='text-lg font-semibold'>
                    {analysis.prediction_name ||
                      t('fingerprint_noResult')}
                  </span>
                  <span className='text-muted-foreground text-sm'>
                    {t('fingerprint_probability')}：
                    {formatPercent(analysis.probability)}
                  </span>
                  <span className='text-muted-foreground text-sm'>
                    {t('fingerprint_usedSamples')}：{analysis.used_outputs}/3
                  </span>
                </div>
                <p className='text-muted-foreground text-sm'>
                  {analysis.evidence.reason}
                </p>

                {analysis.results.length > 0 ? (
                  <div className='space-y-1'>
                    <div className='text-sm font-medium'>
                      {t('fingerprint_candidates')}
                    </div>
                    <div className='divide-y rounded-md border text-sm'>
                      {analysis.results.slice(0, 10).map((item) => (
                        <div
                          key={item.model}
                          className='flex items-center justify-between gap-3 px-3 py-2'
                        >
                          <span className='truncate'>
                            {item.display_name}
                          </span>
                          <span className='text-muted-foreground shrink-0'>
                            {item.family_name} · {item.score.toFixed(3)} ·{' '}
                            {formatPercent(item.probability)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {analysis.diagnostics.length > 0 ? (
                  <div className='space-y-1'>
                    <div className='text-sm font-medium'>
                      {t('fingerprint_diagnostics')}
                    </div>
                    {analysis.diagnostics.map((item) => (
                      <div
                        key={item.index}
                        className='text-muted-foreground flex flex-wrap gap-2 text-xs'
                      >
                        <span>
                          {t('fingerprint_sampleNumber', { n: item.index + 1 })}
                        </span>
                        <span>
                          {item.parsed_numbers}/{item.minimum_numbers}
                        </span>
                        <span>
                          {item.accepted
                            ? t('fingerprint_accepted')
                            : t('fingerprint_rejected')}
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
                    {showRaw ? t('fingerprint_hideRaw') : t('fingerprint_showRaw')}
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
                        ) : null,
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('fingerprint_records')}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-3'>
            {records.length === 0 ? (
              <p className='text-muted-foreground text-sm'>
                {t('fingerprint_recordsEmpty')}
              </p>
            ) : (
              <div className='divide-y rounded-md border text-sm'>
                {records.map((record) => (
                  <div key={record.id} className='px-3 py-2'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <Badge variant={decisionVariant(record.decision)}>
                        {t(`fingerprint_decision_${record.decision}`)}
                      </Badge>
                      <span className='font-medium'>
                        {record.prediction_name || record.model_display}
                      </span>
                      <span className='text-muted-foreground'>
                        {record.group} · {record.model}
                      </span>
                      <span className='text-muted-foreground ml-auto text-xs'>
                        {new Date(record.created_at * 1000).toLocaleString()}
                      </span>
                    </div>
                    <div className='text-muted-foreground mt-1 text-xs'>
                      {formatPercent(record.probability)} ·{' '}
                      {t('fingerprint_usedSamples')}：{record.used_outputs}/3
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground text-xs'>
                {offset + 1}-{Math.min(offset + PAGE_SIZE, totalRecords)} /{' '}
                {totalRecords}
              </span>
              <div className='flex gap-2'>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                >
                  {t('fingerprint_prev')}
                </Button>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={offset + PAGE_SIZE >= totalRecords}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  {t('fingerprint_next')}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <p className='text-muted-foreground text-xs'>
          {t('fingerprint_disclaimer')}
        </p>
      </div>
    </SectionPageLayout>
  )
}
