import type { TFunction } from 'i18next'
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
import { Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { UserAvatar } from '@/components/ui/user-avatar'
import { cn } from '@/lib/utils'

import {
  formatQuota,
  formatShare,
  formatTokens,
  maskUsername,
} from '../lib/format'
import type { RankedUser, RankingMetric, RankingPeriod } from '../types'

/**
 * 周期描述（spec 059：描述里要带上「按什么排序」）。
 *
 * 之前只写 "Ranked by tokens consumed..."，切到请求数后文案就不对了 ——
 * 所以拆成「周期 × 指标」两个维度组合。
 */
const PERIOD_DESCRIPTIONS: Record<RankingPeriod, string> = {
  today: 'in the last 24 hours',
  week: 'this week',
  month: 'this month',
  year: 'this year',
}

type HotUsersSectionProps = {
  rows: RankedUser[]
  /** 周榜抽奖券竞争者数量；>0 时展示提示文案。 */
  competitorCount?: number
  period: RankingPeriod
  /** 排序指标（spec 059）：token = Token 用量；request = 请求数量 */
  metric: RankingMetric
  onMetricChange: (metric: RankingMetric) => void
}

/**
 * 「热门用户」区块：按所选周期内的**指标**对用户排名。
 *
 * spec 059 起支持两种指标切换（老板要求「我可以选默认展示 token 用量，
 * 我也可以选择请求数量」）：
 *   - token   —— 累计 Token 消耗（默认）
 *   - request —— 累计请求次数
 *
 * 两个数后端都带回来了，切换时**不用重新请求**（只有排序与占比是新的）。
 */
// 按指标取值：request → 请求数，quota → 消耗额度，token → token 数。
function metricValue(row: RankedUser, metric: RankingMetric): number {
  switch (metric) {
    case 'request':
      return row.request_count
    case 'quota':
      return row.total_quota
    default:
      return row.total_tokens
  }
}

// 主指标展示值（按指标选格式化方式）。
function formatMetricValue(row: RankedUser, metric: RankingMetric): string {
  switch (metric) {
    case 'request':
      return row.request_count.toLocaleString()
    case 'quota':
      return formatQuota(row.total_quota)
    default:
      return formatTokens(row.total_tokens)
  }
}

// 次要指标：让用户一眼看到「另一个人也是榜首」的另一面。
function formatSecondaryMetric(
  row: RankedUser,
  metric: RankingMetric,
  t: TFunction
): string {
  switch (metric) {
    case 'request':
    case 'quota':
      return `${formatTokens(row.total_tokens)} ${t('tokens')}`
    default:
      return `${row.request_count.toLocaleString()} ${t('requests')}`
  }
}

// 排行榜说明文案（按指标）。
const METRIC_RANKED_LABEL = {
  request: 'Ranked by requests',
  quota: 'Ranked by quota consumed',
  token: 'Ranked by tokens consumed',
} as const

export function HotUsersSection(props: HotUsersSectionProps) {
  const { t } = useTranslation()
  const rows = props.rows
  const metric = props.metric

  // 条形图归一化的基准跟着指标走
  const maxValue = rows.reduce((max, row) => {
    const v = metricValue(row, metric)
    return v > max ? v : max
  }, 0)

  return (
    <section className='bg-card overflow-hidden rounded-lg border'>
      <header className='flex flex-wrap items-center justify-between gap-2 px-5 py-4'>
        <div className='min-w-0'>
          <h2 className='text-foreground inline-flex items-center gap-2 text-base font-semibold'>
            <Users className='text-primary size-4' />
            {t('Hot Users')}
          </h2>
          <p className='text-muted-foreground mt-1 text-sm'>
            {t(METRIC_RANKED_LABEL[metric])}{' '}
            {t(PERIOD_DESCRIPTIONS[props.period])}
          </p>
          {(props.competitorCount ?? 0) > 0 ? (
            <p className='text-primary mt-1 text-xs font-medium'>
              {t('Top {{count}} are ticket competitors', {
                count: props.competitorCount,
              })}
            </p>
          ) : null}
        </div>
        <Tabs
          value={metric}
          onValueChange={(v) => props.onMetricChange(v as RankingMetric)}
        >
          <TabsList>
            <TabsTrigger value='token' className='text-xs'>
              {t('Tokens')}
            </TabsTrigger>
            <TabsTrigger value='request' className='text-xs'>
              {t('Requests')}
            </TabsTrigger>
            <TabsTrigger value='quota' className='text-xs'>
              {t('Quota')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </header>

      {rows.length === 0 ? (
        <div className='text-muted-foreground/80 border-t px-5 py-8 text-center text-sm'>
          {t('No user data yet')}
        </div>
      ) : (
        <ul className='border-t'>
          {rows.map((row) => (
            <HotUserRow
              key={row.user_id}
              row={row}
              metric={metric}
              maxValue={maxValue}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function HotUserRow(props: {
  row: RankedUser
  metric: RankingMetric
  maxValue: number
}) {
  const { t } = useTranslation()
  const { row, metric, maxValue } = props

  const value = metricValue(row, metric)
  const ratio = maxValue > 0 ? value / maxValue : 0
  // 保底 2% 宽度，保证极小值也可见；榜首用户为满格。
  const widthPct = Math.max(ratio * 100, 2)

  return (
    <li className='border-b px-5 py-3 last:border-b-0'>
      <div className='flex items-center gap-3'>
        <span
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-semibold tabular-nums',
            row.rank <= 3
              ? 'bg-primary/15 text-primary'
              : 'bg-muted text-muted-foreground'
          )}
        >
          {row.rank}
        </span>
        <UserAvatar
          source={{ avatar: row.avatar, username: row.username }}
          className='size-7 shrink-0'
          fallbackClassName='text-[11px]'
        />
        <div className='min-w-0 flex-1'>
          <p className='text-foreground truncate text-sm font-medium'>
            {maskUsername(row.username)}
          </p>
        </div>
        <div className='shrink-0 text-right'>
          <p className='text-foreground font-mono text-sm font-semibold tabular-nums'>
            {formatMetricValue(row, metric)}
          </p>
          <p className='text-muted-foreground/80 font-mono text-[11px] tabular-nums'>
            {formatShare(row.share)}
          </p>
        </div>
      </div>
      <div className='bg-muted mt-2 h-1.5 w-full overflow-hidden rounded-full'>
        <div
          className='bg-primary h-full rounded-full transition-all'
          style={{ width: `${widthPct}%` }}
        />
      </div>
      {/* 次要指标：让用户一眼看到「另一个人也是榜首」的另一面 */}
      <p className='text-muted-foreground/70 mt-1 text-[10px] tabular-nums'>
        {formatSecondaryMetric(row, metric, t)}
      </p>
    </li>
  )
}
