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
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useStatus } from '@/hooks/use-status'

import { PublicLayout } from '@/components/layout'
import { PageTransition } from '@/components/page-transition'
import { Skeleton } from '@/components/ui/skeleton'

import {
  HotUsersSection,
  MarketShareSection,
  ModelsSection,
  PulseSection,
  RankingsHero,
  SponsorSection,
} from './components'
import { useRankings } from './hooks/use-rankings'
import type { RankingMetric, RankingPeriod } from './types'
import { pick } from '@/lib/pick'

const VALID_PERIODS: RankingPeriod[] = ['today', 'week', 'month', 'year']

const DEFAULT_BOARDS = {
  models: true,
  vendors: true,
  pulse: true,
  hot_users: true,
  sponsors: true,
}

export function Rankings() {
  const { t } = useTranslation()
  // spec 273：各榜单区块可在「系统设置 → 控制台内容 → 排行榜区块」里单独关闭
  const { status } = useStatus()
  const boards = {
    ...DEFAULT_BOARDS,
    ...((status as { ranking_boards?: Partial<typeof DEFAULT_BOARDS> } | undefined)
      ?.ranking_boards ?? {}),
  }
  const search = useSearch({ from: '/rankings/' })
  const navigate = useNavigate()

  const period: RankingPeriod = VALID_PERIODS.includes(
    search.period as RankingPeriod
  )
    ? (search.period as RankingPeriod)
    : 'week'

  // spec 062：指标是**组件本地状态**（不再走 URL）。
  //
  // 初始值仍读一次 URL —— 保留 `?metric=request` 的深链能力 —— 但之后不再写回。
  // 为什么不做成受控于 URL：老板要的是「我一点它就立马显示」，而写 URL 必然
  // 触发一次路由跳转（闪 Skeleton、还可能把 period 带回默认值）。详见 spec 062。
  const [metric, setMetric] = useState<RankingMetric>(
    pick(
      [
        [search.metric === 'request', 'request'],
        [search.metric === 'quota', 'quota'],
      ],
      'token'
    )
  )

  const rankingsQuery = useRankings(period, metric)
  const snapshot = rankingsQuery.data?.data

  // spec 062：切指标**不产生任何导航** —— 只是本组件换一个 state。
  //
  // 原实现走 `navigate({ search: prev => ({...prev, metric}) })`，代价有两个：
  //   1. 路由重跑 → isLoading → 整页 Skeleton（老板说的「要刷新一次」）
  //   2. URL 里没有 period 时兜底 `'week'` → 周期被顺带重置（老板说的「日→周」）
  // 现在两个症状一起消失。周期仍留在 URL（可分享），其切换由 placeholderData 兜住。
  const handleMetricChange = (next: RankingMetric) => setMetric(next)

  const handlePeriodChange = (next: RankingPeriod) => {
    navigate({
      to: '/rankings',
      search: (prev) => ({ ...prev, period: next }),
    })
  }

  return (
    <PublicLayout showMainContainer={false}>
      <div className='relative'>
        <div
          aria-hidden
          className='pointer-events-none absolute inset-x-0 top-0 h-[600px] opacity-20 dark:opacity-[0.10]'
          style={{
            background: [
              'radial-gradient(ellipse 60% 50% at 20% 20%, oklch(0.72 0.18 250 / 80%) 0%, transparent 70%)',
              'radial-gradient(ellipse 50% 40% at 80% 15%, oklch(0.65 0.15 200 / 60%) 0%, transparent 70%)',
              'radial-gradient(ellipse 40% 35% at 50% 70%, oklch(0.70 0.12 280 / 40%) 0%, transparent 70%)',
            ].join(', '),
            maskImage:
              'linear-gradient(to bottom, black 40%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to bottom, black 40%, transparent 100%)',
          }}
        />
        <PageTransition className='relative mx-auto w-full max-w-[1280px] space-y-8 px-3 pt-16 pb-10 sm:px-6 sm:pt-20 sm:pb-12 xl:px-8'>
          <RankingsHero period={period} onPeriodChange={handlePeriodChange} />

          {rankingsQuery.isLoading && (
            <RankingsLoading />
            )}
            {!rankingsQuery.isLoading && !snapshot && (
            <RankingsError
              message={
                rankingsQuery.error instanceof Error
                  ? rankingsQuery.error.message
                  : t('Unable to load rankings data')
              }/>
            )}
            {!!snapshot && (
            <>
              {boards.models ? (
                <ModelsSection
                  history={snapshot.models_history}
                  rows={snapshot.models}
                  period={period}
                />
              ) : null}

              {boards.vendors ? (
                <MarketShareSection
                  history={snapshot.vendor_share_history}
                  rows={snapshot.vendors}
                  period={period}
                />
              ) : null}

              {boards.pulse ? (
                <PulseSection
                  movers={snapshot.top_movers}
                  droppers={snapshot.top_droppers}
                />
              ) : null}

              {boards.hot_users ? (
                <HotUsersSection
                  rows={snapshot.hot_users}
                  competitorCount={snapshot.competitor_count}
                  period={period}
                  metric={metric}
                  onMetricChange={handleMetricChange}
                />
              ) : null}

              {boards.sponsors ? (
                <SponsorSection rows={snapshot.sponsors} period={period} />
              ) : null}
            </>
          )}
        </PageTransition>
      </div>
    </PublicLayout>
  )
}

function RankingsLoading() {
  return (
    <div className='space-y-6'>
      <Skeleton className='h-[420px] w-full rounded-xl' />
      <Skeleton className='h-[360px] w-full rounded-xl' />
      <Skeleton className='h-[180px] w-full rounded-xl' />
    </div>
  )
}

function RankingsError(props: { message: string }) {
  const { t } = useTranslation()
  return (
    <div className='bg-card rounded-xl border border-dashed px-6 py-12 text-center'>
      <h2 className='text-foreground text-base font-semibold'>
        {t('Unable to load rankings')}
      </h2>
      <p className='text-muted-foreground mx-auto mt-2 max-w-md text-sm'>
        {props.message}
      </p>
    </div>
  )
}
