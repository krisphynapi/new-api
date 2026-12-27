import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  Copy,
  ImageOff,
  Loader2,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

import {
  deletePelicanDrawing,
  getPelicanAdminDrawing,
  retryPelicanDrawing,
  reviewPelicanDrawing,
  type PelicanDrawing,
} from '../pelican-api'

const STATUS_LABELS: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
}

const STATUS_VARIANTS: Record<
  string,
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  queued: 'secondary',
  running: 'secondary',
  done: 'secondary',
  failed: 'destructive',
}

const REVIEW_LABELS: Record<string, string> = {
  pending: 'Pending review',
  approved: 'Published to gallery',
  rejected: 'Rejected',
  auto: 'Auto published',
}

const REVIEW_VARIANTS: Record<
  string,
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  pending: 'secondary',
  approved: 'default',
  rejected: 'destructive',
  auto: 'default',
}

const TRIGGER_LABELS: Record<string, string> = {
  schedule: 'Auto schedule',
  manual: 'Manual test',
  retry: 'Manual test',
  upload: 'Manual upload',
}

function isPublicReview(status?: string): boolean {
  return status === 'approved' || status === 'auto'
}

function effectiveReview(item: PelicanDrawing): string {
  if (item.review_status) return item.review_status
  return item.status === 'done' ? 'approved' : 'pending'
}

function PelicanAdminDrawingThumbnail(props: { drawing: PelicanDrawing }) {
  const { t } = useTranslation()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const element = containerRef.current
    if (!element || visible) return
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '120px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [visible])

  const canPreview = props.drawing.status === 'done'
  const detailQuery = useQuery({
    queryKey: [
      'pelican',
      'admin',
      'drawing',
      props.drawing.id,
      props.drawing.finished_at,
    ],
    queryFn: () => getPelicanAdminDrawing(props.drawing.id),
    enabled: visible && canPreview,
    staleTime: 5 * 60_000,
  })

  return (
    <div
      ref={containerRef}
      className='flex h-36 w-full shrink-0 items-center justify-center self-start overflow-hidden rounded-lg border bg-white p-2 sm:aspect-[4/3] sm:h-auto sm:w-44'
    >
      {!canPreview ? (
        props.drawing.status === 'failed' ? (
          <span className='text-muted-foreground px-2 text-center text-[11px] leading-relaxed'>
            —
          </span>
        ) : (
          <div className='text-muted-foreground flex flex-col items-center gap-2 px-2 text-center text-[11px]'>
            <Loader2 className='text-primary size-5 animate-spin' />
            {props.drawing.status === 'queued'
              ? t('Queued')
              : props.drawing.status === 'running'
                ? t('Running')
                : ''}
          </div>
        )
      ) : detailQuery.data?.image ? (
        <img
          src={`data:image/svg+xml;base64,${detailQuery.data.image}`}
          alt={props.drawing.prompt_title || props.drawing.prompt}
          loading='lazy'
          decoding='async'
          className='h-full w-full object-contain'
        />
      ) : detailQuery.isError ? (
        <ImageOff className='text-muted-foreground size-6' />
      ) : (
        <Skeleton className='h-full w-full' />
      )}
    </div>
  )
}

