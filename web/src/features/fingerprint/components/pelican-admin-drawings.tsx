import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ImageOff, RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

import {
  deletePelicanDrawing,
  listPelicanAdminDrawings,
  retryPelicanDrawing,
  type PelicanDrawing,
} from '../pelican-api'
import { PelicanAdminUploadDrawing } from './pelican-admin-upload-drawing'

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
  done: 'default',
  failed: 'destructive',
}

export function PelicanAdminDrawings() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [pendingDelete, setPendingDelete] = useState<PelicanDrawing | null>(
    null
  )
  const [pendingRetry, setPendingRetry] = useState<PelicanDrawing | null>(null)

  const drawingsQuery = useQuery({
    queryKey: ['pelican', 'admin', 'drawings'],
    queryFn: () => listPelicanAdminDrawings(60),
    refetchInterval: 15_000,
  })

  const retryMutation = useMutation({
    mutationFn: (id: number) => retryPelicanDrawing(id),
    onSuccess: () => {
      toast.success(t('Task requeued'))
      setPendingRetry(null)
      void queryClient.invalidateQueries({
        queryKey: ['pelican', 'admin', 'drawings'],
      })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to retry task')
      )
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deletePelicanDrawing(id),
    onSuccess: () => {
      toast.success(t('Drawing deleted'))
      setPendingDelete(null)
      void queryClient.invalidateQueries({
        queryKey: ['pelican', 'admin', 'drawings'],
      })
      void queryClient.invalidateQueries({ queryKey: ['pelican', 'groups'] })
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to delete drawing')
      )
    },
  })

  const refresh = () => {
    void queryClient.invalidateQueries({
      queryKey: ['pelican', 'admin', 'drawings'],
    })
  }

  const drawings = drawingsQuery.data ?? []

  return (
    <div className='space-y-3'>
      <PelicanAdminUploadDrawing />

      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='min-w-0'>
          <div className='flex items-center gap-2'>
            <p className='text-sm font-semibold'>{t('Drawings')}</p>
            <Badge variant='secondary'>{drawings.length}</Badge>
          </div>
          <p className='text-muted-foreground mt-0.5 text-xs'>
            {t('Recent generation jobs and drawings, including failed tasks.')}
          </p>
        </div>
        <Button variant='outline' size='sm' onClick={refresh}>
          <RefreshCw className='size-3.5' />
          {t('Refresh')}
        </Button>
      </div>

      {drawingsQuery.isLoading ? (
        <div className='flex justify-center py-10'>
          <Spinner />
        </div>
      ) : drawingsQuery.isError ? (
        <div className='border-destructive/30 bg-destructive/5 rounded-md border p-3 text-sm'>
          <p className='text-destructive'>{t('Failed to load drawings')}</p>
        </div>
      ) : drawings.length ? (
        <div className='space-y-2'>
          {drawings.map((item) => (
            <div
              key={item.id}
              className='bg-background hover:border-primary/30 rounded-lg border p-3 transition-colors'
            >
              <div className='flex flex-wrap items-start justify-between gap-2'>
                <div className='min-w-0 flex-1'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Badge
                      variant={
                        STATUS_VARIANTS[item.status ?? 'done'] ?? 'outline'
                      }
                    >
                      {t(
                        STATUS_LABELS[item.status ?? 'done'] ??
                          item.status ??
                          'done'
                      )}
                    </Badge>
                    <span className='text-sm font-semibold break-all'>
                      {item.model_display || item.model}
                    </span>
                    <Badge variant='outline'>{item.group}</Badge>
                    {item.trigger === 'upload' ? (
                      <Badge variant='secondary'>{t('Manual upload')}</Badge>
                    ) : null}
                    <span className='text-muted-foreground text-xs'>
                      #{item.id} ·{' '}
                      {new Date(item.created_at * 1000).toLocaleString()}
                    </span>
                  </div>
                  <p className='text-muted-foreground mt-1.5 line-clamp-3 text-xs leading-relaxed break-words whitespace-pre-wrap'>
                    {item.prompt_title ? `${item.prompt_title} · ` : ''}
                    {item.prompt}
                  </p>
                  {item.error ? (
                    <p className='text-destructive mt-1.5 text-xs break-words'>
                      {item.error}
                    </p>
                  ) : null}
                </div>
                <div className='flex shrink-0 items-center gap-1'>
                  {item.status === 'failed' ? (
                    <Button
                      variant='outline'
                      size='sm'
                      disabled={retryMutation.isPending}
                      onClick={() => setPendingRetry(item)}
                    >
                      <RotateCcw className='size-3.5' />
                      {t('Retry')}
                    </Button>
                  ) : null}
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    className='text-muted-foreground hover:text-destructive'
                    disabled={
                      item.status === 'running' || item.status === 'queued'
                    }
                    aria-label={t('Delete')}
                    title={t('Delete')}
                    onClick={() => setPendingDelete(item)}
                  >
                    <Trash2 className='size-4' />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed px-3 py-10 text-center text-sm'>
          <ImageOff className='size-5 opacity-60' />
          {t('No tasks yet')}
        </div>
      )}

      <ConfirmDialog
        open={pendingRetry !== null}
        onOpenChange={(open) => {
          if (!open && !retryMutation.isPending) setPendingRetry(null)
        }}
        title={t('Retry')}
        desc={t('Retrying also calls upstream again and consumes quota.')}
        destructive
        isLoading={retryMutation.isPending}
        confirmText={t('Confirm')}
        handleConfirm={() => {
          if (pendingRetry) retryMutation.mutate(pendingRetry.id)
        }}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setPendingDelete(null)
        }}
        title={t('Delete drawing')}
        desc={t(
          'This removes the drawing from the gallery. This action cannot be undone.'
        )}
        destructive
        isLoading={deleteMutation.isPending}
        confirmText={t('Delete')}
        handleConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id)
        }}
      />
    </div>
  )
}
