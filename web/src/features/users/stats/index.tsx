import { VChart } from '@visactor/react-vchart'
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
/**
 * spec 065 · 用户统计（root 专用）
 *
 * ## 老板需求（本轮，四条）
 *
 * 1. **时间段 × 粒度**：时间段可选 一天/一周/一个月/一年；
 *    粒度可选 按小时/按天/按周/按月。
 * 2. **数据准确性**：旧版「一天增加 200 多个用户」——
 *    根因是后端只有粒度、窗口硬编码（day=30 天），而 231 个用户全在 7 天内注册。
 * 3. **画风要像 New API**：改用数据看板的 `StatCard`，图表改用 VChart（同看板）。
 * 4. **面积图照抄数据看板**：不再自己用 recharts 另写一套。
 *
 * ## 画风对齐（照抄 `ConsumptionDistributionChart`）
 *
 * 外壳 `overflow-hidden rounded-lg border` + header(IconBadge) + `h-[300px] sm:h-96`；
 * 主题走 `ThemeManager.setCurrentTheme(dark/light)`；spec 用 `type:'area'`。
 */
import {
  Activity,
  CalendarCheck,
  RefreshCw,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CollapsibleCard } from '@/components/collapsible-card'
import { SectionPageLayout } from '@/components/layout'

import { GRANULARITIES, RANGES } from './constants'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useTheme } from '@/context/theme-provider'
import { StatCard } from '@/features/dashboard/components/ui/stat-card'
import { cn } from '@/lib/utils'
import { VCHART_OPTION } from '@/lib/vchart'

import {
  getUserStats,
  type UserStatsGranularity,
  type UserStatsRange,
  type UserStatsResponse,
} from './api'

// ---------------------------------------------------------------------------
// 选项
// ---------------------------------------------------------------------------

const GRANULARITY_TEXT: Record<UserStatsGranularity, string> = {
  hour: 'Hourly',
  day: 'Daily',
  week: 'Weekly',
  month: 'Monthly',
}

const RANGE_TEXT: Record<UserStatsRange, string> = {
  '1d': '1 Day',
  '1w': '1 Week',
  '1m': '1 Month',
  '1y': '1 Year',
}

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

