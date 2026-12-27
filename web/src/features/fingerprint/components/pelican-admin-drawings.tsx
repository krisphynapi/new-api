import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ImageOff, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

import { listPelicanAdminDrawings, type PelicanDrawing } from '../pelican-api'
import { PelicanAdminDrawingCard } from './pelican-admin-drawing-card'
import { PelicanAdminUploadDrawing } from './pelican-admin-upload-drawing'

type GalleryFilter = 'all' | 'pending' | 'published' | 'rejected'

function reviewOf(item: PelicanDrawing): string {
  if (item.review_status) return item.review_status
  return item.status === 'done' ? 'approved' : 'pending'
}

export function PelicanAdminDrawings() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<GalleryFilter>('all')

  const drawingsQuery = useQuery({
    queryKey: ['pelican', 'admin', 'drawings'],
    queryFn: () => listPelicanAdminDrawings(100),
    refetchInterval: 15_000,
  })

  const drawings = drawingsQuery.data ?? []
  const counts = useMemo(() => {
    const done = drawings.filter((item) => item.status === 'done')
    return {
      all: drawings.length,
      pending: done.filter((item) => reviewOf(item) === 'pending').length,
      published: done.filter((item) => {
        const review = reviewOf(item)
        return review === 'approved' || review === 'auto'
      }).length,
      rejected: done.filter((item) => reviewOf(item) === 'rejected').length,
    }
  }, [drawings])

  const filtered = useMemo(() => {
    if (filter === 'all') return drawings
    return drawings.filter((item) => {
      if (item.status !== 'done') return false
      const review = reviewOf(item)
      if (filter === 'published') {
        return review === 'approved' || review === 'auto'
      }
      return review === filter
    })
  }, [drawings, filter])

  const filters: { value: GalleryFilter; label: string; count: number }[] = [
    { value: 'all', label: t('All'), count: counts.all },
    { value: 'pending', label: t('Pending review'), count: counts.pending },
    {
      value: 'published',
      label: t('Published to gallery'),
      count: counts.published,
    },
    { value: 'rejected', label: t('Rejected'), count: counts.rejected },
  ]

  const refresh = () => {
    void queryClient.invalidateQueries({
      queryKey: ['pelican', 'admin', 'drawings'],
    })
  }

  return (
    <div className='space-y-3'>
      <PelicanAdminUploadDrawing />

      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='min-w-0'>
          <div className='flex items-center gap-2'>
            <p className='text-sm font-semibold'>{t('Gallery management')}</p>
            <Badge variant='secondary'>{drawings.length}</Badge>
          </div>
          <p className='text-muted-foreground mt-0.5 text-xs'>
            {t(
              'Approve, reject, retry, or remove drawings from the public gallery.'
            )}
          </p>
        </div>
        <Button variant='outline' size='sm' onClick={refresh}>
          <RefreshCw className='size-3.5' />
          {t('Refresh')}
        </Button>
      </div>

      <div className='flex flex-wrap gap-1.5'>
        {filters.map((item) => (
          <Button
            key={item.value}
            type='button'
            size='sm'
            variant={filter === item.value ? 'default' : 'outline'}
            className='h-8'
            onClick={() => setFilter(item.value)}
          >
            {item.label}
            <span className='ml-1 text-[11px] opacity-70'>{item.count}</span>
          </Button>
        ))}
      </div>

      {drawingsQuery.isLoading ? (
        <div className='flex justify-center py-10'>
          <Spinner />
        </div>
      ) : drawingsQuery.isError ? (
        <div className='border-destructive/30 bg-destructive/5 rounded-md border p-3 text-sm'>
          <p className='text-destructive'>{t('Failed to load drawings')}</p>
        </div>
      ) : filtered.length ? (
        <div className='space-y-2.5'>
          {filtered.map((item) => (
            <PelicanAdminDrawingCard key={item.id} drawing={item} />
          ))}
        </div>
      ) : (
        <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed px-3 py-10 text-center text-sm'>
          <ImageOff className='size-5 opacity-60' />
          {t('No drawings match this filter')}
        </div>
      )}
    </div>
  )
}
