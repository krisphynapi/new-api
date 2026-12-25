import { useQuery, useQueryClient } from '@tanstack/react-query'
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
*/
import { Link } from '@tanstack/react-router'
import {
  AlertTriangle,
  Check,
  Gauge,
  HeartPulse,
  Minus,
  RefreshCw,
  Settings2,
  Timer,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ComponentType } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import { useMediaQuery } from '@/hooks'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  getModelMonitor,
  getMonitorExcludedGroups,
  getRecentUpdates,
} from './api'
import {
  DEFAULT_CONFIG,
  fetchMonitorConfig,
  toneOf,
  type MonitorConfig,
  type MonitorToneKey,
} from './config'
import {
  groupRows,
  groupRowsFromBackend,
  UNGROUPED_KEY,
  type GroupSummary,
} from './group-rows'
import { mergeRecentUpdates } from './live'

import './model-monitor.css'
import { ProbeStrip, ProbeStripLoading } from './probe-strip'
import type { MonitorData } from './types'

const LEGEND: Array<{ key: MonitorToneKey; labelKey: string }> = [
  { key: 'green', labelKey: 'OK' },
  { key: 'yellow', labelKey: 'Degraded' },
  { key: 'red', labelKey: 'Down' },
]

const STATUS_ICON: Record<
  MonitorToneKey,
  ComponentType<{ className?: string; strokeWidth?: number }>
> = {
  green: Check,
  yellow: AlertTriangle,
  red: X,
  gray: Minus,
}

const STATUS_LABEL_KEY: Record<MonitorToneKey, string> = {
  green: 'OK',
  yellow: 'Degraded',
  red: 'Down',
  gray: 'Unknown',
}

/**
 * 模型状态：极简分组可用率看板。
 *
 * 顶部只保留平均成功率 / 平均延迟 / 吞吐三项 KPI；下面按分区分组展示
 * 成功率与密集成功率探针条。统计口径是「每个分组最近 N 条请求」，
 * 右上角档位为 1× / 3× / 10×，同时切换取样条数与探针根数；默认移动端
 * 1×、桌面端 3×，样本不足的部分保持灰条。点击任意探针可在下方查看当根状态明细。
 * 不提供搜索、类型筛选、排行榜切换，也不再展开查看单模型探针。
 */