/** 紧凑数字（1.2K / 3.4M） */
function compactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const abs = Math.abs(value)
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`
  return String(value)
}

/** 比例 → 百分比文本（保留 2 位） */
function percent(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0%'
  const p = value * 100
  if (p > 0 && p < 0.01) return '<0.01%'
  return `${p.toFixed(2)}%`
}

/** 保留 1 位小数的平均数 */
function avg1(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  return value.toFixed(1)
}

/** 一组可点选的切换器（与看板的图表切换器同款外观） */
function SegmentedSwitch<T extends string>(props: {
  value: T
  options: Array<{ value: T; labelKey: string }>
  onChange: (v: T) => void
  ariaLabel: string
}) {
  const { t } = useTranslation()
  return (
    <div
      role='tablist'
      aria-label={props.ariaLabel}
      className='bg-muted/60 inline-flex h-7 overflow-x-auto rounded-lg border p-0.5 sm:h-8'
    >
      {props.options.map((opt) => (
        <button
          key={opt.value}
          type='button'
          role='tab'
          aria-selected={props.value === opt.value}
          onClick={() => props.onChange(opt.value)}
          className={cn(
            'inline-flex shrink-0 items-center rounded-md px-2.5 text-xs font-medium transition-colors sm:px-3',
            props.value === opt.value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {t(opt.labelKey)}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

export function UserStats() {
  const { t } = useTranslation()
  const [range, setRange] = useState<UserStatsRange>('1m')
  const [granularity, setGranularity] = useState<UserStatsGranularity>('day')
  // 性能：只取当前「时间段 × 粒度」这 1 个组合。
  // 旧版 all=1 会并行算 16 个组合、每个都扫 30 天 logs 表，首屏 60~80s。
  const [data, setData] = useState<UserStatsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void (async () => {
      try {
        const res = await getUserStats(range, granularity)
        if (cancelled) return
        setData(res.success && res.data ? res.data : null)
      } catch {
        if (!cancelled) setData(null)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [range, granularity, reloadKey])
  const o = data?.overview
  const series = data?.series ?? []

  // 桶数兜底提示：后端可能把粒度自动调粗/调细
  const autoAdjusted = !!data && data.granularity !== data.requested_granularity

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('User Statistics')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          size='sm'
          onClick={() => setReloadKey((k) => k + 1)}
          disabled={loading}
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          {t('Refresh')}
        </Button>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        {loading && !data && (
          <div className='grid gap-3 lg:grid-cols-2'>
            <Skeleton className='h-32 rounded-lg lg:col-span-2' />
            <Skeleton className='h-20 rounded-lg lg:col-span-2' />
            <Skeleton className='h-28 rounded-lg lg:col-span-2' />
            {['a', 'b'].map((k) => (
              <Skeleton key={k} className='h-56 rounded-lg' />
            ))}
          </div>
        )}
        {!loading && (!data || !o) && (
          <Card className='border-dashed px-6 py-14 text-center'>
            <p className='text-muted-foreground text-sm'>
              {t('Failed to load user stats')}
            </p>
            <Button
              variant='outline'
              className='mt-4'
              onClick={() => setReloadKey((k) => k + 1)}
            >
              {t('Retry')}
            </Button>
          </Card>
        )}
        {!loading && data && o && (
          <div className='grid gap-3 lg:grid-cols-2 lg:items-start'>
            <CollapsibleCard
              title={t('Overview')}
              description={`${t('Total users')} ${compactNumber(o.total_users)}`}
              defaultOpen
              className='lg:col-span-2'
            >
              <div className='grid gap-3 sm:grid-cols-3'>
                <div className='bg-card h-full rounded-lg border p-3 sm:p-4'>
                  <StatCard
                    icon={Users}
                    title={t('Total users')}
                    value={compactNumber(o.total_users)}
                    description={`${t('Enabled')} ${o.enabled} · ${t('Disabled')} ${o.disabled}`}
                    tone='accent-3'
                    details={[
                      {
                        label: t('Enabled'),
                        value: String(o.enabled),
                        tone: 'success',
                      },
                      {
                        label: t('Disabled'),
                        value: String(o.disabled),
                        tone: o.disabled > 0 ? 'warning' : 'muted',
                      },
                      {
                        label: t('Pre-deletion list'),
                        value: String(o.pre_deleted),
                        tone: o.pre_deleted > 0 ? 'warning' : 'muted',
                      },
                    ]}
                  />
                </div>
                <div className='bg-card h-full rounded-lg border p-3 sm:p-4'>
                  <StatCard
                    icon={TrendingUp}
                    title={t('30-day active rate')}
                    value={percent(o.active_rate_30d)}
                    description={`${t('Avg hourly active')} ${avg1(o.avg_hourly_active)} · ${t('Avg daily active')} ${avg1(o.avg_daily_active)}`}
                    tone='accent-2'
                  />
                </div>
                <div className='bg-card h-full rounded-lg border p-3 sm:p-4'>
                  <StatCard
                    icon={UserX}
                    title={t('Never logged in')}
                    value={compactNumber(o.never_login)}
                    description={`${t('Disabled')} ${o.disabled}`}
                    tone='accent-1'
                  />
                </div>
              </div>
            </CollapsibleCard>

            <CollapsibleCard
              title={t('Time range')}
              description={`${t(RANGE_TEXT[data.range])} · ${t(GRANULARITY_TEXT[data.granularity])}`}
              defaultOpen
              className='lg:col-span-2'
            >
              <div className='space-y-3'>
                <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
                  <div className='flex items-center gap-2'>
                    <span className='text-muted-foreground text-xs'>
                      {t('Time range')}
                    </span>
                    <SegmentedSwitch
                      ariaLabel={t('Time range')}
                      value={range}
                      options={RANGES}
                      onChange={(v) => setRange(v)}
                    />
                  </div>
                  <div className='flex items-center gap-2'>
                    <span className='text-muted-foreground text-xs'>
                      {t('Granularity')}
                    </span>
                    <SegmentedSwitch
                      ariaLabel={t('Granularity')}
                      value={granularity}
                      options={GRANULARITIES}
                      onChange={(v) => setGranularity(v)}
                    />
                  </div>
                </div>
                <span className='text-muted-foreground/70 block text-[11px]'>
                  {t('Counting')}: {t(RANGE_TEXT[data.range])} ·{' '}
                  {t(GRANULARITY_TEXT[data.granularity])} · {data.buckets}{' '}
                  {t('points')}
                  {autoAdjusted && (
                    <>
                      {' '}
                      ·{' '}
                      {t(
                        'Granularity auto-adjusted from {{from}} for readability',
                        {
                          from: t(GRANULARITY_TEXT[data.requested_granularity]),
                        }
                      )}
                    </>
                  )}
                </span>
              </div>
            </CollapsibleCard>

            <CollapsibleCard
              title={t('Range metrics')}
              description={`${t('In selected range')} · ${t(RANGE_TEXT[data.range])}`}
              defaultOpen
              className='lg:col-span-2'
            >
              <div className='grid gap-3 sm:grid-cols-3'>
                <div className='bg-card h-full rounded-lg border p-3 sm:p-4'>
                  <StatCard
                    icon={Activity}
                    title={t('Active users')}
                    value={compactNumber(o.active_users)}
                    description={`${t('In selected range')} · ${t(RANGE_TEXT[data.range])}`}
                    tone='accent-2'
                    sparkline={series.map((p) => p.active_users)}
                    sparklineVariant='line'
                  />
                </div>
                <div className='bg-card h-full rounded-lg border p-3 sm:p-4'>
                  <StatCard
                    icon={UserCheck}
                    title={t('Active rate')}
                    value={percent(o.active_rate)}
                    description={`${o.active_users} / ${o.total_users}`}
                    tone='accent-1'
                    sparkline={series.map((p) => p.active_users)}
                    sparklineVariant='line'
                  />
                </div>
                <div className='bg-card h-full rounded-lg border p-3 sm:p-4'>
                  <StatCard
                    icon={UserPlus}
                    title={t('New users')}
                    value={compactNumber(o.new_users)}
                    description={`${t('In selected range')} · ${t(RANGE_TEXT[data.range])}`}
                    tone='accent-3'
                    sparkline={series.map((p) => p.new_users)}
                  />
                </div>
              </div>
            </CollapsibleCard>

            {data.checkin.enabled && (
              <CollapsibleCard
                title={t('Check-in statistics')}
                description={`${t('Total check-ins')} ${compactNumber(data.checkin.total_count)}`}
                className='lg:col-span-2'
              >
                {/* 精简：左=今日，右=本月；累计并入描述 */}
                <div className='grid gap-3 sm:grid-cols-2'>
                  <div className='bg-card rounded-lg border p-3'>
                    <StatCard
                      icon={CalendarCheck}
                      title={t('Today')}
                      value={compactNumber(data.checkin.today_users)}
                      description={`${t('Check-ins today')} ${compactNumber(data.checkin.today_count)}`}
                      tone='accent-3'
                    />
                  </div>
                  <div className='bg-card rounded-lg border p-3'>
                    <StatCard
                      icon={CalendarCheck}
                      title={t('This month')}
                      value={compactNumber(data.checkin.month_users)}
                      description={`${t('Check-ins this month')} ${compactNumber(data.checkin.month_count)} · ${t('Total check-ins')} ${compactNumber(data.checkin.total_count)}`}
                      tone='accent-1'
                    />
                  </div>
                </div>
              </CollapsibleCard>
            )}

            {/* spec 287：「预删除名单」与「账号关联关系图」已迁到「风控中心 → 可疑账号」，
                这里不再重复展示。 */}
            <CollapsibleCard
              title={t('Registration & activity trend')}
              defaultOpen
              className='lg:col-span-2'
            >
              <UserStatsAreaChart series={series} />
            </CollapsibleCard>
          </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

// ---------------------------------------------------------------------------
// 预删除名单
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 面积图
// ---------------------------------------------------------------------------

/**
 * 用户统计面积图。
 *
 * ★ 刻意**照抄** `features/dashboard/components/models/consumption-distribution-chart.tsx`：
 * 同一个图表库（`@visactor/react-vchart`）、同一个 `VCHART_OPTION`、
 * 同一套主题切换（`ThemeManager.setCurrentTheme`）、同样的外壳尺寸。
 *
 * 老板原话：「不要我们自己单独开一个不同的，可以直接照抄数据看板页面的面积图。」
 * 旧版这里用的是 recharts —— 图表库都不一样，画风自然对不上。
 */
export function UserStatsAreaChart(props: {
  series: Array<{ label: string; new_users: number; active_users: number }>
}) {
  const { t } = useTranslation()
  const { resolvedTheme } = useTheme()
  const [themeReady, setThemeReady] = useState(false)
  const themeManagerPromise = useRef<Promise<
    (typeof import('@visactor/vchart'))['ThemeManager']
  > | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setThemeReady(false)
      if (!themeManagerPromise.current) {
        themeManagerPromise.current = import('@visactor/vchart').then(
          (m) => m.ThemeManager
        )
      }
      const ThemeManager = await themeManagerPromise.current
      ThemeManager.setCurrentTheme(resolvedTheme === 'dark' ? 'dark' : 'light')
      if (!cancelled) setThemeReady(true)
    })()
    return () => {
      cancelled = true
    }
  }, [resolvedTheme])

  // 两个序列展平成 VChart 的长表格式
  const values = useMemo(() => {
    const newLabel = t('New users')
    const activeLabel = t('Active users')
    const out: Array<{ Time: string; Type: string; Value: number }> = []
    for (const p of props.series) {
      out.push({ Time: p.label, Type: newLabel, Value: p.new_users })
      out.push({ Time: p.label, Type: activeLabel, Value: p.active_users })
    }
    return out
  }, [props.series, t])

  const spec = useMemo(
    () => ({
      type: 'area',
      data: [{ id: 'userStatsArea', values }],
      xField: 'Time',
      yField: 'Value',
      seriesField: 'Type',
      stack: false,
      legends: { visible: true, selectMode: 'single' },
      area: { style: { fillOpacity: 0.25 } },
      line: { style: { lineWidth: 2 } },
      point: { visible: false },
      background: { fill: 'transparent' },
      animation: true,
    }),
    [values]
  )

  const chartKey = [
    props.series.length,
    resolvedTheme,
    themeReady ? 'ready' : 'pending',
  ].join('-')

  return (
    <div className='h-[300px] p-1.5 sm:h-96 sm:p-2'>
      {themeReady && (
        <VChart
          key={chartKey}
          spec={{
            ...spec,
            theme: resolvedTheme === 'dark' ? 'dark' : 'light',
            background: 'transparent',
          }}
          option={VCHART_OPTION}
        />
      )}
    </div>
  )
}

export default UserStats
