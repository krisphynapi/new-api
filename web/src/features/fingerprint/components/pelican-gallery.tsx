import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { ImageOff, RefreshCw, Settings2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

import {
  getPelicanDrawing,
  getPelicanGroupDrawings,
  getPelicanGroups,
  type PelicanDrawing,
} from '../pelican-api'
import { PelicanDetailDialog } from './pelican-detail-dialog'

const ALL_GROUPS = '__all__'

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

function formatUpdated(seconds: number): string {
  if (!seconds) return '—'
  return new Date(seconds * 1000).toLocaleString()
}

function PelicanThumbnail(props: { drawing: PelicanDrawing }) {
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

  const detailQuery = useQuery({
    queryKey: ['pelican', 'drawing', props.drawing.id],
    queryFn: () => getPelicanDrawing(props.drawing.id),
    enabled: visible,
    staleTime: 5 * 60_000,
  })

  return (
    <div
      ref={containerRef}
      className='flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-md border bg-white p-1.5'
    >
      {detailQuery.data ? (
        <img
          src={`data:image/svg+xml;base64,${detailQuery.data.image}`}
          alt={props.drawing.prompt_title || props.drawing.prompt}
          loading='lazy'
          decoding='async'
          className='h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]'
        />
      ) : detailQuery.isError ? (
        <ImageOff className='text-muted-foreground size-6' />
      ) : (
        <Skeleton className='h-full w-full' />
      )}
    </div>
  )
}

export function PelicanGallery(props: { onOpenAdmin?: () => void }) {
  const { t } = useTranslation()
  const [selectedGroup, setSelectedGroup] = useState(ALL_GROUPS)
  const [detailId, setDetailId] = useState<number | null>(null)

  const groupsQuery = useQuery({
    queryKey: ['pelican', 'groups'],
    queryFn: getPelicanGroups,
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
  const groupDrawingsQuery = useInfiniteQuery({
    queryKey: ['pelican', 'group-drawings', selectedGroup],
    queryFn: ({ pageParam }) =>
      getPelicanGroupDrawings({
        group: selectedGroup,
        limit: 24,
        offset: pageParam,
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      if (!lastPage.has_more) return undefined
      const loaded = allPages.reduce(
        (sum, page) => sum + page.drawings.length,
        0
      )
      return loaded
    },
    enabled: selectedGroup !== ALL_GROUPS,
    staleTime: 30_000,
  })

  const groups = groupsQuery.data ?? []
  const allDrawings = useMemo(
    () => groups.flatMap((group) => group.drawings),
    [groups]
  )
  const selectedPagedDrawings = useMemo(
    () => groupDrawingsQuery.data?.pages.flatMap((page) => page.drawings) ?? [],
    [groupDrawingsQuery.data]
  )
  const currentDrawings =
    selectedGroup === ALL_GROUPS ? allDrawings : selectedPagedDrawings
  const orderedIds = useMemo(
    () => currentDrawings.map((item) => item.id),
    [currentDrawings]
  )
  const selectedSummary = groups.find((group) => group.group === selectedGroup)
  const isRefreshing = groupsQuery.isFetching || groupDrawingsQuery.isFetching
  const isLoading =
    groupsQuery.isLoading ||
    (selectedGroup !== ALL_GROUPS && groupDrawingsQuery.isLoading)
  const isError =
    groupsQuery.isError ||
    (selectedGroup !== ALL_GROUPS && groupDrawingsQuery.isError)

  const refresh = async () => {
    await groupsQuery.refetch()
    if (selectedGroup !== ALL_GROUPS) {
      await groupDrawingsQuery.refetch()
    }
  }

  const renderCard = (drawing: PelicanDrawing) => (
    <button
      key={drawing.id}
      type='button'
      onClick={() => setDetailId(drawing.id)}
      aria-label={`${t('View drawing')} · ${drawing.model_display || drawing.model}`}
      className='group bg-card hover:border-primary/50 focus-visible:ring-ring flex w-[210px] shrink-0 flex-col gap-2 rounded-lg border p-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none sm:w-[230px]'
    >
      <PelicanThumbnail drawing={drawing} />
      <div className='min-w-0 px-0.5'>
        <div
          className='truncate text-sm font-medium'
          title={drawing.model_display || drawing.model}
        >
          {drawing.model_display || drawing.model}
        </div>
        <div className='text-muted-foreground mt-1.5 flex flex-wrap items-center gap-1.5 text-xs'>
          <Badge variant='secondary' className='h-5 px-1.5 text-[11px]'>
            {t(EFFORT_LABELS[drawing.effort || 'default'] ?? drawing.effort)}
          </Badge>
          <span>{formatUpdated(drawing.created_at)}</span>
          <span>· {formatDuration(drawing.duration_ms)}</span>
        </div>
      </div>
    </button>
  )

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div>
          <h2 className='text-base font-semibold'>{t('Bicycle test')}</h2>
          <p className='text-muted-foreground mt-0.5 text-xs sm:text-sm'>
            {t('Compare model drawings across groups and over time.')}
          </p>
        </div>
        <div className='flex items-center gap-2'>
          {props.onOpenAdmin ? (
            <Button variant='outline' size='sm' onClick={props.onOpenAdmin}>
              <Settings2 className='size-4' />
              {t('Manage')}
            </Button>
          ) : null}
          <Button
            variant='outline'
            size='sm'
            onClick={() => void refresh()}
            disabled={isRefreshing}
          >
            <RefreshCw
              className={cn('size-4', isRefreshing && 'animate-spin')}
            />
            {t('Refresh')}
          </Button>
        </div>
      </div>

      {groups.length > 0 ? (
        <div className='flex gap-2 overflow-x-auto pb-1'>
          <Button
            size='sm'
            variant={selectedGroup === ALL_GROUPS ? 'default' : 'outline'}
            className='shrink-0'
            onClick={() => setSelectedGroup(ALL_GROUPS)}
          >
            {t('All Groups')}
            <span className='ml-1 text-xs opacity-70'>{groups.length}</span>
          </Button>
          {groups.map((group) => (
            <Button
              key={group.group}
              size='sm'
              variant={selectedGroup === group.group ? 'default' : 'outline'}
              className='shrink-0'
              onClick={() => setSelectedGroup(group.group)}
            >
              {group.group}
              <span className='ml-1 text-xs opacity-70'>{group.total}</span>
            </Button>
          ))}
        </div>
      ) : null}

      {isError ? (
        <div className='flex min-h-48 flex-col items-center justify-center gap-3 rounded-lg border border-dashed'>
          <p className='text-destructive text-sm'>
            {t('Failed to load drawings')}
          </p>
          <Button variant='outline' size='sm' onClick={() => void refresh()}>
            {t('Retry')}
          </Button>
        </div>
      ) : isLoading ? (
        <div className='space-y-4'>
          <Skeleton className='h-5 w-40' />
          <div className='flex gap-3 overflow-hidden'>
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton
                key={index}
                className='h-56 w-[210px] shrink-0 sm:w-[230px]'
              />
            ))}
          </div>
        </div>
      ) : selectedGroup === ALL_GROUPS ? (
        groupsQuery.data?.length ? (
          <div className='space-y-6'>
            {groupsQuery.data.map((group) => (
              <section key={group.group} className='space-y-2.5'>
                <div className='flex flex-wrap items-baseline gap-2'>
                  <h3 className='text-sm font-semibold'>{group.group}</h3>
                  <span className='text-muted-foreground text-xs'>
                    {group.total} {t('drawings')}
                  </span>
                  <span className='text-muted-foreground ml-auto text-xs'>
                    {t('Updated')} {formatUpdated(group.updated_at)}
                  </span>
                </div>
                <div className='flex gap-3 overflow-x-auto pb-1.5'>
                  {group.drawings.map(renderCard)}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <Empty className='border border-dashed'>
            <EmptyHeader>
              <EmptyMedia variant='icon'>
                <ImageOff />
              </EmptyMedia>
              <EmptyTitle>{t('No drawings yet')}</EmptyTitle>
              <EmptyDescription>
                {t(
                  'An administrator can add prompts and run a generation round.'
                )}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )
      ) : (
        <section className='space-y-2.5'>
          <div className='flex flex-wrap items-baseline gap-2'>
            <h3 className='text-sm font-semibold'>{selectedGroup}</h3>
            <span className='text-muted-foreground text-xs'>
              {selectedSummary?.total ??
                groupDrawingsQuery.data?.pages[0]?.total ??
                0}{' '}
              {t('drawings')}
            </span>
            <span className='text-muted-foreground ml-auto text-xs'>
              {t('Updated')}{' '}
              {formatUpdated(
                selectedSummary?.updated_at ??
                  selectedPagedDrawings[0]?.created_at ??
                  0
              )}
            </span>
          </div>
          {selectedPagedDrawings.length ? (
            <div className='flex gap-3 overflow-x-auto pb-1.5'>
              {selectedPagedDrawings.map(renderCard)}
              {groupDrawingsQuery.hasNextPage ? (
                <Button
                  variant='outline'
                  className='h-auto w-[110px] shrink-0'
                  disabled={groupDrawingsQuery.isFetchingNextPage}
                  onClick={() => void groupDrawingsQuery.fetchNextPage()}
                >
                  {groupDrawingsQuery.isFetchingNextPage
                    ? t('Loading')
                    : t('Load more')}
                </Button>
              ) : null}
            </div>
          ) : (
            <Empty className='border border-dashed'>
              <EmptyHeader>
                <EmptyMedia variant='icon'>
                  <ImageOff />
                </EmptyMedia>
                <EmptyTitle>{t('No drawings yet')}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          )}
        </section>
      )}

      <PelicanDetailDialog
        drawingId={detailId}
        orderedIds={orderedIds}
        onSelectId={setDetailId}
        onClose={() => setDetailId(null)}
      />
    </div>
  )
}
