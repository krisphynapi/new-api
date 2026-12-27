import { useQuery } from '@tanstack/react-query'
import { Check, ChevronLeft, ChevronRight, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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

import { getPelicanDrawing } from '../pelican-api'

const EFFORT_LABELS: Record<string, string> = {
  default: 'Default',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  manual: 'Manual upload',
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  return `${(ms / 1000).toFixed(1)}s`
}

function formatTime(seconds: number): string {
  if (!seconds) return '—'
  return new Date(seconds * 1000).toLocaleString()
}

export function PelicanDetailDialog(props: {
  drawingId: number | null
  orderedIds: number[]
  onSelectId: (id: number) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const detailQuery = useQuery({
    queryKey: ['pelican', 'drawing', props.drawingId],
    queryFn: () => getPelicanDrawing(props.drawingId as number),
    enabled: props.drawingId !== null,
    staleTime: 5 * 60_000,
  })
  const detail = detailQuery.data
  const index =
    props.drawingId === null ? -1 : props.orderedIds.indexOf(props.drawingId)
  const previousId = index > 0 ? props.orderedIds[index - 1] : null
  const nextId =
    index >= 0 && index < props.orderedIds.length - 1
      ? props.orderedIds[index + 1]
      : null
  const effortKey = detail?.effort || 'default'

  useEffect(() => {
    setCopied(false)
  }, [props.drawingId])

  const copyPrompt = async () => {
    if (!detail?.prompt) return
    try {
      await navigator.clipboard.writeText(detail.prompt)
      setCopied(true)
      toast.success(t('Prompt copied'))
    } catch {
      toast.error(t('Failed to copy prompt'))
    }
  }

  return (
    <Dialog
      open={props.drawingId !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent className='max-h-[90vh] max-w-4xl overflow-y-auto'>
        <DialogHeader>
          <DialogTitle className='flex flex-wrap items-center gap-2'>
            {detail
              ? detail.model_display || detail.model
              : t('Drawing details')}
            {detail ? <Badge variant='secondary'>{detail.group}</Badge> : null}
          </DialogTitle>
          <DialogDescription>
            {detail
              ? `${formatTime(detail.created_at)} · ${formatDuration(detail.duration_ms)}`
              : t('Loading drawing')}
          </DialogDescription>
        </DialogHeader>

        {detailQuery.isLoading ? (
          <div className='flex min-h-64 items-center justify-center'>
            <Spinner />
          </div>
        ) : detailQuery.isError ? (
          <div className='flex min-h-48 flex-col items-center justify-center gap-3 text-center'>
            <p className='text-destructive text-sm'>
              {detailQuery.error instanceof Error
                ? detailQuery.error.message
                : t('Failed to load drawing')}
            </p>
            <Button
              variant='outline'
              size='sm'
              onClick={() => detailQuery.refetch()}
            >
              {t('Retry')}
            </Button>
          </div>
        ) : detail ? (
          <div className='space-y-4'>
            <div className='flex min-h-64 items-center justify-center overflow-hidden rounded-lg border bg-white p-3'>
              <img
                src={`data:image/svg+xml;base64,${detail.image}`}
                alt={detail.prompt_title || detail.prompt}
                className='max-h-[60vh] w-full object-contain'
              />
            </div>

            <div className='bg-muted/30 grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-4'>
              <div>
                <div className='text-muted-foreground text-xs'>
                  {t('Reasoning effort')}
                </div>
                <div className='mt-0.5 font-medium'>
                  {t(EFFORT_LABELS[effortKey] ?? effortKey)}
                </div>
              </div>
              <div>
                <div className='text-muted-foreground text-xs'>
                  {t('Max Tokens')}
                </div>
                <div className='mt-0.5 font-medium tabular-nums'>
                  {detail.max_tokens > 0
                    ? detail.max_tokens.toLocaleString()
                    : t('Unlimited')}
                </div>
              </div>
              <div>
                <div className='text-muted-foreground text-xs'>
                  {t('Duration')}
                </div>
                <div className='mt-0.5 font-medium tabular-nums'>
                  {formatDuration(detail.duration_ms)}
                </div>
              </div>
              <div>
                <div className='text-muted-foreground text-xs'>
                  {t('Model')}
                </div>
                <div className='mt-0.5 font-medium break-all'>
                  {detail.model}
                </div>
              </div>
            </div>

            <div>
              <div className='mb-1.5 flex items-center justify-between gap-2'>
                <span className='text-muted-foreground text-xs font-medium'>
                  {t('Drawing prompt')}
                </span>
                {detail.prompt ? (
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='h-7 gap-1.5 px-2 text-xs'
                    onClick={() => void copyPrompt()}
                  >
                    {copied ? (
                      <Check className='size-3.5' />
                    ) : (
                      <Copy className='size-3.5' />
                    )}
                    {copied ? t('Copied') : t('Copy prompt')}
                  </Button>
                ) : null}
              </div>
              <p className='bg-muted/20 max-h-40 overflow-y-auto rounded-lg border p-3 text-sm leading-relaxed whitespace-pre-wrap'>
                {detail.prompt}
              </p>
            </div>

            <div className='flex items-center justify-between gap-2 border-t pt-3'>
              <Button
                variant='outline'
                size='sm'
                disabled={previousId === null}
                onClick={() =>
                  previousId !== null && props.onSelectId(previousId)
                }
              >
                <ChevronLeft className='size-4' />
                {t('Previous')}
              </Button>
              <span className='text-muted-foreground text-xs tabular-nums'>
                {index >= 0 ? `${index + 1} / ${props.orderedIds.length}` : ''}
              </span>
              <Button
                variant='outline'
                size='sm'
                disabled={nextId === null}
                onClick={() => nextId !== null && props.onSelectId(nextId)}
              >
                {t('Next')}
                <ChevronRight className='size-4' />
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