export function ModelMonitor() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const role = useAuthStore((state) => state.auth.user?.role ?? 0)
  const canConfigure = role >= ROLE.SUPER_ADMIN
  const isMobile = useMediaQuery('(max-width: 640px)')
  // 移动端默认 1×（120 根），桌面端默认 3×（360 根）。
  const [sampleTier, setSampleTier] = useState(() => (isMobile ? 0 : 1))

  // 全局配置（颜色阈值 + 探针外观）。纳入 react-query，配置保存或手动刷新
  // 失效 ['model-monitor'] 后会重新取数，不再依赖重新进入页面。
  const configQuery = useQuery({
    queryKey: ['model-monitor', 'config'],
    queryFn: fetchMonitorConfig,
    staleTime: 30_000,
    retry: false,
  })
  const config = configQuery.data ?? DEFAULT_CONFIG
  const baseProbeCount = Math.max(
    2,
    Math.min(
      240,
      config.groupProbe?.count || DEFAULT_CONFIG.groupProbe?.count || 120
    )
  )
  const sampleTiers = useMemo(
    () => [baseProbeCount, baseProbeCount * 3, baseProbeCount * 10],
    [baseProbeCount]
  )
  const sampleLimit =
    sampleTiers[Math.min(sampleTier, sampleTiers.length - 1)] ?? sampleTiers[0]

  // 档位同时改变「取样条数」和「探针根数」；切换档位时不保留上一档旧数据，
  // 否则高样本档位会短暂（或样本不足时持续）显示上一档的满条，造成误判。
  const queryKey = useMemo(
    () => ['model-monitor', 'samples', sampleLimit] as const,
    [sampleLimit]
  )
  const query = useQuery({
    queryKey,
    queryFn: () => getModelMonitor(sampleLimit, sampleLimit),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  })

  const data = query.data

  // 实时刷新：每 2 秒按游标增量拉取新样本，把新探针追加到队尾、整体向左推，
  // 仅刷新对应分组和顶部成功率/延迟；全量 summary 仍按 30 秒兜底刷新吞吐等字段。
  useEffect(() => {
    let cancelled = false
    let inFlight = false
    const poll = async () => {
      if (inFlight || cancelled || document.visibilityState !== 'visible')
        return
      const current = queryClient.getQueryData<MonitorData>(queryKey)
      if (!current) return
      inFlight = true
      try {
        const updates = await getRecentUpdates(
          sampleLimit,
          current.recent_cursor ?? 0
        )
        if (cancelled) return
        let unknownGroups: string[] = []
        queryClient.setQueryData<MonitorData>(queryKey, (previous) => {
          if (!previous) return previous
          const merged = mergeRecentUpdates(previous, updates)
          unknownGroups = merged.unknownGroups
          return merged.data
        })
        if (unknownGroups.length > 0) {
          void queryClient.invalidateQueries({ queryKey, exact: true })
        }
      } catch {
        // 单次轮询失败静默跳过，下一轮自动重试；全量查询继续兜底。
      } finally {
        inFlight = false
      }
    }
    const timer = window.setInterval(() => void poll(), 2_000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void poll()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [queryClient, queryKey, sampleLimit])

  // spec 180：管理员排除的分组不展示（后端 summary 已过滤，这里再挡一层，
  // 保证「哪些分组不上榜」由配置唯一决定）。
  const excludedGroupsQuery = useQuery({
    queryKey: ['model-monitor', 'excluded-groups'],
    queryFn: getMonitorExcludedGroups,
    staleTime: 5 * 60_000,
    retry: false,
  })
  const excludedGroups = useMemo(
    () => excludedGroupsQuery.data ?? [],
    [excludedGroupsQuery.data]
  )

  // spec 178/180/181：分组卡片以「分组口径」数据为准。
  // 后端 groups 里的请求量/成功率/延迟/吞吐只统计该分组真实发生的调用；
  // 只有后端未下发 groups 时才退回按模型级合计聚合（旧行为）。
  const groupSummaries = useMemo(() => {
    const scoped = data?.group_summaries ?? []
    if (scoped.length > 0) {
      return groupRowsFromBackend(scoped, excludedGroups)
    }
    return groupRows(data?.rows ?? [], excludedGroups)
  }, [data?.group_summaries, data?.rows, excludedGroups])

  const loading = query.isLoading
  const hasData =
    !!data && ((data.group_summaries?.length ?? 0) > 0 || data.rows.length > 0)

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['model-monitor'] })
    void queryClient.invalidateQueries({ queryKey: ['pricing'] })
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <div className='flex items-center gap-2'>
          <IconBadge tone='chart-1' size='sm'>
            <HeartPulse />
          </IconBadge>
          <span>{t('Model Status')}</span>
        </div>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <div className='flex items-center gap-2'>
          <Tabs
            value={String(sampleTier)}
            onValueChange={(v) => setSampleTier(Number(v))}
          >
            <TabsList>
              {sampleTiers.map((tier, index) => (
                <TabsTrigger key={tier} value={String(index)}>
                  {t('{{count}} requests', { count: tier })}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {canConfigure && (
            <Link
              to='/monitor-admin'
              className='text-muted-foreground hover:text-foreground inline-flex h-8 w-8 items-center justify-center rounded-md transition'
              aria-label={t('Model Status Settings')}
              title={t('Model Status Settings')}
            >
              <Settings2 className='h-4 w-4' />
            </Link>
          )}
          <button
            onClick={refresh}
            type='button'
            className='text-muted-foreground hover:text-foreground inline-flex h-8 w-8 items-center justify-center rounded-md transition'
            aria-label={t('Refresh')}
          >
            <RefreshCw className='h-4 w-4' />
          </button>
        </div>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        {/* ---------- 顶部整体 KPI 概览：只保留平均成功率 / 平均延迟 / 吞吐 ---------- */}
        <div className='overflow-hidden rounded-lg border'>
          <div className='flex flex-wrap items-center gap-x-5 gap-y-2.5 px-4 py-2.5 sm:px-5 sm:py-3'>
            {loading ? (
              <div className='flex flex-wrap items-center gap-x-5 gap-y-2'>
                {['sr', 'lat', 'tps'].map((k) => (
                  <div key={k} className='flex items-center gap-1.5'>
                    <Skeleton className='h-3 w-14' />
                    <Skeleton className='h-4 w-16' />
                  </div>
                ))}
              </div>
            ) : (
              <div className='flex flex-wrap items-center gap-x-5 gap-y-2'>
                <InlineMetric
                  icon={HeartPulse}
                  label={t('Avg success rate')}
                  value={formatUptimePct(
                    data?.summary.avg_success_rate ?? Number.NaN
                  )}
                  valueClassName={getSuccessRateTextClass(
                    data?.summary.avg_success_rate ?? Number.NaN
                  )}
                  tone='success'
                />
                <InlineMetric
                  icon={Timer}
                  label={t('Avg latency')}
                  value={formatLatency(data?.summary.avg_latency_ms ?? 0)}
                  tone='warning'
                />
                <InlineMetric
                  icon={Gauge}
                  label={t('Throughput')}
                  value={formatThroughput(data?.summary.avg_tps ?? 0)}
                  tone='info'
                />
              </div>
            )}
          </div>
        </div>

        {/* ---------- 图例 ---------- */}
        <div className='mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5'>
          <div
            className='text-muted-foreground flex items-center gap-3 text-[11px]'
            aria-label={t('Probe status')}
          >
            {LEGEND.map((item) => (
              <span key={item.key} className='inline-flex items-center gap-1.5'>
                <span
                  className={cn(
                    'block h-2.5 w-[3px] rounded-[1px]',
                    toneBarClass(item.key, config)
                  )}
                />
                {t(item.labelKey)}
              </span>
            ))}
          </div>
        </div>

        {/* ---------- 分组可用率列表 ---------- */}
        <div className='mt-2'>
          {loading && (
            <div className='divide-y overflow-hidden rounded-lg border'>
              {['first', 'second', 'third', 'fourth'].map((placeholder) => (
                <div
                  key={placeholder}
                  className='space-y-3 px-3 py-4 sm:px-5 sm:py-5'
                >
                  <div className='flex items-center justify-between gap-4'>
                    <div className='flex items-center gap-2.5'>
                      <Skeleton className='size-5 rounded-full' />
                      <Skeleton className='h-4 w-36' />
                    </div>
                    <Skeleton className='h-4 w-16' />
                  </div>
                  <ProbeStripLoading height={config.groupProbe?.height ?? 42} />
                </div>
              ))}
            </div>
          )}
          {!loading && !hasData && (
            <div className='text-muted-foreground overflow-hidden rounded-lg border px-4 py-6 text-center text-xs'>
              {query.isError ? t('Failed to load monitor data') : t('No data')}
            </div>
          )}
          {!loading && hasData && (
            <div className='rounded-lg border'>
              <div className='divide-y'>
                {groupSummaries.map((group) => (
                  <GroupProbeRow
                    key={group.group}
                    summary={group}
                    config={config}
                    probeCount={sampleLimit}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function InlineMetric(props: {
  icon: ComponentType<{ className?: string }>
  label: string
  value: string
  tone: IconBadgeTone
  valueClassName?: string
}) {
  const Icon = props.icon
  return (
    <div className='flex items-center gap-1.5'>
      <IconBadge tone={props.tone} size='xs'>
        <Icon className='size-3' />
      </IconBadge>
      <span className='text-muted-foreground text-xs'>{props.label}</span>
      <span
        className={cn(
          'text-xs font-semibold tabular-nums',
          props.valueClassName
        )}
      >
        {props.value}
      </span>
    </div>
  )
}

/**
 * 分组可用率行（对齐原型）：
 * 左侧状态图标 + 分组名 + 模型数/状态，右侧成功率，下面一整条密集探针柱。
 */
function GroupProbeRow(props: {
  summary: GroupSummary
  config: MonitorConfig
  probeCount: number
}) {
  const { t } = useTranslation()
  const summary = props.summary
  const config = props.config

  const toneKey: MonitorToneKey = toneOf(summary.avgSuccessRate, config)
  const toneValue = config.tones[toneKey] ?? 'emerald'
  const iconBgClass = ICON_BG_CLASSES[toneValue] ?? ICON_BG_CLASSES.emerald
  const textClass = TONE_TEXT_CLASSES[toneValue] ?? TONE_TEXT_CLASSES.emerald
  const StatusIcon = STATUS_ICON[toneKey]
  const statusLabel = t(STATUS_LABEL_KEY[toneKey])
  const displayName =
    summary.group === UNGROUPED_KEY ? t('Ungrouped') : summary.group

  return (
    <div className='px-3 py-4 sm:px-5 sm:py-5'>
      <div className='flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <span
            className={cn(
              'grid size-5 shrink-0 place-items-center rounded-full text-white',
              iconBgClass
            )}
            aria-hidden='true'
          >
            <StatusIcon className='size-3' strokeWidth={2.5} />
          </span>
          <div className='flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5'>
            <span
              className='truncate text-sm font-semibold sm:text-[15px]'
              title={displayName}
            >
              {displayName}
            </span>
            <span className='text-muted-foreground text-xs'>
              {t('{{count}} models', { count: summary.modelCount })} ·{' '}
              {statusLabel}
            </span>
          </div>
        </div>
        <div className='ml-auto flex shrink-0 items-baseline gap-1.5'>
          <span className='text-muted-foreground text-xs'>
            {t('Success rate')}
          </span>
          <span className={cn('text-sm font-semibold tabular-nums', textClass)}>
            {formatUptimePct(summary.avgSuccessRate)}
          </span>
        </div>
      </div>
      <div className='mt-3'>
        <ProbeStrip
          spark={summary.spark}
          count={props.probeCount}
          config={config}
          height={Math.max(16, Math.min(72, config.groupProbe?.height || 42))}
          width={Math.max(2, Math.min(8, config.groupProbe?.width || 3))}
        />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 颜色映射：按配置的 tone 名称生成 Tailwind 语义类（状态图标 / 探针条）
// 注意：Tailwind JIT 只打包源码中出现的完整类名，必须用静态映射表，
//       不能运行时拼接（bg-${c}-500 不会被打包）。
// ---------------------------------------------------------------------------
const ICON_BG_CLASSES: Record<string, string> = {
  emerald: 'bg-emerald-500',
  green: 'bg-green-500',
  amber: 'bg-amber-500',
  yellow: 'bg-yellow-500',
  red: 'bg-red-500',
  slate: 'bg-slate-400',
  gray: 'bg-gray-400',
}
const BAR_CLASSES: Record<string, string> = {
  emerald: 'bg-emerald-500/70',
  green: 'bg-green-500/70',
  amber: 'bg-amber-500/70',
  yellow: 'bg-yellow-500/70',
  red: 'bg-red-500/70',
  slate: 'bg-slate-400/50',
  gray: 'bg-gray-400/50',
}
const TONE_TEXT_CLASSES: Record<string, string> = {
  emerald: 'text-emerald-600 dark:text-emerald-400',
  green: 'text-green-600 dark:text-green-400',
  amber: 'text-amber-600 dark:text-amber-400',
  yellow: 'text-yellow-600 dark:text-yellow-400',
  red: 'text-red-600 dark:text-red-400',
  slate: 'text-muted-foreground',
  gray: 'text-muted-foreground',
}

function toneBarClass(key: MonitorToneKey, cfg: MonitorConfig): string {
  return BAR_CLASSES[cfg.tones[key]] ?? BAR_CLASSES.emerald
}

export default ModelMonitor
