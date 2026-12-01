import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { UserAvatar } from '@/components/ui/user-avatar'
import { getRankings } from '@/features/rankings/api'
import {
  formatShare,
  formatTokens,
  maskUsername,
} from '@/features/rankings/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

export function OverviewHotUsersCard() {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['overview', 'hot-users'],
    queryFn: async () =>
      requireServerSuccess(await getRankings('week', 'token')),
    staleTime: 60_000,
    retry: false,
  })
  const rows = (query.data?.data?.hot_users ?? []).slice(0, 5)

  if (query.isLoading) return <Skeleton className='h-32 w-full' />
  if (!query.isSuccess || rows.length === 0) return null

  return (
    <div className='bg-card/60 space-y-3 rounded-xl border p-4 shadow-sm'>
      <div className='flex items-center justify-between gap-2'>
        <div className='flex items-center gap-2 text-sm font-semibold'>
          <IconBadge tone='neutral' size='sm'>
            <Users className='size-3.5' />
          </IconBadge>
          {t('Hot Users')}
        </div>
        <Link
          to='/rankings'
          className='text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs'
        >
          {t('View more')}
          <ArrowUpRight className='size-3' />
        </Link>
      </div>
      <div className='space-y-2'>
        {rows.map((row) => (
          <div key={row.user_id} className='flex items-center gap-2 text-xs'>
            <span
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold tabular-nums',
                row.rank <= 3
                  ? 'bg-primary/15 text-primary'
                  : 'bg-muted text-muted-foreground'
              )}
            >
              {row.rank}
            </span>
            <UserAvatar source={row} className='size-6' />
            <span className='min-w-0 flex-1 truncate font-medium'>
              {maskUsername(row.username)}
            </span>
            <span className='shrink-0 text-right'>
              <span className='block font-mono tabular-nums'>
                {formatTokens(row.total_tokens)}
              </span>
              <span className='text-muted-foreground block text-[10px] tabular-nums'>
                {formatShare(row.share)} · {row.request_count.toLocaleString()}{' '}
                {t('requests')}
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