function PelicanDrawingStreamPreview(props: { drawing: PelicanDrawing }) {
  const { t } = useTranslation()
  const preRef = useRef<HTMLPreElement | null>(null)
  const stickToBottomRef = useRef(true)
  const progress = props.drawing.progress ?? ''

  useEffect(() => {
    const element = preRef.current
    if (element && stickToBottomRef.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [progress])

  const handleScroll = () => {
    const element = preRef.current
    if (!element) return
    stickToBottomRef.current =
      element.scrollHeight - element.scrollTop - element.clientHeight < 32
  }

  return (
    <div className='bg-muted/20 mt-2 overflow-hidden rounded-lg border'>
      <div className='bg-background/70 flex items-center justify-between gap-2 border-b px-2.5 py-1.5'>
        <span className='inline-flex items-center gap-1.5 text-[11px] font-medium'>
          <Loader2 className='text-primary size-3 animate-spin' />
          {t('Live output')}
        </span>
        <span className='text-muted-foreground text-[10px]'>
          {progress
            ? t('Streaming from upstream')
            : t('Waiting for the first token')}
        </span>
      </div>
      <pre
        ref={preRef}
        onScroll={handleScroll}
        className='text-foreground/80 max-h-56 min-h-24 overflow-y-auto overscroll-contain p-2.5 font-mono text-[10px] leading-relaxed break-all whitespace-pre-wrap'
      >
        {progress}
      </pre>
    </div>
  )
}

export function PelicanAdminDrawingCard(props: { drawing: PelicanDrawing }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { drawing } = props
  const [copied, setCopied] = useState(false)
  const [confirmRetry, setConfirmRetry] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    setCopied(false)
  }, [drawing.id])

  const refreshLists = () => {
    void queryClient.invalidateQueries({
      queryKey: ['pelican', 'admin', 'drawings'],
    })
    void queryClient.invalidateQueries({ queryKey: ['pelican', 'groups'] })
    void queryClient.invalidateQueries({
      queryKey: ['pelican', 'group-drawings'],
    })
  }

  const reviewMutation = useMutation({
    mutationFn: (decision: 'approve' | 'reject') =>
      reviewPelicanDrawing(drawing.id, decision),
    onSuccess: (_updated, decision) => {
      if (decision === 'approve') {
        toast.success(t('Approved and published to gallery'))
      } else if (isPublicReview(effectiveReview(drawing))) {
        toast.success(t('Removed from gallery'))
      } else {
        toast.success(t('Marked as rejected'))
      }
      refreshLists()
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to review drawing')
      )
    },
  })

  const retryMutation = useMutation({
    mutationFn: () => retryPelicanDrawing(drawing.id),
    onSuccess: () => {
      toast.success(t('Task requeued'))
      setConfirmRetry(false)
      refreshLists()
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to retry task')
      )
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => deletePelicanDrawing(drawing.id),
    onSuccess: () => {
      toast.success(t('Drawing deleted'))
      setConfirmDelete(false)
      refreshLists()
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to delete drawing')
      )
    },
  })

  const copyPrompt = async () => {
    if (!drawing.prompt) return
    try {
      await navigator.clipboard.writeText(drawing.prompt)
      setCopied(true)
      toast.success(t('Prompt copied'))
    } catch {
      toast.error(t('Failed to copy prompt'))
    }
  }

  const status = drawing.status ?? 'done'
  const active = status === 'queued' || status === 'running'
  const review = effectiveReview(drawing)
  const published = isPublicReview(review)
  const triggerLabel = drawing.trigger ? TRIGGER_LABELS[drawing.trigger] : ''

  return (
    <div className='bg-background hover:border-primary/25 rounded-xl border p-3 transition-colors'>
      <div className='flex flex-col gap-3 sm:flex-row'>
        <PelicanAdminDrawingThumbnail drawing={drawing} />

        <div className='min-w-0 flex-1'>
          <div className='flex flex-wrap items-center gap-1.5'>
            <span className='text-sm font-semibold break-all'>
              {drawing.model_display || drawing.model}
            </span>
            <Badge variant='outline'>{drawing.group}</Badge>
            {status !== 'done' ? (
              <Badge variant={STATUS_VARIANTS[status] ?? 'outline'}>
                {t(STATUS_LABELS[status] ?? status)}
              </Badge>
            ) : null}
            {status === 'done' ? (
              <Badge variant={REVIEW_VARIANTS[review] ?? 'outline'}>
                {t(REVIEW_LABELS[review] ?? review)}
              </Badge>
            ) : null}
            {triggerLabel ? (
              <Badge variant='secondary'>{t(triggerLabel)}</Badge>
            ) : null}
          </div>

          <p className='text-muted-foreground mt-1 text-[11px]'>
            #{drawing.id} ·{' '}
            {new Date(drawing.created_at * 1000).toLocaleString()}
          </p>

          <div className='mt-2 flex items-start justify-between gap-2'>
            <p className='text-muted-foreground line-clamp-3 text-xs leading-relaxed break-words whitespace-pre-wrap'>
              {drawing.prompt_title ? (
                <span className='text-foreground font-medium'>
                  {drawing.prompt_title} ·{' '}
                </span>
              ) : null}
              {drawing.prompt}
            </p>
            {drawing.prompt ? (
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                className='text-muted-foreground shrink-0'
                onClick={() => void copyPrompt()}
                aria-label={t('Copy prompt')}
                title={t('Copy prompt')}
              >
                {copied ? (
                  <Check className='size-3.5' />
                ) : (
                  <Copy className='size-3.5' />
                )}
              </Button>
            ) : null}
          </div>

          {active ? <PelicanDrawingStreamPreview drawing={drawing} /> : null}

          {drawing.error ? (
            <p className='text-destructive mt-1.5 text-xs break-words'>
              {drawing.error}
            </p>
          ) : null}

          {active ? (
            <p className='text-muted-foreground mt-2 text-xs'>
              {t('The task runs in the background. You can leave this page.')}
            </p>
          ) : null}

          <div className='mt-3 flex flex-wrap items-center gap-1.5'>
            {status === 'done' && review === 'pending' ? (
              <>
                <Button
                  type='button'
                  size='sm'
                  disabled={reviewMutation.isPending}
                  onClick={() => reviewMutation.mutate('approve')}
                >
                  <Check className='size-3.5' />
                  {t('Approve and publish')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={reviewMutation.isPending}
                  onClick={() => reviewMutation.mutate('reject')}
                >
                  <X className='size-3.5' />
                  {t('Reject')}
                </Button>
              </>
            ) : null}
            {status === 'done' && review === 'rejected' ? (
              <Button
                type='button'
                size='sm'
                disabled={reviewMutation.isPending}
                onClick={() => reviewMutation.mutate('approve')}
              >
                <Check className='size-3.5' />
                {t('Approve and publish')}
              </Button>
            ) : null}
            {status === 'done' && published ? (
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={reviewMutation.isPending}
                onClick={() => reviewMutation.mutate('reject')}
              >
                <X className='size-3.5' />
                {t('Remove from gallery')}
              </Button>
            ) : null}
            {status === 'failed' ? (
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={retryMutation.isPending}
                onClick={() => setConfirmRetry(true)}
              >
                <RotateCcw className='size-3.5' />
                {t('Retry')}
              </Button>
            ) : null}
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              className='text-muted-foreground hover:text-destructive ml-auto'
              disabled={active || deleteMutation.isPending}
              aria-label={t('Delete')}
              title={t('Delete')}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className='size-4' />
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmRetry}
        onOpenChange={(open) => {
          if (!open && !retryMutation.isPending) setConfirmRetry(false)
        }}
        title={t('Retry')}
        desc={t('Retrying also calls upstream again and consumes quota.')}
        destructive
        isLoading={retryMutation.isPending}
        confirmText={t('Confirm')}
        handleConfirm={() => retryMutation.mutate()}
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setConfirmDelete(false)
        }}
        title={t('Delete drawing')}
        desc={t(
          'This removes the drawing from the gallery. This action cannot be undone.'
        )}
        destructive
        isLoading={deleteMutation.isPending}
        confirmText={t('Delete')}
        handleConfirm={() => deleteMutation.mutate()}
      />
    </div>
  )
}
