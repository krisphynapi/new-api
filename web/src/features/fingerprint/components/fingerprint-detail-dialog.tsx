import { useQuery } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'

import {
  getFingerprintJob,
  type FingerprintAnalysis,
  type FingerprintDecision,
} from '../api'
import { FingerprintResult } from './fingerprint-result'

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

/** 详情里的小字段：左标签右值，多语言下不会挤成一团。 */
function DetailField({
  label,
  value,
}: {
  label: string
  value: React.ReactNode
}) {
  return (
    <div className='flex flex-col gap-0.5'>
      <span className='text-muted-foreground text-xs'>{label}</span>
      <span className='text-sm font-medium break-words'>{value}</span>
    </div>
  )
}

export function FingerprintDetailDialog({
  jobId,
  onClose,
  canDelete,
  onDelete,
}: {
  jobId: number | null
  onClose: () => void
  canDelete: boolean
  onDelete?: (id: number) => void
}) {
  const { t } = useTranslation()
  const [showRaw, setShowRaw] = useState(false)

  const detailQuery = useQuery({
    queryKey: ['fingerprint', 'job', jobId],
    queryFn: () => getFingerprintJob(jobId as number),
    enabled: jobId !== null,
    staleTime: 30_000,
  })

  const detail = detailQuery.data
  const job = detail?.job
  const analysis: FingerprintAnalysis | null = detail?.analysis ?? null
  const samples = detail?.samples ?? []
  const usage = detail?.usage_total ?? null

  return (
    <Dialog
      open={jobId !== null}
      onOpenChange={(open) => {
        if (!open) {
          setShowRaw(false)
          onClose()
        }
      }}
    >
      <DialogContent className='max-h-[85vh] max-w-3xl overflow-y-auto'>
        <DialogHeader>
          <DialogTitle className='flex flex-wrap items-center gap-2'>
            {t('Detection record')}
            {job ? <span className='tabular-nums'>#{job.id}</span> : null}
            {job ? (
              <Badge variant={decisionVariant(analysis?.decision)}>
                {job.status === 'failed'
                  ? t('Failed')
                  : analysis?.decision
                    ? t(decisionLabel(analysis.decision))
                    : t('Pending')}
              </Badge>
            ) : null}
          </DialogTitle>
          <DialogDescription>
            {job
              ? `${job.group} · ${job.model} · ${new Date(job.created_at * 1000).toLocaleString()}`
              : t('Loading the record')}
          </DialogDescription>
        </DialogHeader>

        {detailQuery.isLoading ? (
          <div className='flex items-center justify-center py-10'>
            <Spinner />
          </div>
        ) : detailQuery.isError ? (
          <p className='text-destructive text-sm'>
            {detailQuery.error instanceof Error
              ? detailQuery.error.message
              : t('Failed to load the record')}
          </p>
        ) : job ? (
          <div className='space-y-5'>
            <div className='bg-muted/30 grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4'>
              <DetailField
                label={t('Verdict')}
                value={
                  analysis?.decision
                    ? t(decisionLabel(analysis.decision))
                    : job.status === 'failed'
                      ? t('Failed')
                      : t('Pending')
                }
              />
              <DetailField
                label={t('Predicted model')}
                value={analysis?.prediction_name || '—'}
              />
              <DetailField
                label={t('Confidence')}
                value={formatPercent(analysis?.probability)}
              />
              <DetailField
                label={t('Valid answers')}
                value={`${analysis?.used_outputs ?? 0}/3`}
              />
              <DetailField
                label={t('Model family')}
                value={analysis?.family_prediction_name || '—'}
              />
              <DetailField
                label={t('Sequence shape')}
                value={
                  analysis?.sequence
                    ? analysis.sequence.model_like
                      ? t('language-like')
                      : t('program-like')
                    : '—'
                }
              />
              <DetailField
                label={t('Finished at')}
                value={
                  job.finished_at
                    ? new Date(job.finished_at * 1000).toLocaleString()
                    : '—'
                }
              />
              <DetailField
                label={t('Token usage')}
                value={
                  usage
                    ? `${usage.prompt_tokens} / ${usage.completion_tokens} / ${usage.total_tokens}`
                    : '—'
                }
              />
            </div>

            {job.error ? (
              <p className='text-destructive text-sm break-words'>
                {job.error}
              </p>
            ) : null}

            {analysis?.evidence?.reason ? (
              <div className='space-y-1'>
                <div className='text-sm font-semibold'>
                  {t('Why this verdict')}
                </div>
                <p className='text-muted-foreground text-sm'>
                  {analysis.evidence.reason}
                </p>
                {analysis.evidence.method ? (
                  <p className='text-muted-foreground text-xs'>
                    {t('Method')}: {analysis.evidence.method}
                  </p>
                ) : null}
              </div>
            ) : null}

            {analysis ? (
              <FingerprintResult analysis={analysis} />
            ) : (
              <p className='text-muted-foreground text-sm'>
                {t('This record has no scoring result yet')}
              </p>
            )}

            {analysis && analysis.diagnostics.length > 0 ? (
              <div className='space-y-1'>
                <div className='text-sm font-semibold'>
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
                    <span>{item.accepted ? t('accepted') : t('rejected')}</span>
                  </div>
                ))}
              </div>
            ) : null}

            {samples.length > 0 ? (
              <div className='space-y-2'>
                <div className='text-sm font-semibold'>{t('Challenges')}</div>
                {samples.map((sample, index) => (
                  <div key={index} className='rounded-md border p-2 text-xs'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <Badge
                        variant={
                          sample.status === 'failed'
                            ? 'destructive'
                            : 'secondary'
                        }
                      >
                        {t('Sample')} {index + 1}
                      </Badge>
                      <span className='text-muted-foreground'>
                        {t('Parsed')} {sample.parsed_numbers}/
                        {sample.expected_count}
                      </span>
                      {sample.error ? (
                        <span className='text-destructive'>{sample.error}</span>
                      ) : null}
                    </div>
                    <p className='text-muted-foreground mt-1 break-words'>
                      {sample.prompt}
                    </p>
                  </div>
                ))}
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => setShowRaw((previous) => !previous)}
                >
                  {showRaw ? t('Hide raw replies') : t('Show raw replies')}
                </Button>
                {showRaw ? (
                  <div className='space-y-2'>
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
            ) : null}

            {canDelete ? (
              <div className='flex justify-end border-t pt-3'>
                <Button
                  variant='destructive'
                  size='sm'
                  onClick={() => onDelete?.(job.id)}
                >
                  <Trash2 className='mr-1 size-4' />
                  {t('Delete this record')}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
