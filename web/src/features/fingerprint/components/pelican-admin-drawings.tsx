import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, RotateCcw, Trash2 } from 'lucide-react'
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
  const [pendingDelete, setPendingDelete] = useState<PelicanDrawing | null>(null)

  const drawingsQuery = useQuery({
    queryKey: ['pelican', 'admin', 'drawings'],
    queryFn: () => listPelicanAdminDrawings(60),
    refetchInterval: 15_000,
  })

  const retryMutation = useMutation({
    mutationFn: (id: number) => retryPelicanDrawing(id),
    onSuccess: () => {
      toast.success(t('Task requeued'))
      void queryClient.invalidateQueries({ queryKey: ['pelican', 'admin', 'drawings'] })
    },
    onError: (error: unknown) => {
      toast.error(error instanceof Error ? error.message : t('Failed to retry task'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deletePelicanDrawing(id),
    onSuccess: () => {
      toast.success(t('Drawing deleted'))
      setPendingDelete(null)
      void queryClient.invalidateQueries({ queryKey: ['pelican', 'admin', 'drawings'] })
      void queryClient.invalidateQueries({ queryKey: ['pelican', 'groups'] })
    },
    onError: (error: unknown) => {
      toast.error(error instanceof Error ? error.message : t('Failed to delete drawing'))
    },
  })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['pelican', 'admin', 'drawings'] })
  }

  return (
    <div className='space-y-3'>
      <div className='flex items-center justify-between gap-2'>
        <p className='text-muted-foreground text-xs'>
          {t('Recent generation jobs and drawings, including failed tasks.')}
        </p>
        <Button variant='outline' size='sm' onClick={refresh}>
          <RefreshCw className='size-3.5' />
          {t('Refresh')}
        </Button>
      </div>
      <div className='max-h-[58vh] space-y-2 overflow-y-auto pr-1'>
        {drawingsQuery.isLoading ? (
          <div className='flex justify-center py-10'>
            <Spinner />
          </div>
        ) : drawingsQuery.isError ? (
          <p className='text-destructive text-sm'>{t('Failed to load drawings')}</p>
        ) : drawingsQuery.data?.length ? (
          drawingsQuery.data.map((item) => (
            <div key={item.id} className='rounded-lg border p-3'>
              <div className='flex flex-wrap items-start justify-between gap-2'>
                <div className='min-w-0'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Badge variant={STATUS_VARIANTS[item.status ?? 'done'] ?? 'outline'}>
                      {t(STATUS_LABELS[item.status ?? 'done'] ?? item.status ?? 'done')}
                    </Badge>
                    <span className='text-sm font-medium break-all'>
                      {item.model_display || item.model}
                    </span>
                    <Badge variant='outline'>{item.group}</Badge>
                    <span className='text-muted-foreground text-xs'>
                      #{item.id} · {new Date(item.created_at * 1000).toLocaleString()}
                    </span>
                  </div>
                  <p className='text-muted-foreground mt-1.5 line-clamp-2 text-xs whitespace-pre-wrap'>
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
                      onClick={() => retryMutation.mutate(item.id)}
                    >
                      <RotateCcw className='size-3.5' />
                      {t('Retry')}
                    </Button>
                  ) : null}
                  <Button
                    variant='ghost'
                    size='icon'
                    disabled={item.status === 'running' || item.status === 'queued'}
                    onClick={() => setPendingDelete(item)}
                  >
                    <Trash2 className='size-4' />
                    <span className='sr-only'>{t('Delete')}</span>
                  </Button>
                </div>
              </div>
            </div>
          ))
        ) : (
          <p className='text-muted-foreground text-sm'>{t('No tasks yet')}</p>
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={t('Delete drawing')}
        desc={t('This removes the drawing from the gallery. This action cannot be undone.')}
        destructive
        isLoading={deleteMutation.isPending}
        handleConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id)
        }}
      />
    </div>
  )
}
