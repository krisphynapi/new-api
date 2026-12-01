/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/error-state'
import { AccessV2Panel } from '@/features/access-v2/components/access-v2-panel'
import { requireServerSuccess } from '@/lib/server-error-message'
import { api } from '@/lib/api'
import { UserStatsAreaChart } from '@/features/users/stats'
import { GRANULARITIES, RANGES } from '@/features/users/stats/constants'
import {
  getUserStats,
  type UserStatsGranularity,
  type UserStatsRange,
  type UserStatsResponse,
} from '@/features/users/stats/api'
import { cn } from '@/lib/utils'

/**
 * 用户洞察 + 访问控制 —— 单页里的**卡片区块**。
 *
 * 性能：旧版首屏调 `/api/user/stats?all=1`（后端并行算 16 个 range×granularity
 * 组合、每个都要扫 30 天 logs 表），实测 60~80 秒。现在改为**按当前维度
 * 只取 1 个组合**，用 React Query 按 [range, granularity] 缓存，切维度才请求；
 * 首屏从 16 组合降到 1 组合。
 */
export function UserInsightsRisk() {
  const { t } = useTranslation()
  const [range, setRange] = useState<UserStatsRange>('1w')
  const [granularity, setGranularity] = useState<UserStatsGranularity>('day')

  const gateQ = useQuery({
    queryKey: ['access-v2', 'gate'],
    queryFn: async () => {
      const res = await api.get('/api/account-access/gate')
      return requireServerSuccess(res.data as {
        success: boolean
        data: { enforce: boolean }
      })
    },
    refetchOnWindowFocus: false,
  })
  const gateEnforce = gateQ.data?.data?.enforce ?? false
  let modeLabel: string = t('Shadow (observe only)')
  if (gateQ.isError || gateQ.isLoading) {
    modeLabel = '-'
  } else if (gateEnforce) {
    modeLabel = t('Enforce ready')
  }

  // 只拉当前选中的「时间段 × 粒度」；staleTime 让反复切回同一组合零请求。
  const statsQ = useQuery({
    queryKey: ['user-stats', range, granularity],
    queryFn: async () => {
      const res = await getUserStats(range, granularity)
      return requireServerSuccess(res as {
        success: boolean
        data: UserStatsResponse
      })
    },
    staleTime: 60_000,
    placeholderData: (previous) => previous,
    retry: 1,
  })
  const data = statsQ.data?.data ?? null
  const overview = data?.overview
  // 加载中显示省略号，失败显示 '-'，避免嵌套三元。
  let statPlaceholder: string = '-'
  if (statsQ.isLoading) {
    statPlaceholder = '…'
  }
  let activeLabel: string = statPlaceholder
  if (overview) {
    activeLabel = `${overview.active_users} · ${overview.active_rate}%`
  }

  return (
    <>
      {/* 概览卡片：与列表卡片同一套圆角/边框语言 */}
      <Card className='gap-0 py-0'>
        <CardHeader className='flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between'>
          <div className='min-w-0'>
            <CardTitle className='text-base'>{t('Insights & Risk')}</CardTitle>
            <CardDescription className='mt-1 text-xs'>
              {t('User growth and access control in one page.')}
            </CardDescription>
          </div>
          {/* 操作区在手机端独占一行，不再和标题抢宽 */}
          <div className='flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:justify-end'>
            <div className='flex w-full flex-wrap gap-1 sm:w-auto'>
              {RANGES.map((item) => (
                <Button
                  key={item.value}
                  size='sm'
                  variant={range === item.value ? 'default' : 'outline'}
                  className='h-7 rounded-full px-2.5 text-xs'
                  onClick={() => setRange(item.value)}
                >
                  {t(item.labelKey)}
                </Button>
              ))}
            </div>
            <div className='flex items-center gap-1.5'>
              <select
                aria-label={t('Granularity')}
                className='border-input bg-background h-7 rounded-md border px-1.5 text-xs'
                value={granularity}
                onChange={(event) =>
                  setGranularity(event.target.value as UserStatsGranularity)
                }
              >
                {GRANULARITIES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {t(item.labelKey)}
                  </option>
                ))}
              </select>
              <Button
                variant='outline'
                size='sm'
                className='h-7 text-xs'
                onClick={() => void statsQ.refetch()}
                disabled={statsQ.isFetching}
              >
                <RefreshCw className={cn('size-3.5', statsQ.isFetching && 'animate-spin')} />
                <span className='sr-only sm:not-sr-only'>{t('Refresh')}</span>
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className='space-y-3 px-4 pb-4'>
          {/* 2 列统计卡，手机端不再 4 个挤一行 */}
          <div className='grid grid-cols-2 gap-2.5 lg:grid-cols-4'>
            <StatCard label={t('Total users')} value={overview?.total_users ?? statPlaceholder} />
            <StatCard label={t('New users')} value={overview?.new_users ?? statPlaceholder} />
            <StatCard label={t('Active users')} value={activeLabel} />
            <StatCard label={t('Mode')} value={modeLabel} />
          </div>

          {statsChartContent(
            t,
            statsQ.isError,
            statsQ.isLoading && !data,
            () => void statsQ.refetch(),
            data?.series ?? [],
          )}
        </CardContent>
      </Card>

      <AccessV2Panel />
    </>
  )
}

/** 图表三态：错误 → 骨架 → 正常，用 early return 避免嵌套三元。 */
function statsChartContent(
  t: (key: string) => string,
  isError: boolean,
  isLoading: boolean,
  onRetry: () => void,
  series: UserStatsResponse['series'],
): React.ReactNode {
  if (isError) {
    return (
      <ErrorState
        className='min-h-40'
        title={t('Failed to load user statistics')}
        description={t('Check the network or your permissions, then retry.')}
        onRetry={onRetry}
      />
    )
  }
  if (isLoading) return <Skeleton className='h-56 rounded-lg sm:h-72' />
  return (
    <div className='w-full overflow-x-auto'>
      <UserStatsAreaChart series={series} />
    </div>
  )
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className='bg-muted/30 border-border/60 rounded-lg border px-3 py-2.5'>
      <div className='text-muted-foreground truncate text-[11px]'>{label}</div>
      <div className='mt-0.5 truncate text-base font-semibold tabular-nums sm:text-lg'>
        {value}
      </div>
    </div>
  )
}
